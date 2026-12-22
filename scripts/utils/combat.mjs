import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { cachedSetting, suiteEnabled } from './settings.mjs';

/**
 * The combat shown in the core tracker, falling back to the active one.
 * @returns {Combat|null} Viewed combat.
 */
export function viewedCombat() {
  return ui.combat?.viewed ?? game.combat ?? null;
}

/**
 * A combatant's token disposition, falling back to its actor's prototype token.
 * @param {Combatant} combatant The combatant.
 * @returns {number} A `CONST.TOKEN_DISPOSITIONS` value.
 */
export function combatantDisposition(combatant) {
  return combatant.token?.disposition ?? combatant.actor?.prototypeToken.disposition ?? CONST.TOKEN_DISPOSITIONS.NEUTRAL;
}

/**
 * The combatant an element belongs to, read from the nearest `data-combatant-id`.
 * @param {HTMLElement} target Element inside a combatant's card or row.
 * @param {Combat|null} [combat] Combat to look in; the viewed combat by default.
 * @returns {Combatant|undefined} The combatant.
 */
export function combatantFor(target, combat = viewedCombat()) {
  return combat?.combatants.get(target.closest('[data-combatant-id]')?.dataset.combatantId);
}

/**
 * Whether a combatant is out of the fight: marked defeated or out of health.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is down.
 */
export function isDown(combatant) {
  return getAdapter().isDefeated(combatant) || atZeroHealth(combatant);
}

/**
 * Whether a combatant is at 0 health or below, marked defeated or not.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is.
 */
export function atZeroHealth(combatant) {
  return getAdapter().healthValues(combatant.actor)?.value <= 0;
}

/**
 * Whether a combatant is a round event's placeholder.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is.
 */
export function isEvent(combatant) {
  return !!combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT);
}

/**
 * An actor's combatants in started combats.
 * @param {Actor} actor The actor.
 * @returns {Combatant[]} Combatants.
 */
export function fightingCombatants(actor) {
  return game.combats.filter((combat) => combat.started).flatMap((combat) => combat.combatants.filter((combatant) => combatant.actor === actor));
}

/**
 * Whether a turn change went forward: to a later round, or a later turn in the same round.
 * @param {{round: number, turn: number}} prior The previous round and turn.
 * @param {{round: number, turn: number}} current The new round and turn.
 * @returns {boolean} Whether it did.
 */
export function movedForward(prior, current) {
  return current.round > prior.round || (current.round === prior.round && current.turn > prior.turn);
}

/**
 * Whether two combatants share a group, so a turn passing between them continues one group turn.
 * @param {Combatant|undefined} prior The combatant whose turn ended.
 * @param {Combatant|undefined} combatant The combatant whose turn started.
 * @returns {boolean} Whether both are in the same group.
 */
export function sameGroup(prior, combatant) {
  if (!prior || !combatant) return false;
  const adapter = getAdapter();
  const key = adapter.groupKey(prior);
  return !!key && key === adapter.groupKey(combatant);
}

/**
 * Whether a user acts for a combatant: an owner of a player-owned combatant, or a GM for one no player owns.
 * @param {User} user The user.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether the user controls it.
 */
export function controlsCombatant(user, combatant) {
  return combatant.hasPlayerOwner ? !user.isGM && combatant.testUserPermission(user, 'OWNER') : user.isGM;
}

/**
 * Online players who own a document.
 * @param {Actor|Combatant} document The document.
 * @returns {User[]} The players, GMs left out.
 */
export function onlineOwners(document) {
  return game.users.filter((user) => user.active && !user.isGM && document.testUserPermission(user, 'OWNER'));
}

/**
 * Leave a combat between turns, writing every initiative at once without turn events. Round events keep theirs.
 * @param {Combat} combat The combat.
 * @param {object} [options] Options.
 * @param {Object<string, number|null>} [options.values] Initiative by combatant id; the others are cleared.
 * @param {object} [options.changes] More combat changes for the same write.
 * @param {object} [options.options] More update options.
 * @returns {Promise<Combat>} The updated combat.
 */
export function emptyTurn(combat, { values = {}, changes = {}, options = {} } = {}) {
  for (const combatant of combat.combatants) if (!isEvent(combatant)) combatant.updateSource({ initiative: values[combatant.id] ?? null });
  return combat.update({ combatants: combat.combatants.toObject(), turn: null, ...changes }, { turnEvents: false, diff: false, ...options });
}

/**
 * Point this client at the end of the round with the combatant who acted last.
 * @param {Combat} combat The combat.
 * @param {Combatant} [last] Who acted last.
 */
export function endOnLast(combat, last) {
  const turn = combat.turns.length - 1;
  combat.updateSource({ turn });
  if (last) combat.current = { ...combat.current, turn, combatantId: last.id, tokenId: last.tokenId };
}

/** @type {Map<string, Promise>} Combat changes this client is still making, by combat id and kind. */
const running = new Map();

/**
 * Make a combat change unless this client is still making the same one.
 * @param {Combat} combat The combat.
 * @param {string} kind What changes.
 * @param {function(): Promise} change Makes the change.
 * @returns {Promise} The change, or the one already running.
 */
export function runOnce(combat, kind, change) {
  const key = `${combat.id}.${kind}`;
  if (!running.has(key))
    running.set(
      key,
      change().finally(() => running.delete(key))
    );
  return running.get(key);
}

/** Keep a second press from starting a combat or advancing its round twice. */
export function guardAdvances() {
  const proto = CONFIG.Combat.documentClass.prototype;
  for (const kind of ['startCombat', 'nextRound']) {
    const advance = proto[kind];
    proto[kind] = function (...args) {
      return runOnce(this, kind, async () => advance.apply(this, args));
    };
  }
}

/**
 * The world's initiative mode, or `standard` while the Initiative suite is off.
 * @returns {string} `standard`, `side`, `zipper` or `popcorn`.
 */
export function initiativeMode() {
  return suiteEnabled(MODULE.SUITES.INITIATIVE) ? game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_MODE) : 'standard';
}

/**
 * Whether defeated NPCs leave the dock and the combat tab.
 * @returns {boolean} Whether they are left out.
 */
export function hidesDefeated() {
  return suiteEnabled(MODULE.SUITES.ENCOUNTER) && cachedSetting(MODULE.SETTINGS.DEFEATED_NPCS) !== 'keep';
}

/**
 * Whether a defeated combatant is left out of the dock and the combat tab.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is left out.
 */
export function isHiddenDefeated(combatant) {
  return hidesDefeated() && !combatant.hasPlayerOwner && combatant.parent?.combatant !== combatant && getAdapter().isDefeated(combatant);
}

/**
 * Call back with an actor whenever its conditions or effects change.
 * @param {function(Actor): void} callback Receives the actor.
 */
export function onConditionChange(callback) {
  const notify = (document) => document.parent instanceof Actor && callback(document.parent);
  for (const action of ['create', 'update', 'delete']) {
    Hooks.on(`${action}ActiveEffect`, notify);
    Hooks.on(`${action}Item`, (item) => getAdapter().isCondition(item) && notify(item));
  }
}

/** @type {WeakMap<Combatant, boolean>} Last defeated state seen per combatant. */
const defeatStates = new WeakMap();

/** @type {boolean} Whether the defeat watcher hooks are in place. */
let defeatWatching = false;

/**
 * Fire `rollCall.defeatChange(combatant, defeated)` when a combatant becomes defeated or recovers.
 */
export function registerDefeatWatcher() {
  if (defeatWatching) return;
  defeatWatching = true;
  const check = (combatant) => {
    if (!combatant.parent?.started) return;
    const defeated = getAdapter().isDefeated(combatant);
    if (defeatStates.get(combatant) === defeated) return;
    defeatStates.set(combatant, defeated);
    Hooks.callAll(MODULE.HOOKS.DEFEAT_CHANGE, combatant, defeated);
  };
  Hooks.on('updateCombatant', (combatant, changes) => 'defeated' in changes && check(combatant));
  const onEffect = (effect) => {
    const actor = effect.parent;
    if (!(actor instanceof Actor) || !effect.statuses.has(CONFIG.specialStatusEffects.DEFEATED)) return;
    for (const combat of game.combats) for (const combatant of combat.combatants) if (combatant.actor === actor) check(combatant);
  };
  for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) Hooks.on(hook, onEffect);
}

/**
 * The document behind a canvas token. Documents, points and ids come back as they are.
 * @param {Token|TokenDocument|object|string|null} token The token.
 * @returns {TokenDocument|object|string|null} The document, or what was given.
 */
export function asDocument(token) {
  return token instanceof foundry.abstract.Document ? token : (token?.document ?? token);
}

/** @type {number} How long a combat gets to be deleted before the deletion counts as called off, in milliseconds. */
const END_TIMEOUT = 3000;

/** @type {WeakMap<Combat, number>} Timers of the combats this client asked the server to delete. */
const ending = new WeakMap();

/** @type {Set<Function>} Writers holding entries back while a combat is on its way out. */
const endWriters = new Set();

/**
 * Take writes for a combat again once its deletion was called off.
 * @param {Combat} combat The combat.
 */
function onDeletionOff(combat) {
  if (!ending.has(combat) || !game.combats.has(combat.id)) return;
  clearTimeout(ending.get(combat));
  ending.delete(combat);
  for (const write of endWriters) write();
}

/**
 * Note combats this client deletes, so nothing is written to them.
 * @param {Function} write Stores what was held back when that happens.
 */
export function registerEndWatcher(write) {
  if (!endWriters.size) {
    Hooks.on('preDeleteCombat', (combat) => {
      clearTimeout(ending.get(combat));
      ending.set(combat, setTimeout(onDeletionOff, END_TIMEOUT, combat));
    });
    Hooks.on('combatTurnChange', onDeletionOff);
  }
  endWriters.add(write);
}

/**
 * Whether a combat is deleted or about to be. Its flags take no more writes.
 * @param {Combat} combat The combat.
 * @returns {boolean} Whether it is.
 */
export function isEnding(combat) {
  return !game.combats.has(combat.id) || ending.has(combat);
}
