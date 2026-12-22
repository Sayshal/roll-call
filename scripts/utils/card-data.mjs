import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { initiativeMode, isHiddenDefeated } from './combat.mjs';
import { initiativeRolling, settledOrder } from './dice.mjs';
import { healthPercent } from './health.mjs';
import { canSee } from './privacy.mjs';
import { suiteEnabled } from './settings.mjs';

/**
 * Move each core group's members up beside its first member, for combatants with no turn order yet.
 * @param {Combatant[]} combatants Combatants in join order.
 * @returns {Combatant[]} The same combatants with groups together.
 */
function gatherGroups(combatants) {
  return [...Map.groupBy(combatants, (combatant) => combatant.group?.id ?? combatant.id).values()].flat();
}

/**
 * Display order of a combat that has not started.
 * A combatant whose initiative this user may not see counts as waiting, so rolling it never moves its card for them.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Combatants in display order.
 */
function setupOrder(combat) {
  const initiative = suiteEnabled(MODULE.SUITES.INITIATIVE);
  const order = initiative ? game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_SETUP_ORDER) : 'initiative';
  if (order === 'joined') return gatherGroups(combat.combatants.contents);
  if (order === 'initiative' || ['side', 'zipper'].includes(initiativeMode())) return combat.turns.every((combatant) => combatant.initiative == null) ? gatherGroups(combat.turns) : combat.turns;
  const waiting = (combatant) => combatant.initiative == null || !canSee(game.user, combatant, 'initiative');
  return [...gatherGroups(combat.combatants.contents.filter(waiting)), ...combat.turns.filter((combatant) => !waiting(combatant))];
}

/**
 * Display order shared by the dock and the combat tab. It holds still while initiative dice roll.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Combatants in display order.
 */
export function displayOrder(combat) {
  return settledOrder(combat, currentOrder(combat));
}

/**
 * A combat's current display order.
 * @param {Combat} combat The combat.
 * @returns {Combatant[]} Combatants in order.
 */
function currentOrder(combat) {
  if (!combat.started || combat.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING)) return setupOrder(combat);
  if (initiativeMode() === 'standard') return combat.turns;
  return [...combat.turns.filter((combatant) => combatant.initiative != null), ...gatherGroups(combat.combatants.filter((combatant) => combatant.initiative == null))];
}

/**
 * Group consecutive visible combatants into stacks: a system group, or a leader followed by its summons.
 * @param {Combatant[]} order Combatants in display order.
 * @param {object} [options] Options.
 * @param {boolean} [options.showDefeated] Keep defeated combatants the hide-defeated setting would leave out.
 * @param {boolean} [options.stacking] Whether stacks form at all.
 * @returns {Map<string, Combatant[]>} Stack members by the first member's id.
 */
export function buildStacks(order, { showDefeated = false, stacking = true } = {}) {
  const adapter = getAdapter();
  const stacks = new Map();
  let stack = null;
  for (const combatant of order.filter((member) => member.visible && (showDefeated || !isHiddenDefeated(member)))) {
    if (stack && stacking && joinsStack(stack, combatant, adapter)) stack.members.push(combatant);
    else {
      stack = { members: [combatant], key: settledKey(combatant, adapter), summons: null };
      stacks.set(combatant.id, stack.members);
    }
  }
  return stacks;
}

/**
 * A combatant's group key.
 * @param {Combatant} combatant The combatant.
 * @param {object} adapter The system adapter.
 * @returns {string|null} Group key.
 */
function settledKey(combatant, adapter) {
  return combatant.group || !initiativeRolling(combatant) ? adapter.groupKey(combatant) : null;
}

/**
 * Whether a combatant joins the stack before it.
 * @param {{members: Combatant[], key: string|null, summons: Set<string>|null}} stack The stack so far.
 * @param {Combatant} combatant The next combatant.
 * @param {object} adapter The system adapter.
 * @returns {boolean} Whether it joins.
 */
function joinsStack(stack, combatant, adapter) {
  const key = settledKey(combatant, adapter);
  if (key && key === stack.key) return true;
  const [leader] = stack.members;
  stack.summons ??= new Set(adapter.summons(leader.actor).map((actor) => actor.uuid));
  return stack.summons.has(combatant.actor?.uuid) && stack.members.every((member) => member === leader || stack.summons.has(member.actor?.uuid));
}

/**
 * Card art for a combatant.
 * @param {Combatant} combatant The combatant.
 * @returns {string} Image path.
 */
export function combatantArt(combatant) {
  const { img } = combatant.actor ?? {};
  const art = !game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_TOKEN_ART) && img;
  return combatant._source.img || art || combatant.img || img || CONST.DEFAULT_TOKEN;
}

/**
 * The group key every member of a stack shares. A leader stacked with its summons has none.
 * @param {Combatant[]} members The stack's combatants.
 * @returns {string|null} Group key, or null for a single combatant or a mixed stack.
 */
export function stackGroupKey(members) {
  const adapter = getAdapter();
  const key = members.length > 1 ? adapter.groupKey(members[0]) : null;
  return key && members.every((member) => adapter.groupKey(member) === key) ? key : null;
}

/**
 * Side mode's Done button for the combatants of one card or row, pressed when all of them are done.
 * @param {Combatant[]} combatants The combatants.
 * @returns {{action: string, icon: string, label: string, cta: boolean}} Button data.
 */
export function doneButton(combatants) {
  const done = combatants.every((combatant) => combatant.getFlag(MODULE.ID, MODULE.FLAGS.DONE));
  return { action: 'toggleDone', icon: 'fa-check', label: done ? 'ROLLCALL.Dock.Undone' : 'ROLLCALL.Dock.Done', cta: done };
}

/**
 * Health bar data.
 * @param {number|null} fraction Health fraction.
 * @param {object} [options] Options.
 * @param {number|null} [options.temp] Temporary health fraction.
 * @param {string|null} [options.color] Colour in place of the tier's.
 * @returns {{percent: number, tier: string, color: string|null, temp: number|null}|null} Bar data, or null without a fraction.
 */
export function healthBar(fraction, { temp = null, color = null } = {}) {
  if (fraction == null) return null;
  const percent = healthPercent(fraction);
  return { percent, tier: healthTier(percent), color, temp: temp ? Math.round(temp * 100) : null };
}

/**
 * Colour tier for a health percent.
 * @param {number} percent Health percent, or a bucket's threshold.
 * @returns {string} `ok`, `warn` or `crit`.
 */
export function healthTier(percent) {
  if (percent > 50) return 'ok';
  return percent > 25 ? 'warn' : 'crit';
}

/**
 * Colour tier for a health word, which sets hurt apart from unharmed.
 * @param {number} threshold The word's threshold percentage.
 * @returns {string} `ok`, `hurt`, `warn` or `crit`.
 */
export function wordTier(threshold) {
  const tier = healthTier(threshold);
  return tier === 'ok' && threshold < 100 ? 'hurt' : tier;
}
