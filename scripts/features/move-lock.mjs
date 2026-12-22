import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { sameGroup } from '../utils/combat.mjs';
import { suiteEnabled } from '../utils/settings.mjs';
import { sideActive } from '../utils/sides.mjs';

/** Stops players moving their combat tokens outside their own turn. */
export class MoveLock {
  /** @type {Notification|null} The last off-turn warning, replaced by the next so repeated attempts show one. */
  static #warning = null;

  /** Hook token movement. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER)) return;
    Hooks.on('preMoveToken', MoveLock.#onPreMove);
  }

  /**
   * Block a player's move outside its combatant's turn.
   * @param {TokenDocument} token The moving token.
   * @returns {boolean|void} False to block the move.
   */
  static #onPreMove(token) {
    if (game.user.isGM || !game.settings.get(MODULE.ID, MODULE.SETTINGS.MOVE_LOCK)) return;
    const combat = game.combat;
    if (!combat?.started || (combat.scene && combat.scene !== token.parent)) return;
    const combatants = combat.getCombatantsByToken(token);
    if (combatants.some((combatant) => sideActive(combatant))) return;
    const active = combat.combatant;
    if (!combatants.length || !active || active.isOwner || getAdapter().isVehicle(token.actor)) return;
    const previousId = combat.previous?.combatantId;
    if (combatants.some((combatant) => combatant === active || combatant.id === previousId || sameGroup(active, combatant))) return;
    if (MoveLock.#warning) ui.notifications.remove(MoveLock.#warning);
    MoveLock.#warning = ui.notifications.warn('ROLLCALL.MoveLock.NotYourTurn', { localize: true });
    return false;
  }
}
