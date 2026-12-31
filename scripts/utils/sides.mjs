import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { combatantDisposition, initiativeMode, isDown, isEvent, onlineOwners } from './combat.mjs';
import { displayName } from './privacy.mjs';

/**
 * Whether a combatant fights on the players' side: owned by a player or friendly.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is an ally.
 */
export function isAlly(combatant) {
  return combatant.hasPlayerOwner || combatantDisposition(combatant) === CONST.TOKEN_DISPOSITIONS.FRIENDLY;
}

/**
 * Whether a combatant fights against the players: hostile and not owned by a player.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is an enemy.
 */
export function isEnemy(combatant) {
  return !combatant.hasPlayerOwner && combatantDisposition(combatant) === CONST.TOKEN_DISPOSITIONS.HOSTILE;
}

/**
 * Living allies and living hostile combatants that are not hidden.
 * @param {Combat} combat The combat.
 * @returns {{allies: number, enemies: number}} Counts.
 */
export function sideCounts(combat) {
  const alive = combat.combatants.filter((combatant) => !combatant.hidden && !getAdapter().isDefeated(combatant));
  return {
    allies: alive.filter(isAlly).length,
    enemies: alive.filter(isEnemy).length
  };
}

/**
 * Whether the party won: an ally still stands and no enemy does. Hidden combatants don't count.
 * @param {Combat} combat The combat.
 * @returns {boolean} Whether they won.
 */
export function partyWon(combat) {
  const standing = combat.combatants.filter((combatant) => !combatant.hidden && !isDown(combatant));
  return standing.some(isAlly) && !standing.some(isEnemy);
}

/**
 * The side a combatant fights on in Side and Zipper initiative.
 * @param {Combatant} combatant The combatant.
 * @returns {string} `allies` or `enemies`.
 */
export function combatantSide(combatant) {
  return isAlly(combatant) ? 'allies' : 'enemies';
}

/**
 * A side's name when the GM has not set one: the system's active party for the allies, a generic word otherwise.
 * @param {string} side `allies` or `enemies`.
 * @returns {string} Name.
 */
export function defaultSideName(side) {
  if (side === 'enemies') return _loc('ROLLCALL.Initiative.SideName.Enemies');
  return game.actors.party?.name || _loc('ROLLCALL.Initiative.SideName.Party');
}

/**
 * What a side is called in play.
 * @param {string} side `allies` or `enemies`.
 * @returns {string} The GM's name for it, or the default.
 */
export function sideName(side) {
  const key = side === 'allies' ? MODULE.SETTINGS.SIDE_NAME_ALLIES : MODULE.SETTINGS.SIDE_NAME_ENEMIES;
  return game.settings.get(MODULE.ID, key).trim() || defaultSideName(side);
}

/**
 * Whether a combatant takes part in the order at all.
 * @param {Combat} combat The combat.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it can be picked.
 */
export function takesTurns(combat, combatant) {
  return !isEvent(combatant) && !(combat.settings.skipDefeated && combatant.isDefeated);
}

/**
 * Combatants that can still act this round: no ordering value yet, not a round event, not skipped as defeated.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Un-acted combatants in creation order.
 */
export function waitingToAct(combat) {
  return combat.combatants.filter((combatant) => combatant.initiative == null && takesTurns(combat, combatant));
}

/**
 * Every combatant that can act, ignoring whether it acted this round.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Combatants in creation order.
 */
export function ableCombatants(combat) {
  return combat.combatants.filter((combatant) => takesTurns(combat, combatant));
}

/**
 * Combatants still to act in the round being filled: everyone when a new round is pending.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Combatants in creation order.
 */
export function roundPool(combat) {
  return combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT_ROUND) ? ableCombatants(combat) : waitingToAct(combat);
}

/**
 * Who can be picked next in Popcorn: those yet to act, or everyone when the round is done.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Candidates.
 */
function popcornCandidates(combat) {
  const pool = waitingToAct(combat);
  return pool.length ? pool : ableCombatants(combat);
}

/**
 * Combatants the open pick can go to.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Choices, empty while no pick is open.
 */
export function pickChoices(combat) {
  const mode = initiativeMode();
  if (mode === 'popcorn' && combat.started) return combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER) ? popcornCandidates(combat) : [];
  const slot = mode !== 'side' && combat.getFlag(MODULE.ID, MODULE.FLAGS.SLOT);
  return slot ? roundPool(combat).filter((combatant) => combatantSide(combatant) === slot) : [];
}

/**
 * Whether an online player makes the open pick.
 * @param {Combat} combat The combat.
 * @returns {boolean} Whether the pick is a player's.
 */
function playersPick(combat) {
  const picker = combat.combatants.get(combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER));
  const online = !!picker && onlineOwners(picker).length > 0;
  return online && pickChoices(combat).some((combatant) => !combatant.hidden);
}

/**
 * Combatants this user may give the next turn to.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Choices.
 */
function claimable(combat) {
  if (game.user.isGM) return playersPick(combat) ? [] : pickChoices(combat);
  const picker = combat.combatants.get(combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER));
  return picker?.isOwner ? pickChoices(combat).filter((combatant) => !combatant.hidden) : [];
}

/**
 * Whether this user may give the next turn to a combatant.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether Take Turn applies.
 */
export function canClaim(combatant) {
  return !!combatant.parent && claimable(combatant.parent).includes(combatant);
}

/**
 * Short label for the dock's control card while a pick is open: You Pick for the picker, else who picks.
 * @param {Combat} combat The combat.
 * @returns {string|null} Label text.
 */
export function pickLabel(combat) {
  const picker = combat && pickChoices(combat).length && combat.getFlag(MODULE.ID, MODULE.FLAGS.PICKER);
  if (!picker) return null;
  if (claimable(combat).length) return _loc('ROLLCALL.Initiative.Pick.You');
  const name = playersPick(combat) ? displayName(game.user, combat.combatants.get(picker)) : _loc('ROLLCALL.Initiative.Pick.TheGM');
  return _loc('ROLLCALL.Initiative.Pick.Picks', { name });
}

/**
 * Whether a combatant is on the side whose turn it is, in Side mode.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether its side is active.
 */
export function sideActive(combatant) {
  const combat = combatant.parent;
  return initiativeMode() === 'side' && !!combat?.started && combatant.initiative != null && combatant.initiative === combat.combatant?.initiative;
}

/**
 * Whether the last turn change stayed on one side, as when the side ending a round also opens the next. Side mode only.
 * @param {Combat} combat The combat.
 * @param {{round: number, combatantId: string}} [prior] The round and combatant id before the change.
 * @returns {boolean} Whether the same side is still acting.
 */
export function sideContinues(combat, prior = combat.previous) {
  const before = combat.combatants.get(prior?.combatantId);
  return prior?.round === combat.round && !!before && sideActive(before);
}

/**
 * Mark combatants done with their side turn, or unmark them all when every one is already done.
 * @param {Combatant[]} combatants The combatants, all in one combat.
 * @returns {Promise<Combatant[]>} The updates.
 */
export function toggleDone(combatants) {
  const done = !combatants.every((combatant) => combatant.getFlag(MODULE.ID, MODULE.FLAGS.DONE));
  return combatants[0].parent.updateEmbeddedDocuments(
    'Combatant',
    combatants.map((combatant) => ({ _id: combatant.id, [`flags.${MODULE.ID}.${MODULE.FLAGS.DONE}`]: done }))
  );
}
