import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { holdClock } from '../../utils/clock.mjs';
import { emptyTurn, endOnLast, initiativeMode, isEvent } from '../../utils/combat.mjs';
import { finishInitiative, initiativeRolling } from '../../utils/dice.mjs';
import { nudgeRoll } from '../../utils/nudge.mjs';
import { hidesUntilSeen, playersSee } from '../../utils/privacy.mjs';
import { prepareOpening, upNext } from '../../utils/round-events.mjs';
import { onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { BossPicker } from '../boss/boss-picker.mjs';
import { Requests } from '../roll-bar/requests.mjs';

const { DialogV2 } = foundry.applications.api;

/** Initiative tools: NPC auto-roll, reverse order and group initiative. */
export class Initiative {
  /** @type {Set<Combatant>} New NPC combatants waiting for an automatic roll. */
  static #pending = new Set();

  /** @type {object|null} ATLAS registration handle used to send round advances to the primary GM. */
  static #relay = null;

  /**
   * Hook combatant creation and updates, and round advances relayed to the primary GM.
   * @param {object} atlas ATLAS registration handle.
   */
  static register(atlas) {
    if (suiteEnabled(MODULE.SUITES.ROLL_BAR)) {
      const requestPending = foundry.utils.debounce(Initiative.#requestPending, 100);
      Hooks.on('createCombatant', (combatant) => Initiative.#queueRequest(combatant) && requestPending());
    }
    if (!suiteEnabled(MODULE.SUITES.INITIATIVE)) return;
    Initiative.#relay = atlas;
    Hooks.on(MODULE.RELAY.NEXT_ROUND, Initiative.#onNextRound);
    const rollPending = foundry.utils.debounce(Initiative.#rollPending, 100);
    Hooks.on('createCombatant', (combatant) => Initiative.#queueRoll(combatant) && rollPending());
    Hooks.on('updateCombatant', Initiative.#syncGroup);
    Hooks.on('updateCombat', Initiative.#clearResetGroups);
    Hooks.on('updateCombatantGroup', Initiative.#resortGroup);
  }

  /** @type {Set<Combatant>} New player-owned combatants waiting for an automatic initiative request. */
  static #requests = new Set();

  /**
   * Empty a queue into its still unrolled combatants, by combat.
   * @param {Set<Combatant>} queue The queue.
   * @returns {Map<Combat, Combatant[]>} Combatants by combat.
   */
  static #drain(queue) {
    const waiting = [...queue].filter((combatant) => combatant.parent.combatants.has(combatant.id) && combatant.initiative == null);
    queue.clear();
    return Map.groupBy(waiting, (combatant) => combatant.parent);
  }

  /**
   * Whether the Initiative suite is on and leaves the turn order to core.
   * @returns {boolean} Whether it does.
   */
  static #standardOrder() {
    return suiteEnabled(MODULE.SUITES.INITIATIVE) && initiativeMode() === 'standard';
  }

  /**
   * Whether a combat takes individual initiative requests.
   * @param {Combat} combat The combat.
   * @returns {boolean} Whether it does.
   */
  static requestsAllowed(combat) {
    return !!combat && suiteEnabled(MODULE.SUITES.ROLL_BAR) && initiativeMode() === 'standard';
  }

  /**
   * Request initiative from every unrolled player-owned combatant.
   * @param {Combat} combat The combat.
   * @returns {Promise<ChatMessage|null>} The card.
   */
  static requestInitiative(combat) {
    return Requests.requestInitiative(
      combat,
      combat.combatants.filter((combatant) => combatant.hasPlayerOwner)
    );
  }

  /**
   * Queue a new player-owned combatant for the automatic request.
   * @param {Combatant} combatant The new combatant.
   * @returns {boolean} Whether it was queued.
   */
  static #queueRequest(combatant) {
    const combat = combatant.parent;
    if (
      !ATLAS.isPrimaryGM ||
      !game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REQUEST_AUTO) ||
      combatant.initiative != null ||
      !combatant.hasPlayerOwner ||
      !Initiative.requestsAllowed(combat)
    )
      return false;
    Initiative.#requests.add(combatant);
    return true;
  }

  /** Send one request per combat for the queued combatants. */
  static #requestPending() {
    for (const [combat, combatants] of Initiative.#drain(Initiative.#requests)) Requests.requestInitiative(combat, combatants);
  }

  /**
   * Whether Roll Call shares initiative within groups, because the setting is on and the system does not.
   * @returns {boolean} Whether it does.
   */
  static #sharesGroups() {
    return !getAdapter().provides.groupRoll && game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_GROUP);
  }

  /**
   * Whether this client keeps group initiative in sync.
   * @returns {boolean} Whether to sync.
   */
  static #syncsGroups() {
    return ATLAS.isPrimaryGM && Initiative.#sharesGroups();
  }

  /** Reverse the system's turn order when the setting is on. */
  static patchSort() {
    if (!Initiative.#standardOrder()) return;
    const proto = CONFIG.Combat.documentClass.prototype;
    const sort = proto._sortCombatants;
    proto._sortCombatants = function (a, b) {
      const result = sort.call(this, a, b);
      if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REVERSE)) return result;
      const rolled = Number.isNumeric(a.initiative) && Number.isNumeric(b.initiative) && a.initiative !== b.initiative;
      return rolled ? -result : result;
    };
    for (const combat of game.combats) combat.setupTurns();
    onSettingChange([MODULE.SETTINGS.INITIATIVE_REVERSE], Initiative.#resort);
  }

  /** @type {WeakSet<Actor>} NPCs whose initiative window never opens on Public, so Public there is the GM's own pick. */
  static #offered = new WeakSet();

  /**
   * Whether Privacy hides an NPC's initiative from players, in combat or as it is about to join.
   * @param {Actor} actor The NPC.
   * @returns {boolean} Whether any of its combatants is hidden.
   */
  static #hidesInitiative(actor) {
    const combatants = game.combat?.combatants.filter((combatant) => combatant.actor === actor) ?? [];
    if (combatants.length) return combatants.some((combatant) => !playersSee(combatant, 'initiative'));
    const tokens = actor.getActiveTokens(false, true);
    const joining = (tokens.length ? tokens : [null]).map((token) => ({ actor, token, hidden: hidesUntilSeen() || !!token?.hidden }));
    return joining.some((combatant) => !playersSee(combatant, 'initiative'));
  }

  /**
   * Open the system's initiative window on a GM roll instead of Public for an NPC whose initiative Privacy hides from players.
   * @param {object} config The roll configuration.
   * @param {object} _dialog The dialog configuration.
   * @param {object} message The message configuration.
   */
  static #onPreRollDialog(config, _dialog, message) {
    const { subject } = config;
    Initiative.#offered.delete(subject);
    if (subject.hasPlayerOwner || !Initiative.#hidesInitiative(subject)) return;
    if (message.rollMode === 'public') message.rollMode = 'gm';
    Initiative.#offered.add(subject);
  }

  /** Post initiative rolls as GM rolls for unowned combatants whose initiative Privacy hides from players, unless the GM picked another mode. */
  static patchRoll() {
    if (!suiteEnabled(MODULE.SUITES.PRIVACY)) return;
    Hooks.on('dnd5e.preRollInitiativeDialogV2', Initiative.#onPreRollDialog);
    const proto = CONFIG.Combat.documentClass.prototype;
    const roll = proto.rollInitiative;
    proto.rollInitiative = async function (ids, options = {}) {
      ids = typeof ids === 'string' ? [ids] : ids;
      const mode = options.messageMode ?? options.messageOptions?.messageMode;
      const picked = ids.some((id) => Initiative.#offered.delete(this.combatants.get(id)?.actor));
      if (mode && (mode !== 'public' || picked)) return roll.call(this, ids, options);
      const hidden = (id) => {
        const combatant = this.combatants.get(id);
        return !!combatant && !combatant.hasPlayerOwner && !playersSee(combatant, 'initiative');
      };
      const secret = ids.filter(hidden);
      const open = ids.filter((id) => !hidden(id));
      if (open.length) await roll.call(this, open, options);
      if (secret.length) await roll.call(this, secret, { ...options, messageMode: 'gm' });
      return this;
    };
  }

  /**
   * A combat's combatants, leaving round events out.
   * @param {Combat} combat The combat.
   * @returns {Combatant[]} Combatants.
   */
  static #members(combat) {
    return combat.combatants.filter((combatant) => !isEvent(combatant));
  }

  /**
   * Combatants without initiative, leaving round events out.
   * @param {Combat} combat The combat.
   * @returns {Combatant[]} Combatants.
   */
  static #unrolled(combat) {
    return Initiative.#members(combat).filter((combatant) => combatant.initiative == null);
  }

  /**
   * Whether beginning a combat opens the Begin Encounter dialog for this GM.
   * @param {Combat} combat The combat.
   * @returns {boolean} Whether it does.
   */
  static asksBeforeStart(combat) {
    if (!game.user.isGM || !Initiative.#standardOrder()) return false;
    return game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_CONFIRM) && Initiative.#unrolled(combat).length > 0;
  }

  /** Ask for initiative before an encounter begins. */
  static patchStart() {
    if (!Initiative.#standardOrder()) return;
    const proto = CONFIG.Combat.documentClass.prototype;
    const start = proto.startCombat;
    proto.startCombat = async function (...args) {
      if (!Initiative.asksBeforeStart(this)) return start.apply(this, args);
      if (!(await Initiative.#begin(this, Initiative.#unrolled(this)))) return this;
      const missing = Initiative.#unrolled(this).map((combatant) => combatant.id);
      if (missing.length) await this.rollInitiative(missing, { skipDialog: true });
      return start.apply(this, args);
    };
  }

  /**
   * The Begin Encounter dialog: resolves once the GM starts, or false when they close it.
   * @param {Combat} combat The combat about to begin.
   * @param {Combatant[]} unrolled Combatants without initiative.
   * @returns {Promise<boolean>} Whether to start.
   */
  static async #begin(combat, unrolled) {
    const extra = await BossPicker.render(combat);
    if (Initiative.requestsAllowed(combat)) Initiative.requestInitiative(combat);
    return new Promise((resolve) => {
      const dialog = Initiative.#rollDialog(combat, unrolled, {
        title: 'ROLLCALL.Initiative.Confirm.Title',
        start: _loc('ROLLCALL.Initiative.Confirm.Start'),
        rollStart: _loc('ROLLCALL.Initiative.Confirm.RollStart'),
        extra,
        onStart: async (_result, { element }) => {
          await BossPicker.save(combat, element);
          resolve(true);
        }
      });
      dialog.addEventListener('close', () => resolve(false));
    });
  }

  /**
   * A small icon button of the Begin Encounter and reroll dialogs.
   * @param {string} action What the button does: `roll` or `nudge`.
   * @param {string} icon Font Awesome icon name.
   * @param {string} label Localization key of its label.
   * @returns {string} HTML.
   */
  static #dialogButton(action, icon, label) {
    return `<button type="button" class="rc-begin-act rc-btn rc-btn-icon" data-begin="${action}" data-tooltip aria-label="${_loc(label)}"><i class="fa-solid ${icon}" inert></i></button>`;
  }

  /**
   * One combatant's line in the Begin Encounter and reroll dialogs.
   * @param {Combatant} combatant The combatant.
   * @returns {string} HTML.
   */
  static #dialogRow(combatant) {
    const rolled = combatant.initiative != null;
    const status = initiativeRolling(combatant)
      ? '<span class="rc-begin-status">&hellip;</span>'
      : rolled
        ? `<span class="rc-begin-status is-rolled">${getAdapter().initiativeLabel(combatant)}</span>`
        : combatant.hasPlayerOwner
          ? `<span class="rc-begin-status is-waiting">${_loc('ROLLCALL.Request.Waiting')}</span>${Initiative.#dialogButton('nudge', 'fa-bell', 'ROLLCALL.Nudge.Action')}`
          : '<span class="rc-begin-status">&ndash;</span>';
    const roll = rolled ? '' : Initiative.#dialogButton('roll', 'fa-dice-d20', 'COMBAT.InitiativeRoll');
    return `<li data-combatant-id="${combatant.id}"><img class="rc-portrait" src="${foundry.utils.escapeHTML(combatant.img ?? '')}" alt="" /><span>${foundry.utils.escapeHTML(combatant.name)}</span>${status}${roll}</li>`;
  }

  /**
   * A dialog listing who the players still roll for and who the GM rolls for, filling live, with a button to start.
   * @param {Combat} combat The combat.
   * @param {Combatant[]} combatants Combatants to list.
   * @param {object} options Dialog options.
   * @param {string} options.title Window title key.
   * @param {string} options.start Button label once everyone has rolled.
   * @param {string} options.rollStart Button label while some still have to roll.
   * @param {Function} options.onStart Called when the GM starts.
   * @param {string} [options.extra] HTML shown under the list.
   * @returns {DialogV2} The rendered dialog.
   */
  static #rollDialog(combat, combatants, { title, start, rollStart, onStart, extra = '' }) {
    const players = combatants.filter((combatant) => combatant.hasPlayerOwner);
    const gm = combatants.filter((combatant) => !combatant.hasPlayerOwner);
    const dialog = new DialogV2({
      window: { title, icon: 'fa-solid fa-dice-d20' },
      classes: ['roll-call', 'rc-begin'],
      content: `<div class="rc-begin-list"></div>${extra}`,
      ...(extra && { position: { width: BossPicker.WIDTH } }),
      buttons: [{ action: 'start', label: start, icon: 'fa-solid fa-play', class: 'rc-btn-primary', default: true }],
      submit: onStart
    });
    const section = (list, label) => (list.length ? `<h4 class="rc-sec">${_loc(label, { count: list.length })}</h4><ul>${list.map(Initiative.#dialogRow).join('')}</ul>` : '');
    const refresh = () => {
      const list = dialog.element?.querySelector('.rc-begin-list');
      if (!list) return;
      list.innerHTML = [section(players, 'ROLLCALL.Initiative.Confirm.Players'), section(gm, 'ROLLCALL.Initiative.Confirm.You')].join('');
      const label = dialog.element.querySelector('[data-action="start"] span');
      if (label) label.textContent = combatants.some((combatant) => combatant.initiative == null) ? rollStart : start;
    };
    const onClick = (event) => {
      const action = event.target.closest('[data-begin]')?.dataset.begin;
      const combatant = combat.combatants.get(event.target.closest('[data-combatant-id]')?.dataset.combatantId);
      if (!action || !combatant) return;
      if (action === 'roll') combat.rollInitiative([combatant.id], { skipDialog: true });
      else if (combatant.actor) nudgeRoll(combatant.actor, _loc('ROLLCALL.Request.Type.Initiative'));
    };
    const onUpdate = (document) => document.parent === combat && refresh();
    const hooks = ['updateCombatant', 'updateCombatantGroup'].map((name) => [name, Hooks.on(name, onUpdate)]);
    hooks.push([MODULE.HOOKS.INITIATIVE_SHOWN, Hooks.on(MODULE.HOOKS.INITIATIVE_SHOWN, (shown) => shown === combat && refresh())]);
    dialog.addEventListener('render', () => {
      dialog.element.querySelector('.rc-begin-list').addEventListener('click', onClick);
      refresh();
    });
    dialog.addEventListener('close', () => hooks.forEach(([name, id]) => Hooks.off(name, id)));
    dialog.render({ force: true });
    return dialog;
  }

  /**
   * Advance the round for another user. Primary GM only.
   * @param {string} combatId Combat id.
   * @param {{userId: string}} meta Relay metadata.
   * @returns {Promise<Combat>|undefined} The advance.
   */
  static #onNextRound(combatId, meta) {
    const combat = game.combats.get(combatId);
    const user = game.users.get(meta?.userId);
    if (!ATLAS.isPrimaryGM || !combat || !user) return;
    const allowed = combat.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING) ? user.isGM : combat.combatant?.testUserPermission(user, 'OWNER');
    if (allowed) return combat.nextRound();
  }

  /** Have core's Next sound follow the combatant Roll Call names as next, or nobody. */
  static patchNext() {
    if (!suiteEnabled(MODULE.SUITES.INITIATIVE)) return;
    Object.defineProperty(CONFIG.Combat.documentClass.prototype, 'nextCombatant', {
      configurable: true,
      /** @returns {Combatant|null} The combatant named as next, if any. */
      get() {
        return upNext(this) ?? null;
      }
    });
  }

  /**
   * Reroll initiative between rounds.
   * The primary GM starts it, since core runs turn events there and only that client knows who acted last.
   */
  static patchRound() {
    if (!Initiative.#standardOrder()) return;
    const proto = CONFIG.Combat.documentClass.prototype;
    const nextRound = proto.nextRound;
    const nextTurn = proto.nextTurn;
    proto.nextRound = async function (...args) {
      const last = this.combatants.get(this.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING));
      if (!this.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING)) {
        if (!game.users.activeGM || this.round < 1 || !game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REROLL)) return nextRound.apply(this, args);
        if (game.user.isGM) await Initiative.#beginReroll(this);
        else Initiative.#relay.broadcast(MODULE.RELAY.NEXT_ROUND, this.id);
        return this;
      }
      Initiative.#rerollDialog?.close();
      if (!ATLAS.isPrimaryGM) {
        Initiative.#relay.broadcast(MODULE.RELAY.NEXT_ROUND, this.id);
        return this;
      }
      await finishInitiative(this);
      if (!this.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING)) return this;
      await prepareOpening(this);
      await this.unsetFlag(MODULE.ID, MODULE.FLAGS.REROLLING);
      endOnLast(this, last);
      return nextRound.apply(this, args);
    };
    proto.nextTurn = async function (...args) {
      if (this.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING)) return this.nextRound();
      return nextTurn.apply(this, args);
    };
  }

  /** @type {DialogV2|null} The open reroll dialog, with its combat. */
  static #rerollDialog = null;

  /**
   * Clear initiative and roll the unowned combatants.
   * The flag keeps the combatant who acted last during the reroll.
   * @param {Combat} combat The combat.
   */
  static async #beginReroll(combat) {
    const last = combat.combatant;
    await emptyTurn(combat, { changes: { [`flags.${MODULE.ID}.${MODULE.FLAGS.REROLLING}`]: last?.id ?? true }, options: { rollCallReroll: true } });
    await holdClock(combat);
    const npcs = Initiative.#members(combat)
      .filter((combatant) => !combatant.hasPlayerOwner)
      .map((combatant) => combatant.id);
    if (npcs.length) await combat.rollInitiative(npcs, { skipDialog: true });
    if (Initiative.requestsAllowed(combat)) Initiative.requestInitiative(combat);
    Initiative.openRerollDialog(combat);
  }

  /**
   * Open the GM's reroll dialog listing who has rolled, with a button to start the round.
   * @param {Combat} combat The rerolling combat.
   */
  static openRerollDialog(combat) {
    Initiative.#rerollDialog?.close();
    const round = combat.round + 1;
    const combatants = Initiative.#members(combat);
    const dialog = Initiative.#rollDialog(combat, combatants, {
      title: 'ROLLCALL.Initiative.Reroll.Title',
      start: _loc('ROLLCALL.Initiative.Reroll.Start', { round }),
      rollStart: _loc('ROLLCALL.Initiative.Reroll.RollStart', { round }),
      onStart: async () => {
        const missing = combatants.filter((combatant) => combatant.initiative == null).map((combatant) => combatant.id);
        if (missing.length) await combat.rollInitiative(missing, { skipDialog: true });
        return combat.nextRound();
      }
    });
    dialog.addEventListener('close', () => Initiative.#rerollDialog === dialog && (Initiative.#rerollDialog = null));
    Initiative.#rerollDialog = dialog;
  }

  /** Rebuild every combat's turns after reverse order changes. */
  static #resort() {
    for (const combat of game.combats) combat.setupTurns();
    ui.combat.render();
  }

  /**
   * Queue a new NPC combatant for an initiative roll on the primary GM.
   * @param {Combatant} combatant The created combatant.
   * @returns {boolean} Whether it was queued.
   */
  static #queueRoll(combatant) {
    if (!ATLAS.isPrimaryGM || !game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_AUTO_ROLL) || initiativeMode() !== 'standard') return false;
    if (combatant.hasPlayerOwner || combatant.initiative != null || isEvent(combatant)) return false;
    Initiative.#pending.add(combatant);
    return true;
  }

  /** Roll every queued combatant in the GM's roll mode; Privacy whispers the ones it hides. */
  static #rollPending() {
    for (const [combat, combatants] of Initiative.#drain(Initiative.#pending))
      combat.rollInitiative(
        combatants.map((combatant) => combatant.id),
        { skipDialog: true }
      );
  }

  /**
   * Store a group member's new initiative on its group.
   * @param {Combatant} combatant The updated combatant.
   * @param {object} changes Changed data.
   */
  static #syncGroup(combatant, changes) {
    if (!('initiative' in changes) || !Initiative.#syncsGroups()) return;
    const group = combatant.group;
    if (group && group.initiative !== changes.initiative) group.update({ initiative: changes.initiative });
  }

  /**
   * Sort the turns again once a group's initiative changes.
   * @param {foundry.documents.CombatantGroup} group The updated group.
   * @param {object} changes Changed data.
   */
  static #resortGroup(group, changes) {
    if (!('initiative' in changes) || !Initiative.#sharesGroups()) return;
    const combat = group.parent;
    const active = combat.combatant;
    combat.setupTurns();
    ui.combat.render();
    const turn = combat.turns.indexOf(active);
    if (ATLAS.isPrimaryGM && active && turn !== combat.turn) combat.update({ turn }, { turnEvents: false });
  }

  /**
   * Clear the initiative of groups whose members were all reset.
   * @param {Combat} combat The updated combat.
   * @param {object} changes Changed data.
   */
  static #clearResetGroups(combat, changes) {
    if (!changes.combatants || !Initiative.#syncsGroups()) return;
    const updates = combat.groups
      .filter((group) => group.initiative != null && [...group.members].every((member) => member._source.initiative == null))
      .map((group) => ({ _id: group.id, initiative: null }));
    if (updates.length) combat.updateEmbeddedDocuments('CombatantGroup', updates);
  }
}
