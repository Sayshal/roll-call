import { MODULE } from '../constants.mjs';
import { baseAdapter } from './base.mjs';
import { dnd5eAdapter } from './dnd5e.mjs';
import { pf2eAdapter } from './pf2e.mjs';

/** @type {Map<string, object>} System id -> adapter overrides. */
const adapters = new Map([
  ['dnd5e', dnd5eAdapter],
  ['pf2e', pf2eAdapter],
  ['sf2e', { ...pf2eAdapter, id: 'sf2e', provides: { ...pf2eAdapter.provides, cover: false } }]
]);

/** @type {object} Adapter chosen at setup. */
let activeAdapter = baseAdapter;

/**
 * Register an adapter for a system, inside the `rollCall.registerAdapters` hook.
 * @param {string} systemId System id the adapter serves.
 * @param {object} adapter Adapter members overriding the base adapter.
 */
export function registerAdapter(systemId, adapter) {
  adapters.set(systemId, { id: systemId, ...adapter });
}

/**
 * Collect third-party adapters, pick the one for the current system and let it hook into its system.
 * @param {object} api Public API passed to the registration hook.
 */
export function resolveAdapter(api) {
  Hooks.callAll(MODULE.HOOKS.REGISTER_ADAPTERS, api);
  activeAdapter = adapterFor(game.system.id);
  activeAdapter.setup();
  ATLAS.log(3, `Adapter resolved: ${activeAdapter.id}`);
}

/**
 * The adapter for a system. Before setup, only the built-in ones are known.
 * @param {string} systemId System id.
 * @returns {object} Adapter.
 */
export function adapterFor(systemId) {
  return { ...baseAdapter, ...adapters.get(systemId) };
}

/**
 * The active system adapter.
 * @returns {object} Adapter.
 */
export function getAdapter() {
  return activeAdapter;
}
