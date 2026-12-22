import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { fightingCombatants, registerDefeatWatcher } from '../../utils/combat.mjs';
import { toggleDefeated } from '../../utils/core-actions.mjs';
import { registerHealthWatcher } from '../../utils/health.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';

/** Mark combatants defeated at zero health, and hide defeated NPC tokens. */
export class Defeat {
  /** Watch health and defeat changes while the Encounter suite is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER)) return;
    if (game.settings.get(MODULE.ID, MODULE.SETTINGS.AUTO_DEFEAT)) {
      registerHealthWatcher();
      Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, Defeat.#onHealthChange);
    }
    registerDefeatWatcher();
    Hooks.on(MODULE.HOOKS.DEFEAT_CHANGE, Defeat.#onDefeatChange);
  }

  /**
   * Mark the actor's combatants defeated at the threshold, and clear it above.
   * @param {Actor} actor The updated actor.
   * @param {{before: {value: number}, after: {value: number}}} change The health change.
   */
  static #onHealthChange(actor, { before, after }) {
    const adapter = getAdapter();
    if (!ATLAS.isPrimaryGM || adapter.provides.autoDefeat) return;
    const threshold = game.settings.get(MODULE.ID, MODULE.SETTINGS.AUTO_DEFEAT_THRESHOLD);
    const defeated = after.value <= threshold;
    if (!defeated && before.value > threshold) return;
    const npcOnly = game.settings.get(MODULE.ID, MODULE.SETTINGS.AUTO_DEFEAT_NPC_ONLY);
    for (const combatant of fightingCombatants(actor)) {
      if (!combatant.token || adapter.isDefeated(combatant) === defeated || (npcOnly && combatant.hasPlayerOwner)) continue;
      toggleDefeated(combatant);
    }
  }

  /**
   * Hide the token on the primary GM while the setting is on, and reveal a token this feature hid.
   * @param {Combatant} combatant The combatant.
   * @param {boolean} defeated Its new state.
   * @returns {Promise<TokenDocument>|undefined} The token update, when any.
   */
  static #onDefeatChange(combatant, defeated) {
    const token = combatant.token;
    if (!ATLAS.isPrimaryGM || !token || combatant.hasPlayerOwner) return;
    if (defeated && !token.hidden && game.settings.get(MODULE.ID, MODULE.SETTINGS.DEFEATED_NPCS) === 'everywhere')
      return token.update({ hidden: true, [`flags.${MODULE.ID}.${MODULE.FLAGS.HIDDEN_ON_DEATH}`]: true });
    if (!defeated && token.getFlag(MODULE.ID, MODULE.FLAGS.HIDDEN_ON_DEATH)) return token.update({ hidden: false, [`flags.${MODULE.ID}.${MODULE.FLAGS.HIDDEN_ON_DEATH}`]: _del });
  }
}
