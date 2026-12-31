import { MODULE } from '../constants.mjs';
import { isEvent, viewedCombat } from '../utils/combat.mjs';
import { canSee, displayName, hidesUntilSeen, maskedName, nameMasked, nextMaskNumber } from '../utils/privacy.mjs';
import { onSettingChange, suiteEnabled } from '../utils/settings.mjs';

/** Hides combatant details from players in the core tracker and on the canvas. */
export class Privacy {
  /** @type {Set<string>} Combatant ids this client reported as seen in the last few seconds. */
  static #reported = new Set();

  /** @type {number} Milliseconds before a sighting is reported again. */
  static #REPORT_AGAIN = 5000;

  /**
   * Hook into the core tracker and combatant lifecycle when the feature is enabled.
   * @param {object} atlas ATLAS registration handle, used to relay sightings to the primary GM.
   */
  static register(atlas) {
    if (!suiteEnabled(MODULE.SUITES.PRIVACY)) return;
    Hooks.on('preCreateCombatant', Privacy.#hideOnCreate);
    Hooks.on('preCreateCombatant', Privacy.#numberOnCreate);
    Hooks.on('preUpdateCombatant', Privacy.#clearAutoHidden);
    Hooks.on('preUpdateCombatant', Privacy.#numberOnReveal);
    Hooks.on(MODULE.RELAY.REVEAL, Privacy.#onReveal);
    onSettingChange([MODULE.SETTINGS.NAME_MASK, MODULE.SETTINGS.PRIVACY_RULES], () => ui.combat.render());
    onSettingChange([MODULE.SETTINGS.NAME_MASK], Privacy.#renumber);
    Hooks.on('updateToken', (token, changes) => 'disposition' in changes && Privacy.#numberToken(token));
    const report = () => Privacy.#reportSeen(atlas);
    for (const hook of ['sightRefresh', 'createCombatant']) Hooks.on(hook, report);
    Hooks.on('refreshToken', foundry.utils.debounce(report, 100));
    Hooks.on('updateCombatant', (combatant, changes) => 'hidden' in changes && combatant.token?.object?.renderFlags.set({ refreshTurnMarker: true }));
  }

  /**
   * Mask the core tracker's row data and group names.
   */
  static patchCore() {
    if (!suiteEnabled(MODULE.SUITES.PRIVACY)) return;
    const token = CONFIG.Token.objectClass.prototype;
    const refreshMarker = token._refreshTurnMarker;
    token._refreshTurnMarker = function (...args) {
      refreshMarker.apply(this, args);
      if (this.turnMarker) this.turnMarker.visible = !(this.combatant?.hidden && Privacy.#active());
    };
    const Tracker = CONFIG.ui.combat;
    const prepare = Tracker.prototype._prepareTurnContext;
    Tracker.prototype._prepareTurnContext = async function (combat, combatant, index) {
      return Privacy.#maskTurn(await prepare.call(this, combat, combatant, index), combatant);
    };
    const groupName = Tracker.getGroupName;
    if (!groupName) return;
    Tracker.getGroupName = function (combatants) {
      const masked = Privacy.#active() && combatants.find((combatant) => !canSee(game.user, combatant, 'name'));
      return masked ? displayName(game.user, masked, { numbered: false }) : groupName.call(this, combatants);
    };
  }

  /**
   * Whether masking applies on this client.
   * @returns {boolean} Whether to mask.
   */
  static #active() {
    return !game.user.isGM && game.settings.get(MODULE.ID, MODULE.SETTINGS.PRIVACY_ENABLED);
  }

  /**
   * Apply the privacy rules to one tracker row's render data.
   * @param {object} turn Row data from core.
   * @param {Combatant} combatant The row's combatant.
   * @returns {object} Masked row data.
   */
  static #maskTurn(turn, combatant) {
    if (!Privacy.#active()) return turn;
    turn.name = displayName(game.user, combatant);
    if (!canSee(game.user, combatant, 'health')) turn.resource = null;
    if (!canSee(game.user, combatant, 'initiative')) turn.initiative = null;
    if (!canSee(game.user, combatant, 'effects')) turn.effects = { icons: [], tooltip: '' };
    return turn;
  }

  /**
   * Hide a new combatant no player owns until a player sees its token.
   * @param {Combatant} combatant The combatant being created.
   */
  static #hideOnCreate(combatant) {
    if (!hidesUntilSeen() || combatant.hasPlayerOwner || combatant.hidden || isEvent(combatant)) return;
    combatant.updateSource({ hidden: true, flags: { [MODULE.ID]: { [MODULE.FLAGS.AUTO_HIDDEN]: true } } });
  }

  /**
   * Whether a combatant still needs a mask number: every NPC, and a player's combatant whose name is masked.
   * @param {Combatant} combatant The combatant.
   * @returns {boolean} Whether to number it.
   */
  static #needsNumber(combatant) {
    return !isEvent(combatant) && !combatant.getFlag(MODULE.ID, MODULE.FLAGS.MASK_NUMBER) && (!combatant.hasPlayerOwner || nameMasked(combatant));
  }

  /**
   * Give a visible combatant its mask number as it joins.
   * @param {Combatant} combatant The combatant being created.
   */
  static #numberOnCreate(combatant) {
    if (combatant.hidden || !Privacy.#needsNumber(combatant)) return;
    combatant.updateSource({ [`flags.${MODULE.ID}.${MODULE.FLAGS.MASK_NUMBER}`]: nextMaskNumber(combatant) });
  }

  /**
   * Give a hidden combatant its mask number when it is revealed, after every number already shown.
   * @param {Combatant} combatant The combatant being updated.
   * @param {object} changes Pending changes.
   */
  static #numberOnReveal(combatant, changes) {
    if (changes.hidden !== false || !Privacy.#needsNumber(combatant)) return;
    foundry.utils.setProperty(changes, `flags.${MODULE.ID}.${MODULE.FLAGS.MASK_NUMBER}`, nextMaskNumber(combatant));
  }

  /**
   * On the primary GM, number a token's visible combatants when its new disposition masks their name.
   * @param {TokenDocument} token The token.
   */
  static #numberToken(token) {
    if (!ATLAS.isPrimaryGM) return;
    for (const combat of game.combats) {
      for (const combatant of combat.combatants) {
        if (combatant.token !== token || combatant.hidden || !Privacy.#needsNumber(combatant)) continue;
        combatant.setFlag(MODULE.ID, MODULE.FLAGS.MASK_NUMBER, nextMaskNumber(combatant));
      }
    }
  }

  /** On the primary GM, give combatants new mask numbers where a changed masked name leaves two sharing one. */
  static #renumber() {
    if (!ATLAS.isPrimaryGM) return;
    for (const combat of game.combats) {
      const labels = new Set();
      const updates = [];
      for (const combatant of combat.combatants) {
        const number = combatant.getFlag(MODULE.ID, MODULE.FLAGS.MASK_NUMBER);
        if (!number) continue;
        const label = `${maskedName(combatant)} ${number}`;
        if (labels.has(label)) updates.push({ _id: combatant.id, [`flags.${MODULE.ID}.${MODULE.FLAGS.MASK_NUMBER}`]: nextMaskNumber(combatant) });
        labels.add(label);
      }
      if (updates.length) combat.updateEmbeddedDocuments('Combatant', updates);
    }
  }

  /**
   * Any change to a combatant's hidden state ends automatic reveal, so a GM's own hide is never undone.
   * @param {Combatant} combatant The combatant being updated.
   * @param {object} changes Pending changes.
   */
  static #clearAutoHidden(combatant, changes) {
    if ('hidden' in changes && combatant.getFlag(MODULE.ID, MODULE.FLAGS.AUTO_HIDDEN)) foundry.utils.setProperty(changes, `flags.${MODULE.ID}.${MODULE.FLAGS.AUTO_HIDDEN}`, false);
  }

  /**
   * Tell the primary GM which auto-hidden combatants this player can now see, and again later while they stay hidden.
   * @param {object} atlas ATLAS registration handle.
   */
  static #reportSeen(atlas) {
    if (game.user.isGM) return;
    const combat = viewedCombat();
    if (!combat?.combatants.size || !hidesUntilSeen()) return;
    const seen = combat.combatants.filter(
      (combatant) => combatant.hidden && combatant.getFlag(MODULE.ID, MODULE.FLAGS.AUTO_HIDDEN) && !Privacy.#reported.has(combatant.id) && combatant.token?.object?.isVisible
    );
    if (!seen.length) return;
    const ids = seen.map((combatant) => combatant.id);
    for (const id of ids) Privacy.#reported.add(id);
    if (game.users.activeGM) atlas.broadcast(MODULE.RELAY.REVEAL, combat.id, ids);
    setTimeout(() => {
      for (const id of ids) Privacy.#reported.delete(id);
      Privacy.#reportSeen(atlas);
    }, Privacy.#REPORT_AGAIN);
  }

  /**
   * Reveal combatants a player reported as seen.
   * @param {string} combatId Combat id.
   * @param {string[]} combatantIds Combatants the player saw.
   */
  static #onReveal(combatId, combatantIds) {
    if (!ATLAS.isPrimaryGM) return;
    const combat = game.combats.get(combatId);
    const updates = combatantIds
      .map((id) => combat?.combatants.get(id))
      .filter((combatant) => combatant?.getFlag(MODULE.ID, MODULE.FLAGS.AUTO_HIDDEN))
      .map((combatant) => ({ _id: combatant.id, hidden: false }));
    if (updates.length) combat.updateEmbeddedDocuments('Combatant', updates);
  }
}
