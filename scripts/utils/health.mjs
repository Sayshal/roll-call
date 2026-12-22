import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { cachedSetting, onSettingChange } from './settings.mjs';

/**
 * Health as a whole percent.
 * @param {number} fraction Health fraction.
 * @returns {number} Percent.
 */
export function healthPercent(fraction) {
  if (fraction >= 1) return 100;
  if (fraction <= 0) return 0;
  return Math.clamp(Math.round(fraction * 100), 1, 99);
}

/** @type {object[]|null} Labelled buckets sorted by threshold, rebuilt after the setting changes. */
let buckets = null;
onSettingChange([MODULE.SETTINGS.HEALTH_BUCKETS], () => (buckets = null));

/**
 * Health bucket for an actor.
 * @param {Actor} actor The combatant's actor.
 * @returns {{label: string, threshold: number, floor: number, color: string|null}|null} Bucket, or null.
 */
export function healthEstimate(actor) {
  const fraction = getAdapter().healthFraction(actor);
  return fraction == null ? null : estimateFor(fraction);
}

/**
 * Health bucket for a health fraction, `floor` being the threshold of the bucket below it.
 * @param {number} fraction Health fraction.
 * @returns {{label: string, threshold: number, floor: number, color: string|null}|null} Bucket, or null.
 */
export function estimateFor(fraction) {
  if (!cachedSetting(MODULE.SETTINGS.PRIVACY_ENABLED)) return null;
  buckets ??= game.settings
    .get(MODULE.ID, MODULE.SETTINGS.HEALTH_BUCKETS)
    .buckets.filter((bucket) => bucket.label)
    .map((bucket) => ({
      label: _loc(bucket.label),
      threshold: bucket.threshold,
      color: bucket.color ? foundry.utils.Color.from(bucket.color).css : null
    }))
    .sort((a, b) => a.threshold - b.threshold)
    .map((bucket, index, all) => ({ ...bucket, floor: all[index - 1]?.threshold ?? 0 }));
  const percent = healthPercent(fraction);
  return buckets.find((bucket) => percent <= bucket.threshold) ?? buckets.at(-1) ?? null;
}

/** @type {boolean} Whether the health watcher hooks are in place. */
let healthWatching = false;

/**
 * Fire `rollCall.healthChange(actor, change, options, userId)` on every client when an actor's health changes.
 * Features that read it call this from their `register()`, so the watcher only runs while one of them is on.
 */
export function registerHealthWatcher() {
  if (healthWatching) return;
  healthWatching = true;
  Hooks.on('preUpdateActor', (actor, changes, options) => {
    const adapter = getAdapter();
    const expanded = foundry.utils.expandObject(changes);
    if (!adapter.healthPaths().some((path) => foundry.utils.hasProperty(expanded, path))) return;
    const before = adapter.healthValues(actor);
    const damage = adapter.damageSource(actor, options);
    if (before)
      options.rollCallHealth = {
        before,
        source: damage?.source?.uuid ?? null,
        amount: damage?.amount ?? null,
        massive: !!damage?.massive,
        type: damage?.type ?? null,
        weapon: damage?.weapon ?? null,
        critical: !!damage?.critical,
        undo: !!(options.rollCallUndo || damage?.undo)
      };
  });
  Hooks.on('updateActor', (actor, _changes, options, userId) => {
    const stash = options.rollCallHealth;
    const after = stash && getAdapter().healthValues(actor);
    if (!after || (after.value === stash.before.value && after.temp === stash.before.temp)) return;
    const change = { ...stash, after, delta: after.value - stash.before.value, tempDelta: after.temp - stash.before.temp };
    Hooks.callAll(MODULE.HOOKS.HEALTH_CHANGE, actor, change, options, userId);
  });
}
