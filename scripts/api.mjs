import { getAdapter, registerAdapter } from './adapters/registry.mjs';
import { MODULE } from './constants.mjs';
import { Cover } from './features/cover/cover.mjs';
import { Requests } from './features/roll-bar/requests.mjs';
import { initiativeMode } from './utils/combat.mjs';
import { logEntries } from './utils/damage-log.mjs';

/** @type {object} Public Roll Call API. */
export const RollCallAPI = {
  registerAdapter,
  logEntries,
  /** @returns {boolean} Whether `requestRoll` and `contestedRoll` can post cards in this world. */
  get requestsEnabled() {
    return Requests.enabled;
  },
  /**
   * Post a group roll request card and wait for its results.
   * @param {Array<TokenDocument|string|object>} tokens Tokens, token uuids or ids.
   * @param {object} [options] Request options, as `Requests.requestRoll`.
   * @returns {Promise<object|null>} Results, or null when nothing was posted.
   */
  requestRoll: Requests.requestRoll,
  /**
   * Post a contest between two sides and wait for the winner. Each side's best total stands for it.
   * @param {TokenDocument|string|Array} a First side: one token or several.
   * @param {TokenDocument|string|Array} b Second side: one token or several.
   * @param {object} [options] Contest options: typeA, typeB, flavor, rollMode.
   * @returns {Promise<object|null>} Winner and results once both sides have rolled.
   */
  contestedRoll: Requests.contestedRoll,
  /** @type {object} Cover: `enabled`, `getCover()` and `getCoverForTargets()`. */
  cover: {
    /** @returns {boolean} Whether cover can be asked for right now. */
    get enabled() {
      return Cover.enabled;
    },
    getCover: Cover.getCover,
    getCoverForTargets: Cover.getCoverForTargets
  },
  /** @returns {object} The active system adapter. */
  get adapter() {
    return getAdapter();
  },
  /** @returns {string} The initiative mode: `standard`, `side`, `zipper` or `popcorn`. `standard` while the Initiative suite is off. */
  get initiativeMode() {
    return initiativeMode();
  }
};

/** Expose the API on the module and as `globalThis.ROLLCALL`. */
export function createGlobalNamespace() {
  globalThis.ROLLCALL = { api: RollCallAPI };
  game.modules.get(MODULE.ID).api = RollCallAPI;
}
