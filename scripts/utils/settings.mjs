import { MODULE } from '../constants.mjs';

const { createFormGroup } = foundry.applications.fields;

/**
 * Run a callback when one of the given settings changes.
 * @param {string[]} keys Roll Call setting keys, or full `namespace.key` ids for other packages' settings.
 * @param {Function} callback Receives the changed setting's full id.
 */
export function onSettingChange(keys, callback) {
  const ids = new Set(keys.map((key) => (key.includes('.') ? key : `${MODULE.ID}.${key}`)));
  const run = (id) => ids.has(id) && callback(id);
  Hooks.on('clientSettingChanged', run);
  for (const hook of ['createSetting', 'updateSetting']) Hooks.on(hook, (setting) => run(setting.key));
}

/** @type {Map<string, *>} Roll Call setting values read on hot paths, each dropped when its setting changes. */
const settingCache = new Map();

/**
 * Drop a Roll Call setting from the cache.
 * @param {string} id Full setting id.
 * @returns {boolean} Whether it was cached.
 */
const forget = (id) => id.startsWith(`${MODULE.ID}.`) && settingCache.delete(id.slice(MODULE.ID.length + 1));
Hooks.on('clientSettingChanged', forget);
for (const hook of ['createSetting', 'updateSetting']) Hooks.on(hook, (setting) => forget(setting.key));

/**
 * Cached Roll Call setting value, for code that runs on every token refresh. Callers must not mutate the result.
 * @param {string} key Roll Call setting key.
 * @returns {*} Setting value.
 */
export function cachedSetting(key) {
  if (!settingCache.has(key)) settingCache.set(key, game.settings.get(MODULE.ID, key));
  return settingCache.get(key);
}

/**
 * Whether a feature suite and its tab's master toggle are on.
 * @param {{toggle: string, master: (object|undefined)}} suite Suite from `MODULE.SUITES`.
 * @returns {boolean} Whether the suite is on.
 */
export function suiteEnabled(suite) {
  return cachedSetting(suite.toggle) && (!suite.master || cachedSetting(suite.master.toggle));
}

/**
 * Add a GM-only field to the token and prototype token config windows, stored as a Roll Call flag.
 * @param {string} selector Element the field goes at the end of.
 * @param {string} flag Flag path under Roll Call's scope.
 * @param {string} label Label key.
 * @param {function({name: string, value: *}): HTMLElement} createInput Builds the input.
 */
export function addTokenField(selector, flag, label, createInput) {
  const name = `flags.${MODULE.ID}.${flag}`;
  const add = (app, html) => {
    const section = html.querySelector(selector);
    if (!game.user.isGM || !section || section.querySelector(`[name="${name}"]`)) return;
    const input = createInput({ name, value: foundry.utils.getProperty(app.token, name) });
    section.append(createFormGroup({ label, input, localize: true }));
  };
  for (const hook of ['renderTokenConfig', 'renderPrototypeTokenConfig']) Hooks.on(hook, add);
}
