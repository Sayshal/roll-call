import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { isEnding, registerEndWatcher } from './combat.mjs';
import { estimateFor, registerHealthWatcher } from './health.mjs';
import { canSee, displayName } from './privacy.mjs';
import { suiteEnabled } from './settings.mjs';

/** @type {number} Most entries a combat's log keeps; the oldest drop first. */
const LOG_CAP = 500;

/** @type {Map<Combat, object[]>} Entries waiting for the batched write, by combat. */
const pending = new Map();

/** @type {Promise} Settles when the last batch is stored, so the next one reads it. */
let writing = Promise.resolve();

/** @type {Function} Write every waiting batch in one update per combat. */
const flush = foundry.utils.debounce(() => {
  writing = writing
    .then(() => {
      const batches = [...pending].filter(([combat]) => !isEnding(combat));
      for (const combat of pending.keys()) if (!isEnding(combat) || !game.combats.has(combat.id)) pending.delete(combat);
      return Promise.all(batches.map(([combat, entries]) => combat.setFlag(MODULE.ID, MODULE.FLAGS.LOG, [...(combat.getFlag(MODULE.ID, MODULE.FLAGS.LOG) ?? []), ...entries].slice(-LOG_CAP))));
    })
    .catch((error) => ATLAS.log(1, 'Damage log not stored:', error));
}, 150);

/**
 * Record a health change in every started combat the actor fights in. Primary GM only.
 * @param {Actor} actor The changed actor.
 * @param {{delta: number, tempDelta: number, source: string|null, undo: boolean}} change The health change.
 */
function recordHealthChange(actor, { delta, tempDelta, source, undo }) {
  if (!ATLAS.isPrimaryGM || undo) return;
  for (const combat of game.combats) {
    if (!combat.started) continue;
    const target = combat.combatants.find((combatant) => combatant.actor === actor);
    if (!target) continue;
    const from = source ? combat.combatants.find((combatant) => combatant.actor?.uuid === source) : null;
    const base = {
      t: Date.now(),
      round: combat.round,
      turn: combat.turn,
      target: target.id,
      source: from?.id ?? null,
      health: getAdapter().healthFraction(actor)
    };
    const entries = pending.get(combat) ?? [];
    if (tempDelta) entries.push({ ...base, amount: Math.abs(tempDelta), kind: tempDelta > 0 ? 'tempGain' : 'tempLoss' });
    if (delta) entries.push({ ...base, amount: Math.abs(delta), kind: delta < 0 ? 'damage' : 'healing' });
    pending.set(combat, entries);
  }
  flush();
}

/** Record damage and healing during encounters into each combat's log. */
export function registerDamageLog() {
  if (!suiteEnabled(MODULE.SUITES.COMBAT_TAB) || !game.settings.get(MODULE.ID, MODULE.SETTINGS.DAMAGE_LOG)) return;
  registerHealthWatcher();
  registerEndWatcher(flush);
  Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, recordHealthChange);
}

/**
 * A combat's log as a user may read it.
 * @param {Combat} combat The combat.
 * @param {User} [viewer] The viewing user.
 * @returns {object[]} Entries oldest first; `amount` is null when masked.
 */
export function logEntries(combat, viewer = game.user) {
  return (combat?.getFlag(MODULE.ID, MODULE.FLAGS.LOG) ?? []).flatMap((entry) => {
    const target = combat.combatants.get(entry.target);
    if (!target || (!viewer.isGM && target.hidden)) return [];
    const source = combat.combatants.get(entry.source);
    const shown = source && (viewer.isGM || !source.hidden) ? source : null;
    const rolledByPlayer = !!source?.hasPlayerOwner && ['damage', 'healing', 'tempLoss'].includes(entry.kind);
    return [
      {
        ...entry,
        targetName: displayName(viewer, target),
        targetImg: target.img,
        sourceName: shown ? displayName(viewer, shown) : null,
        sourceImg: shown?.img ?? null,
        source: shown?.id ?? null,
        pc: target.hasPlayerOwner,
        amount: canSee(viewer, target, 'health') || rolledByPlayer ? entry.amount : null,
        estimate: canSee(viewer, target, 'estimate') && entry.health != null ? (estimateFor(entry.health)?.label ?? null) : null
      }
    ];
  });
}
