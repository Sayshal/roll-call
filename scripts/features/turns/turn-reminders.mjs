import { MODULE } from '../../constants.mjs';
import { announce } from '../../utils/announce.mjs';
import { combatantArt } from '../../utils/card-data.mjs';
import { controlsCombatant, initiativeMode, sameGroup } from '../../utils/combat.mjs';
import { panToCombatant, playCombatSound } from '../../utils/core-actions.mjs';
import { initiativeLanded, turnHeld } from '../../utils/dice.mjs';
import { displayName } from '../../utils/privacy.mjs';
import { upNext } from '../../utils/round-events.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { sideActive, sideContinues } from '../../utils/sides.mjs';

/** Turn banner, glow, pan and token select. */
export class TurnReminders {
  /** Hook token selection and the reminders when the feature is enabled. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.REMINDERS)) return;
    Hooks.on('combatTurnChange', TurnReminders.#whenShown(TurnReminders.#selectActive));
    Hooks.on('combatTurnChange', TurnReminders.#whenShown(TurnReminders.#onTurnChange));
  }

  /**
   * Hold a reminder back until this device shows the turn, and drop it when the turn has passed by then.
   * @param {Function} remind Handles the turn change.
   * @returns {Function} Handler.
   */
  static #whenShown(remind) {
    return async (combat, prior) => {
      const { combatant } = combat;
      if (turnHeld(combat)) await initiativeLanded(combat);
      if (combat.combatant === combatant) remind(combat, prior);
    };
  }

  /**
   * Whether this user is reminded for a combatant: the online player whose character it is, else every owner.
   * @param {Combatant|null} combatant The combatant.
   * @returns {boolean} Whether the reminder is for this user.
   */
  static #isMine(combatant) {
    if (!combatant) return false;
    if (game.user.isGM) return !combatant.hasPlayerOwner;
    if (!combatant.isOwner) return false;
    const player = combatant.players.find((user) => user.active && user.character?.id === combatant.actorId);
    return !player || player === game.user;
  }

  /**
   * Select the active combatant's token on the client of the user it belongs to, when that client's setting is on.
   * @param {Combat} combat The combat whose turn changed.
   */
  static #selectActive(combat) {
    if (!combat.active || !combat.started || !game.settings.get(MODULE.ID, MODULE.SETTINGS.SELECT_ACTIVE_TOKEN)) return;
    const token = combat.combatant?.token?.object;
    if (token && TurnReminders.#isMine(combat.combatant)) token.control({ releaseOthers: true });
  }

  /**
   * Announce "your turn" to the current owner and "on deck" to the next owner, once per group.
   * @param {Combat} combat The combat whose turn changed.
   * @param {{round: number, combatantId: string}} prior The round and combatant id before the change.
   */
  static #onTurnChange(combat, prior) {
    if (!combat.active || !combat.started) return;
    const { combatant } = combat;
    const nextCombatant = upNext(combat);
    if (initiativeMode() === 'side') {
      TurnReminders.#onSideTurn(combat, prior);
      return;
    }
    if (prior.round === combat.round && sameGroup(combat.combatants.get(prior.combatantId), combatant)) return;
    const stale = () => combat.combatant !== combatant;
    if (TurnReminders.#isMine(combatant)) {
      const chips = nextCombatant?.visible && nextCombatant !== combatant ? [_loc('ROLLCALL.Reminder.Next', { name: displayName(game.user, nextCombatant) })] : [];
      TurnReminders.#announceTurn(combatant, chips, stale);
      if (game.settings.get(MODULE.ID, MODULE.SETTINGS.REMINDER_PAN)) panToCombatant(combatant);
      return;
    }
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.REMINDER_ON_DECK) || !TurnReminders.#isMine(nextCombatant)) return;
    const chips = combatant?.visible ? [_loc('ROLLCALL.Reminder.After', { name: displayName(game.user, combatant) })] : [];
    announce({ variant: 'ondeck', title: _loc('ROLLCALL.Reminder.UpNext'), name: nextCombatant.name, chips, img: combatantArt(nextCombatant), glow: false, stale });
  }

  /**
   * Announce "your turn" once to every owner on the side that just became active.
   * Core plays the turn sound for the first combatant's owner, and none as combat starts.
   * @param {Combat} combat The combat whose turn changed.
   * @param {{round: number, combatantId: string}} prior The round and combatant id before the change.
   */
  static #onSideTurn(combat, prior) {
    if (sideContinues(combat, prior)) return;
    const mine = combat.combatants.find((combatant) => sideActive(combatant) && TurnReminders.#isMine(combatant));
    if (!mine) return;
    TurnReminders.#announceTurn(mine, [], () => !sideActive(mine));
    if (prior.round && !controlsCombatant(game.user, combat.combatant)) playCombatSound(combat, 'yourTurn');
  }

  /**
   * Show the Your Turn banner and glow.
   * @param {Combatant} combatant The combatant whose turn it is.
   * @param {string[]} chips Labels after the round.
   * @param {Function} stale Returns true when the turn has already passed.
   */
  static #announceTurn(combatant, chips, stale) {
    const banner = game.settings.get(MODULE.ID, MODULE.SETTINGS.REMINDER_BANNER);
    const round = _loc('ROLLCALL.Reminder.Round', { round: combatant.parent.round });
    announce({ variant: 'turn', title: _loc('ROLLCALL.Reminder.YourTurn'), name: combatant.name, chips: [round, ...chips], img: combatantArt(combatant), banner, glow: banner, stale });
  }
}
