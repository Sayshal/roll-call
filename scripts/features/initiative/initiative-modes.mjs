import { MODULE } from '../../constants.mjs';
import { announce } from '../../utils/announce.mjs';
import { combatantArt } from '../../utils/card-data.mjs';
import { emptyTurn, endOnLast, initiativeMode, isEvent, onlineOwners, runOnce } from '../../utils/combat.mjs';
import { turnHeld } from '../../utils/dice.mjs';
import { randomEntry } from '../../utils/effects.mjs';
import { canSee, displayName } from '../../utils/privacy.mjs';
import { ableCombatants, canClaim, combatantSide, pickChoices, pickLabel, roundPool, sideContinues, waitingToAct } from '../../utils/sides.mjs';
import { Requests } from '../roll-bar/requests.mjs';

/** Side, Zipper and Popcorn initiative: each drives core's turn order by writing ordering values into initiative. */
export class InitiativeModes {
  /** @type {object|null} ATLAS registration handle used to send picks to the primary GM. */
  static #relay = null;

  /** @type {Function|null} The `nextRound` beneath these wraps. */
  static #nextRound = null;

  /** @type {Function|null} The `startCombat` beneath these wraps. */
  static #startCombat = null;

  /** @type {number} Longest wait for a side's turn events, in milliseconds, in case one of them fails. */
  static #TURN_EVENTS_TIMEOUT = 5000;

  /**
   * Listen for picks relayed to the primary GM.
   * @param {object} atlas ATLAS registration handle.
   */
  static register(atlas) {
    if (initiativeMode() === 'standard') return;
    InitiativeModes.#relay = atlas;
    Hooks.on(MODULE.RELAY.PICK, InitiativeModes.#onPick);
    const sync = () => InitiativeModes.#syncPrompt();
    for (const hook of ['ready', 'updateCombat', 'deleteCombat', 'combatStart', 'createCombatant', 'updateCombatant', 'deleteCombatant', 'userConnected', MODULE.HOOKS.INITIATIVE_SHOWN])
      Hooks.on(hook, sync);
  }

  /** @type {string} Combatants offered in the open pick prompt, so unchanged updates don't redraw it. */
  static #promptKey = '';

  /**
   * Show this user the Who Goes Next prompt while the pick is theirs, and remove it otherwise.
   * The GM is offered a players' pick only when none of the players who could make it are online.
   */
  static #syncPrompt() {
    const combat = game.combat;
    InitiativeModes.#autoPick(combat);
    if (turnHeld(combat)) return;
    combat?.combatant?.token?.object?.renderFlags.set({ refreshTurnMarker: true });
    const choices = combat ? combat.turns.filter((combatant) => canClaim(combatant)) : [];
    const key = choices.map((combatant) => combatant.id).join();
    if (key === InitiativeModes.#promptKey) return;
    InitiativeModes.#promptKey = key;
    document.querySelector('.rc-announce.is-pick')?.remove();
    if (!choices.length) return;
    announce({
      variant: 'pick',
      title: _loc('ROLLCALL.Initiative.Pick.Prompt'),
      rows: choices.map((combatant) => ({
        id: combatant.id,
        enemy: combatantSide(combatant) === 'enemies',
        name: displayName(game.user, combatant),
        img: canSee(game.user, combatant, 'name') ? combatantArt(combatant) : (combatant.token?.texture.src ?? combatant.img)
      })),
      glow: false,
      persist: true,
      stale: () => key !== InitiativeModes.#promptKey,
      actions: { pick: (element) => InitiativeModes.takeTurn(combat.combatants.get(element.dataset.combatantId)) }
    });
  }

  /** @type {string} The last pick given automatically, so repeated hooks don't queue it twice. */
  static #autoKey = '';

  /**
   * On the primary GM, give the turn straight away when the open pick has only one choice.
   * @param {Combat} combat The combat.
   */
  static #autoPick(combat) {
    if (!ATLAS.isPrimaryGM || !combat?.getFlag(MODULE.ID, MODULE.FLAGS.PICKER)) return;
    const choices = pickChoices(combat);
    const key = `${combat.id}.${combat.round}.${combat.turn}.${choices[0]?.id}`;
    if (choices.length !== 1 || key === InitiativeModes.#autoKey) return;
    InitiativeModes.#autoKey = key;
    InitiativeModes.#onPick(combat.id, 'claim', choices[0].id, { userId: game.user.id });
  }

  /** Wrap starting, advancing and rewinding combat so the chosen mode decides who acts next. */
  static patch() {
    const mode = initiativeMode();
    if (mode === 'standard') return;
    const proto = CONFIG.Combat.documentClass.prototype;
    InitiativeModes.#startCombat = proto.startCombat;
    InitiativeModes.#nextRound = proto.nextRound;
    const handlers = mode === 'side' ? InitiativeModes.#side : InitiativeModes.#picks;
    proto.startCombat = async function () {
      if (!game.user.isGM) return this;
      await handlers.start(this);
      return this;
    };
    proto.nextTurn = async function () {
      if (!this.started) return this;
      await handlers.end(this);
      return this;
    };
    proto.nextRound = proto.nextTurn;
    const token = CONFIG.Token.objectClass.prototype;
    const refreshTurnMarker = token._refreshTurnMarker;
    token._refreshTurnMarker = function () {
      refreshTurnMarker.call(this);
      if (!this.turnMarker || !pickLabel(game.combat)) return;
      canvas.tokens.turnMarkers.delete(this);
      this.turnMarker.destroy();
      this.turnMarker = null;
    };
    const rewind = async function () {
      ui.notifications.warn('ROLLCALL.Initiative.Pick.NoRewind', { localize: true });
      return this;
    };
    proto.previousTurn = rewind;
    proto.previousRound = rewind;
    if (mode === 'side') InitiativeModes.#patchTurnSound(proto);
  }

  /**
   * Keep core's turn sound quiet while the acting side moves to its last combatant to end the round.
   * @param {Combat} proto The combat document class's prototype.
   */
  static #patchTurnSound(proto) {
    const playSound = proto._playCombatSound;
    proto._playCombatSound = function (announcement) {
      if (announcement !== 'yourTurn' || !sideContinues(this)) playSound.call(this, announcement);
    };
  }

  /**
   * The ordering value for the next pick: one below the lowest value so far.
   * @param {Combat} combat The combat.
   * @returns {number} Ordering value.
   */
  static #nextValue(combat) {
    const values = combat.combatants.filter((combatant) => Number.isNumeric(combatant.initiative)).map((combatant) => combatant.initiative);
    return values.length ? Math.min(...values) - 1 : 100;
  }

  /**
   * Send a request to the primary GM, or run it here when this client is the primary GM.
   * @param {Combat} combat The combat.
   * @param {string} kind `claim` or `end`.
   * @param {string|null} combatantId The chosen combatant.
   * @returns {Promise|undefined} The dispatched work, when any.
   */
  static #send(combat, kind, combatantId = null) {
    if (ATLAS.isPrimaryGM) return InitiativeModes.#onPick(combat.id, kind, combatantId, { userId: game.user.id });
    InitiativeModes.#relay.broadcast(MODULE.RELAY.PICK, combat.id, kind, combatantId);
  }

  /** @type {Promise} Picks applied so far, in order. */
  static #applied = Promise.resolve();

  /**
   * Queue a pick on the primary GM.
   * @param {string} combatId Combat id.
   * @param {string} kind `claim` or `end`.
   * @param {string|null} combatantId The chosen combatant.
   * @param {{userId: string}} meta Relay metadata.
   * @returns {Promise|undefined} The queued work, on the primary GM.
   */
  static #onPick(combatId, kind, combatantId, meta) {
    if (!ATLAS.isPrimaryGM) return;
    if (initiativeMode() === 'side') return game.users.get(meta?.userId)?.isGM ? InitiativeModes.#side.end(game.combats.get(combatId)) : undefined;
    InitiativeModes.#applied = InitiativeModes.#applied.then(() => InitiativeModes.#applyPick(combatId, kind, combatantId, meta)).catch((error) => ATLAS.log(1, 'Initiative pick failed:', error));
    return InitiativeModes.#applied;
  }

  /**
   * Apply a pick after checking the sender may make it.
   * @param {string} combatId Combat id.
   * @param {string} kind `claim` or `end`.
   * @param {string|null} combatantId The chosen combatant.
   * @param {{userId: string}} meta Relay metadata.
   * @returns {Promise} The dispatched work.
   */
  static async #applyPick(combatId, kind, combatantId, meta) {
    const combat = game.combats.get(combatId);
    const user = game.users.get(meta?.userId);
    if (!combat || !user) return;
    const combatant = combat.combatants.get(combatantId);
    const owns = (member) => user.isGM || !!member?.testUserPermission(user, 'OWNER');
    const mode = initiativeMode();
    if (mode === 'popcorn' && kind === 'end' && owns(combat.combatant)) {
      return combat.setFlag(MODULE.ID, MODULE.FLAGS.PICKER, combat.combatant?.id ?? true);
    }
    if (mode === 'popcorn' && kind === 'claim' && combatant && combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER) && pickChoices(combat).includes(combatant)) {
      const picker = combat.combatants.get(combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER));
      if (!user.isGM && (!owns(picker) || combatant.hidden)) return;
      const pick = InitiativeModes.#ambush(combat, combatant, user);
      if (!combat.started) return InitiativeModes.#openOn(combat, pick);
      await combat.unsetFlag(MODULE.ID, MODULE.FLAGS.PICKER);
      return InitiativeModes.#popcornApply(combat, pick);
    }
    if (mode !== 'zipper') return;
    if (kind === 'end' && owns(combat.combatant) && !combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT) && !InitiativeModes.#facing.has(combat.id)) return InitiativeModes.#zipperEnd(combat);
    const slot = combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT);
    const claimable = combatant && roundPool(combat).includes(combatant) && combatantSide(combatant) === slot;
    const picker = combat.combatants.get(combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER));
    if (kind === 'claim' && claimable && (user.isGM || (owns(picker) && !combatant.hidden))) return InitiativeModes.#zipperApply(combat, InitiativeModes.#ambush(combat, combatant, user));
  }

  /**
   * Write ordering values silently, then advance the round.
   * @param {Combat} combat The combat.
   * @param {Combatant} last The combatant who acted last.
   * @param {Object<string, number|null>} values Ordering values by combatant id; others are cleared.
   * @param {object} [flags] Extra combat flags to write with the values.
   */
  static async #advanceRound(combat, last, values, flags = {}) {
    const changes = Object.fromEntries(Object.entries(flags).map(([key, value]) => [`flags.${MODULE.ID}.${key}`, value]));
    await emptyTurn(combat, { values, changes });
    endOnLast(combat, last);
    await InitiativeModes.#nextRound.call(combat);
  }

  /**
   * Move the turn forward to a picked combatant.
   * @param {Combat} combat The combat.
   * @param {Combatant} pick The combatant whose turn starts.
   * @returns {Promise<Combat>|undefined} The update.
   */
  static #advanceTo(combat, pick) {
    const turn = combat.turns.indexOf(pick);
    if (turn <= combat.turn) return;
    const updateData = { round: combat.round, turn };
    const updateOptions = { direction: 1, worldTime: { delta: combat.getTimeDelta(combat.round, combat.turn, combat.round, turn) } };
    Hooks.callAll('combatTurn', combat, updateData, updateOptions);
    return combat.update(updateData, updateOptions);
  }

  /** @type {Set<string>} Combats whose face-off card is waiting on rolls. */
  static #facing = new Set();

  /**
   * The face-off formula from settings, falling back to a d20 when it doesn't parse.
   * @returns {string} Roll formula.
   */
  static #faceOffFormula() {
    const formula = game.settings.get(MODULE.ID, MODULE.SETTINGS.FACE_OFF_ROLL);
    return Roll.validate(formula) ? formula : '1d20';
  }

  /**
   * Post the face-off as a contested roll and wait for the winner.
   * When a side has nobody with a token to roll, the first side is picked at random from those present.
   * @param {Combat} combat The combat.
   * @param {object} [options] Face-off options.
   * @param {boolean} [options.ask] Let the GM choose the party roller when the setting says so.
   * @returns {Promise<{first: string, picker: string|null}|null>} The side that goes first, or null when the card was deleted.
   */
  static async #faceOff(combat, { ask = true } = {}) {
    const living = ableCombatants(combat);
    const enemies = living.filter((combatant) => combatantSide(combatant) === 'enemies' && combatant.token);
    if (!enemies.length || !living.some((combatant) => combatantSide(combatant) === 'allies' && combatant.token)) {
      const sides = [...new Set(living.map(combatantSide))];
      const first = randomEntry(sides) ?? 'allies';
      await combat.setFlag(MODULE.ID, MODULE.FLAGS.SIDES, { first });
      return { first, picker: null };
    }
    const ally = await InitiativeModes.#faceOffRoller(combat, ask);
    if (!ally) return null;
    const enemy = enemies.find((combatant) => !combatant.hidden) ?? enemies[0];
    InitiativeModes.#facing.add(combat.id);
    try {
      for (;;) {
        const result = await Requests.contestedRoll(ally.token, enemy.token, { typeA: `dice:${InitiativeModes.#faceOffFormula()}`, title: _loc('ROLLCALL.Initiative.FaceOff.Title'), combat });
        if (!result || result.cancelled) return null;
        if (!result.winner) continue;
        const first = result.winner === ally.token.id ? 'allies' : 'enemies';
        await combat.setFlag(MODULE.ID, MODULE.FLAGS.SIDES, { first });
        return { first, picker: first === 'allies' ? ally.id : null };
      }
    } finally {
      InitiativeModes.#facing.delete(combat.id);
    }
  }

  /**
   * The party member who rolls the face-off.
   * @param {Combat} combat The combat.
   * @param {boolean} ask Let the GM choose when the setting says so.
   * @returns {Promise<Combatant|null>} The roller, or null when the GM cancels or the party is empty.
   */
  static async #faceOffRoller(combat, ask) {
    const party = ableCombatants(combat).filter((combatant) => combatantSide(combatant) === 'allies' && combatant.token);
    const players = party.filter((combatant) => onlineOwners(combatant).length);
    const pool = players.length ? players : party;
    if (pool.length < 2 || !ask || game.settings.get(MODULE.ID, MODULE.SETTINGS.FACE_OFF_ROLLER) !== 'gm') return randomEntry(pool) ?? null;
    const id = await foundry.applications.api.DialogV2.wait({
      classes: ['roll-call'],
      window: { title: 'ROLLCALL.Initiative.FaceOff.Title', icon: 'fa-solid fa-dice-d20' },
      content: `<p>${_loc('ROLLCALL.Initiative.FaceOff.Choose')}</p>`,
      buttons: pool.map((combatant) => ({ action: combatant.id, label: combatant.name, icon: 'fa-solid fa-dice-d20', class: 'rc-btn rc-btn-fill' })),
      rejectClose: false
    });
    return combat.combatants.get(id) ?? null;
  }

  /**
   * Run the face-off before the first turn, then set up the mode once a side wins.
   * @param {Combat} combat The combat.
   * @param {Function} begin The mode's setup, given the winning side and the party member who rolled when it won.
   * @returns {Promise|undefined} The setup.
   */
  static async #openWithFaceOff(combat, begin) {
    if (InitiativeModes.#facing.has(combat.id) || combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT)) return;
    const result = await InitiativeModes.#faceOff(combat);
    if (result) return begin(combat, result.first, result.picker);
  }

  /**
   * The side that acts first this round, rerolled at a new round when Reroll Initiative Every Round is on.
   * @param {Combat} combat The combat.
   * @returns {Promise<string>} `allies` or `enemies`.
   */
  static async #roundFirst(combat) {
    if (game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REROLL)) {
      const result = await InitiativeModes.#faceOff(combat, { ask: false });
      if (result) return result.first;
    }
    return combat.getFlag(MODULE.ID, MODULE.FLAGS.SIDES)?.first ?? 'allies';
  }

  /* -------------------------------------------- */
  /*  Zipper and Popcorn                          */
  /* -------------------------------------------- */

  /** @type {object} Zipper and Popcorn handlers. */
  static #picks = {
    /**
     * Post the face-off card; the first slot or pick opens once a side wins.
     * @param {Combat} combat The combat.
     * @returns {Promise|undefined} The setup.
     */
    start(combat) {
      return InitiativeModes.#openWithFaceOff(combat, InitiativeModes.#picks.begin);
    },
    /**
     * Clear initiative and open the winning side's slot once the face-off is decided.
     * @param {Combat} combat The combat.
     * @param {string} first The side that picks first.
     * @param {string|null} picker The party member who won the face-off and picks the opener; null for the GM.
     */
    async begin(combat, first, picker) {
      await combat.updateEmbeddedDocuments(
        'Combatant',
        combat.combatants.filter((combatant) => !isEvent(combatant)).map((combatant) => ({ _id: combatant.id, initiative: null }))
      );
      await combat.update({ [`flags.${MODULE.ID}.${MODULE.FLAGS.SLOT}`]: first, [`flags.${MODULE.ID}.${MODULE.FLAGS.PICKER}`]: picker ?? true });
    },
    /**
     * End the acting combatant's turn and open the next slot.
     * @param {Combat} combat The combat.
     */
    async end(combat) {
      if (!game.user.isGM && !combat.combatant?.isOwner) return;
      InitiativeModes.#send(combat, 'end');
    }
  };

  /**
   * Give the pick the next ordering value and advance to it, or open the next round on it when everyone has acted.
   * @param {Combat} combat The combat.
   * @param {Combatant} pick The chosen combatant.
   * @returns {Promise} The dispatched work.
   */
  static async #popcornApply(combat, pick) {
    const acting = combat.combatant;
    if (!waitingToAct(combat).length) return InitiativeModes.#advanceRound(combat, acting, { [pick.id]: 100 });
    if (pick.initiative != null) return;
    await combat.updateEmbeddedDocuments('Combatant', [{ _id: pick.id, initiative: InitiativeModes.#nextValue(combat) }], { turnEvents: false });
    await InitiativeModes.#advanceTo(combat, pick);
  }

  /**
   * Open the next side's slot.
   * @param {Combat} combat The combat.
   */
  static async #zipperEnd(combat) {
    const acting = combat.combatant;
    const pool = waitingToAct(combat);
    let slot;
    let pending = false;
    if (!pool.length) {
      slot = await InitiativeModes.#roundFirst(combat);
      pending = true;
    } else {
      const other = combatantSide(acting) === 'allies' ? 'enemies' : 'allies';
      slot = pool.some((combatant) => combatantSide(combatant) === other) ? other : combatantSide(pool[0]);
    }
    await combat.update({
      [`flags.${MODULE.ID}.${MODULE.FLAGS.SLOT}`]: slot,
      [`flags.${MODULE.ID}.${MODULE.FLAGS.SLOT_ROUND}`]: pending,
      [`flags.${MODULE.ID}.${MODULE.FLAGS.PICKER}`]: acting?.id ?? true
    });
  }

  /**
   * A player's pick, or, at the chance the setting gives, a random hidden combatant on the same side going instead.
   * @param {Combat} combat The combat.
   * @param {Combatant} pick The picked combatant.
   * @param {User} user The user who picked.
   * @returns {Combatant} The combatant who takes the turn.
   */
  static #ambush(combat, pick, user) {
    const chance = game.settings.get(MODULE.ID, MODULE.SETTINGS.HIDDEN_PICK_CHANCE);
    if (user.isGM || !chance || Math.random() * 100 >= chance) return pick;
    const hidden = pickChoices(combat).filter((combatant) => combatant.hidden && combatantSide(combatant) === combatantSide(pick));
    return randomEntry(hidden) ?? pick;
  }

  /**
   * Start the encounter on the opening pick.
   * @param {Combat} combat The combat.
   * @param {Combatant} pick The combatant who opens.
   * @returns {Promise<Combat>} The started combat.
   */
  static async #openOn(combat, pick) {
    await pick.update({ initiative: 100 });
    await combat.update({ [`flags.${MODULE.ID}.${MODULE.FLAGS.SLOT}`]: null, [`flags.${MODULE.ID}.${MODULE.FLAGS.PICKER}`]: null });
    return InitiativeModes.#startCombat.call(combat);
  }

  /**
   * Give the slot to a combatant: start the encounter, start the next round, or advance the turn to it.
   * @param {Combat} combat The combat.
   * @param {Combatant} pick The chosen combatant.
   * @returns {Promise} The dispatched work.
   */
  static async #zipperApply(combat, pick) {
    const slotFlags = { [MODULE.FLAGS.SLOT]: null, [MODULE.FLAGS.SLOT_ROUND]: false, [MODULE.FLAGS.PICKER]: null };
    if (!combat.started) return InitiativeModes.#openOn(combat, pick);
    if (combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT_ROUND)) return InitiativeModes.#advanceRound(combat, combat.combatant, { [pick.id]: 100 }, slotFlags);
    await combat.updateEmbeddedDocuments('Combatant', [{ _id: pick.id, initiative: InitiativeModes.#nextValue(combat) }], { turnEvents: false });
    await combat.update({ [`flags.${MODULE.ID}.${MODULE.FLAGS.SLOT}`]: null, [`flags.${MODULE.ID}.${MODULE.FLAGS.PICKER}`]: null });
    await InitiativeModes.#advanceTo(combat, pick);
  }

  /**
   * Claim the next turn for a combatant.
   * @param {Combatant} combatant The combatant taking the turn.
   */
  static takeTurn(combatant) {
    InitiativeModes.#send(combatant.parent, 'claim', combatant.id);
  }

  /* -------------------------------------------- */
  /*  Side                                        */
  /* -------------------------------------------- */

  /** @type {object} Side handlers. */
  static #side = {
    /**
     * Post the face-off card; the encounter starts once a side wins.
     * @param {Combat} combat The combat.
     * @returns {Promise|undefined} The setup.
     */
    start(combat) {
      return InitiativeModes.#openWithFaceOff(combat, InitiativeModes.#side.begin);
    },
    /**
     * Order the winning side first and begin on it once the face-off is decided.
     * @param {Combat} combat The combat.
     * @param {string} first The side that acts first.
     */
    async begin(combat, first) {
      await combat.updateEmbeddedDocuments('Combatant', InitiativeModes.#sideValues(combat, first));
      await combat.setFlag(MODULE.ID, MODULE.FLAGS.SLOT, first);
      await InitiativeModes.#startCombat.call(combat);
    },
    /**
     * End the active side's turn. Primary GM only.
     * @param {Combat|undefined} combat The combat, missing when it was deleted while a request was on its way.
     * @returns {Promise} The dispatched work.
     */
    async end(combat) {
      if (!combat || !game.user.isGM || InitiativeModes.#facing.has(combat.id)) return;
      if (!ATLAS.isPrimaryGM) return InitiativeModes.#send(combat, 'end');
      return runOnce(combat, 'side', () => InitiativeModes.#side.advance(combat));
    },
    /**
     * Hand over to the other side, or end the round after the second side.
     * @param {Combat} combat The combat.
     * @returns {Promise} The dispatched work.
     */
    async advance(combat) {
      const slot = combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT);
      const other = slot === 'allies' ? 'enemies' : 'allies';
      const next = combat.turns.findIndex((combatant, index) => index > combat.turn && combatant.initiative !== combat.combatant?.initiative);
      if (next >= 0) return combat.update({ turn: next, [`flags.${MODULE.ID}.${MODULE.FLAGS.SLOT}`]: other }, { direction: 1 });
      const done = combat.combatants.filter((combatant) => combatant.getFlag(MODULE.ID, MODULE.FLAGS.DONE));
      if (done.length)
        await combat.updateEmbeddedDocuments(
          'Combatant',
          done.map((combatant) => ({ _id: combatant.id, [`flags.${MODULE.ID}.${MODULE.FLAGS.DONE}`]: _del })),
          { turnEvents: false }
        );
      const first = await InitiativeModes.#roundFirst(combat);
      if (first === other) {
        await combat.setFlag(MODULE.ID, MODULE.FLAGS.SLOT, first);
        return InitiativeModes.#nextRound.call(combat);
      }
      const last = combat.turns.length - 1;
      if (combat.turn < last) {
        let hook;
        const turnsEnded = new Promise((resolve) => {
          hook = Hooks.on('combatTurnChange', (changed, _prior, current) => changed === combat && current.turn === last && resolve());
        });
        await combat.update({ turn: last }, { direction: 1 });
        if (combat.turn === last) await Promise.race([turnsEnded, new Promise((resolve) => setTimeout(resolve, InitiativeModes.#TURN_EVENTS_TIMEOUT))]);
        Hooks.off('combatTurnChange', hook);
        if (combat.turn !== last) return;
      }
      const values = Object.fromEntries(InitiativeModes.#sideValues(combat, first).map(({ _id, initiative }) => [_id, initiative]));
      await InitiativeModes.#advanceRound(combat, combat.combatant, values, { [MODULE.FLAGS.SLOT]: first });
    }
  };

  /**
   * Ordering values for Side mode: every member of the first side above every member of the other.
   * @param {Combat} combat The combat.
   * @param {string} first The side acting first.
   * @returns {object[]} Combatant updates.
   */
  static #sideValues(combat, first) {
    return combat.combatants.filter((combatant) => !isEvent(combatant)).map((combatant) => ({ _id: combatant.id, initiative: combatantSide(combatant) === first ? 2 : 1 }));
  }
}
