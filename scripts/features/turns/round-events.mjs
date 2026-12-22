import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { isEvent, viewedCombat } from '../../utils/combat.mjs';
import {
  addRoundEvents,
  eventWhen,
  landingTurn,
  logFired,
  needsOpening,
  pendingOn,
  prepareOpening,
  promptRoundEvent,
  removeRoundEvent,
  roundEvents,
  syncTurnEvents,
  upcomingEvents
} from '../../utils/round-events.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';

/** Round events: scheduled extra turns, lair turns included. */
export class RoundEvents {
  /** @type {Set<Combatant>} Combatants of lair creatures added by this GM and waiting for their lair turn. */
  static #lairs = new Set();

  /** Add the queued lair turns once a burst of new combatants settles. */
  static #queueLairTurns = foundry.utils.debounce(() => RoundEvents.#addLairTurns(), 100);

  /** @type {object|null} ATLAS registration handle used to send a player's round advance to the primary GM. */
  static #relay = null;

  /** @type {WeakMap<Combat, number>} Round this player last asked the primary GM to end, by combat. */
  static #sent = new WeakMap();

  /**
   * Hook turn and round changes, the core tracker and its encounter menu.
   * @param {object} atlas ATLAS registration handle.
   */
  static register(atlas) {
    if (!suiteEnabled(MODULE.SUITES.ROUND_EVENTS)) return;
    RoundEvents.#relay = atlas;
    Hooks.on(MODULE.RELAY.EVENT_ROUND, RoundEvents.#onEventRound);
    Hooks.on('createCombatant', RoundEvents.#onCreateCombatant);
    Hooks.on('combatTurnChange', RoundEvents.#onTurnChange);
    Hooks.on('combatRound', (combat, changes) => void (changes.turn = landingTurn(combat, changes.round, changes.turn)));
    Hooks.on('updateCombat', (combat, changes) => 'round' in changes && ATLAS.isPrimaryGM && syncTurnEvents(combat));
    Hooks.on('deleteCombatant', RoundEvents.#onDeleteCombatant);
    Hooks.on('renderCombatTracker', RoundEvents.#addRows);
    Hooks.on('blackFlag.preCombatRecovery', (combatant) => !isEvent(combatant));
    Hooks.on('getCombatContextOptions', (_tracker, entries) =>
      entries.push({
        label: 'ROLLCALL.RoundEvents.Add',
        icon: 'fa-solid fa-hourglass-half',
        visible: () => game.user.isGM && !!viewedCombat(),
        onClick: () => promptRoundEvent(viewedCombat())
      })
    );
  }

  /**
   * Bring the events in the order up to date before a round begins.
   */
  static patch() {
    if (!suiteEnabled(MODULE.SUITES.ROUND_EVENTS)) return;
    const proto = CONFIG.Combat.documentClass.prototype;
    const { startCombat, nextRound } = proto;
    proto.startCombat = async function (...args) {
      await prepareOpening(this);
      return startCombat.apply(this, args);
    };
    proto.nextRound = async function (...args) {
      if (!game.user.isGM && game.users.activeGM && (RoundEvents.#sent.get(this) === this.round || needsOpening(this))) {
        RoundEvents.#sent.set(this, this.round);
        RoundEvents.#relay.broadcast(MODULE.RELAY.EVENT_ROUND, this.id, this.round);
        return this;
      }
      await prepareOpening(this);
      return nextRound.apply(this, args);
    };
    for (const kind of ['_onStartTurn', '_onEndTurn']) {
      const original = proto[kind];
      proto[kind] = async function (combatant, context, ...args) {
        if (!context.skipped || !isEvent(combatant)) return original.call(this, combatant, context, ...args);
      };
    }
  }

  /**
   * Advance the round on the primary GM for a player ending the round's last turn.
   * @param {string} combatId Combat id.
   * @param {number} round Round the player ended.
   * @param {{userId: string}} meta Relay metadata.
   * @returns {Promise<Combat>|undefined} The advance.
   */
  static #onEventRound(combatId, round, meta) {
    const combat = game.combats.get(combatId);
    const user = game.users.get(meta?.userId);
    if (!ATLAS.isPrimaryGM || !user || combat?.round !== round) return;
    if (combat.combatant?.testUserPermission(user, 'OWNER')) return combat.nextRound();
  }

  /**
   * Fire a turn event when its turn starts, on the primary GM.
   * @param {Combat} combat The combat whose turn changed.
   */
  static async #onTurnChange(combat) {
    if (!ATLAS.isPrimaryGM || !combat.started) return;
    const eventId = combat.combatant?.getFlag(MODULE.ID, MODULE.FLAGS.EVENT);
    if (eventId) await RoundEvents.trigger(combat, eventId);
  }

  /**
   * Post a fired event's chat line, to GMs only when players do not see it.
   * @param {object} event The round event.
   */
  static #postFired(event) {
    const content = `<p><strong>${_loc('ROLLCALL.RoundEvents.Fired')}</strong> ${foundry.utils.escapeHTML(event.label)}</p>`;
    ChatMessage.create({ content, speaker: { alias: MODULE.NAME }, whisper: event.visible ? [] : ChatMessage.getWhisperRecipients('GM') });
  }

  /**
   * Fire an event, once per round.
   * @param {Combat} combat The combat.
   * @param {string} eventId The event id.
   */
  static async trigger(combat, eventId) {
    const event = roundEvents(combat).find((entry) => entry.id === eventId);
    if (!event || !pendingOn(event, combat.round)) return;
    await logFired(combat, event.id, combat.round);
    RoundEvents.#postFired(event);
  }

  /**
   * When the GM removes a turn event's combatant by hand, remove the event too, so it does not come back next round.
   * @param {Combatant} combatant The deleted combatant.
   * @param {object} options Deletion options; Roll Call marks its own with `rollCallSync`.
   * @param {string} userId Id of the deleting user.
   */
  static #onDeleteCombatant(combatant, options, userId) {
    const eventId = combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT);
    if (eventId && userId === game.user.id && !options.rollCallSync) removeRoundEvent(combatant.parent, eventId);
  }

  /**
   * List the viewed combat's upcoming events in the core tracker.
   * @param {foundry.applications.sidebar.tabs.CombatTracker} tracker The core tracker.
   * @param {HTMLElement} element Its rendered element.
   */
  static #addRows(tracker, element) {
    const combat = tracker.viewed;
    const list = element.querySelector('.combat-tracker');
    if (!combat || !list || element.classList.contains('rc-tab')) return;
    const rows = upcomingEvents(combat).map(({ event, round }) => {
      const row = document.createElement('li');
      row.className = 'rc-tracker-event';
      const label = document.createElement('span');
      label.textContent = `${event.label} (${eventWhen(event, round)})`;
      row.append(Object.assign(document.createElement('i'), { className: 'fa-solid fa-user-clock' }), label);
      if (game.user.isGM) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'inline-control icon fa-solid fa-xmark';
        remove.ariaLabel = _loc('ATLAS.Common.Remove');
        remove.addEventListener('click', () => removeRoundEvent(combat, event.id));
        row.append(remove);
      }
      return row;
    });
    list.prepend(...rows);
  }

  /**
   * Queue a lair turn for a creature with lair actions this GM adds.
   * @param {Combatant} combatant The new combatant.
   * @param {object} _options Creation options.
   * @param {string} userId Id of the creating user.
   */
  static #onCreateCombatant(combatant, _options, userId) {
    if (userId !== game.user.id || !game.user.isGM || isEvent(combatant)) return;
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.LAIR_PROMPT)) return;
    if (getAdapter().lairInitiative(combatant.actor) == null) return;
    RoundEvents.#lairs.add(combatant);
    RoundEvents.#queueLairTurns();
  }

  /** Add a lair turn for every queued creature without one yet. */
  static async #addLairTurns() {
    const queued = Map.groupBy(RoundEvents.#lairs, (combatant) => combatant.parent);
    RoundEvents.#lairs.clear();
    for (const [combat, combatants] of queued) {
      const covered = new Set(roundEvents(combat).map((event) => event.lair));
      const actors = new Map(combatants.toReversed().map(({ actor }) => [actor.id, actor]));
      const entries = [...actors.values()]
        .filter((actor) => !covered.has(actor.id))
        .map((actor) => ({ label: _loc('ROLLCALL.Lair.Name'), initiative: getAdapter().lairInitiative(actor), img: actor.img, lair: actor.id }));
      if (entries.length) await addRoundEvents(combat, entries);
    }
  }
}
