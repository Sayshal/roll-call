import { MODULE } from '../constants.mjs';
import { combatantDisposition, isEvent } from './combat.mjs';
import { initiativeRolling } from './dice.mjs';
import { cachedSetting, suiteEnabled } from './settings.mjs';

/**
 * Whether this user is kept from seeing death save results, because the world rolls them blind.
 * @returns {boolean} Whether results are hidden.
 */
export function deathSavesHidden() {
  return !game.user.isGM && suiteEnabled(MODULE.SUITES.PRIVACY) && game.settings.get(MODULE.ID, MODULE.SETTINGS.DEATH_SAVE_MODE) === 'blind';
}

/** @type {Object<number, string>} Token disposition to its constant name, e.g. `-1` to `HOSTILE`. */
const DISPOSITION_NAMES = foundry.utils.invertObject(CONST.TOKEN_DISPOSITIONS);

/** @type {Set<Combatant>} Combatants whose introduction card has not flipped on this device yet. */
const heldNames = new Set();

/**
 * Keep a combatant's name masked for this player, even once it is known, until its introduction card flips here.
 * @param {Combatant} combatant The combatant.
 */
export function holdName(combatant) {
  heldNames.add(combatant);
}

/**
 * Let a held name show and have everything that draws it catch up.
 * @param {Combatant} combatant The combatant.
 */
export function releaseName(combatant) {
  if (heldNames.delete(combatant)) Hooks.callAll(MODULE.HOOKS.NAME_SHOWN, combatant);
}

/**
 * Whether a user may see an element of a combatant.
 * @param {User} viewer The viewing user.
 * @param {Combatant} combatant The combatant.
 * @param {string} element `name`, `health`, `estimate`, `initiative` or `effects`.
 * @returns {boolean} Visibility.
 */
export function canSee(viewer, combatant, element) {
  if (element === 'initiative' && (initiativeRolling(combatant) || (isEvent(combatant) && !viewer.isGM))) return false;
  if (!cachedSetting(MODULE.SETTINGS.PRIVACY_ENABLED)) return true;
  if (viewer.isGM || combatant.testUserPermission(viewer, 'OWNER')) return true;
  if (element === 'name' && heldNames.has(combatant)) return false;
  return playersSee(combatant, element);
}

/**
 * Whether non-owners may see an element of a combatant.
 * @param {Combatant} combatant The combatant.
 * @param {string} element One of `name`, `health`, `estimate`, `initiative`, `effects`.
 * @returns {boolean} Visibility.
 */
export function playersSee(combatant, element) {
  if (!cachedSetting(MODULE.SETTINGS.PRIVACY_ENABLED)) return true;
  if (combatant.hidden) return false;
  if (element === 'name') return !nameMasked(combatant);
  const rule = ruleFor(combatant);
  if (element === 'health') return rule.health === 'exact';
  if (element === 'estimate') return rule.health !== 'hidden';
  return rule[element];
}

/**
 * Whether NPCs join combat hidden until a player sees them.
 * @returns {boolean} Whether they do.
 */
export function hidesUntilSeen() {
  return game.settings.get(MODULE.ID, MODULE.SETTINGS.PRIVACY_ENABLED) && game.settings.get(MODULE.ID, MODULE.SETTINGS.HIDE_UNTIL_SEEN);
}

/**
 * The privacy rule for a combatant's disposition.
 * @param {Combatant} combatant The combatant.
 * @returns {object} The rule.
 */
function ruleFor(combatant) {
  return cachedSetting(MODULE.SETTINGS.PRIVACY_RULES)[DISPOSITION_NAMES[combatantDisposition(combatant)].toLowerCase()];
}

/**
 * Whether non-owners see a masked name for a combatant once it is not hidden.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether its name is masked.
 */
export function nameMasked(combatant) {
  return cachedSetting(MODULE.SETTINGS.PRIVACY_ENABLED) && !combatant.getFlag(MODULE.ID, MODULE.FLAGS.NAMED) && !ruleFor(combatant).name;
}

/**
 * Every real name a combatant goes by: its own, its token's and its actor's.
 * @param {Combatant} combatant The combatant.
 * @returns {string[]} Names.
 */
export function realNames(combatant) {
  return [combatant.name, combatant.token?.name, combatant.actor?.name].filter(Boolean);
}

/**
 * Combatant name as a user may see it, replaced by the GM's masked name when Privacy hides it.
 * @param {User} viewer The viewing user.
 * @param {Combatant} combatant The combatant.
 * @param {object} [options] Options.
 * @param {boolean} [options.numbered] Add the mask number while another visible combatant with a hidden name shares the masked name.
 * @returns {string} Display name.
 */
export function displayName(viewer, combatant, { numbered = true } = {}) {
  if (canSee(viewer, combatant, 'name')) return combatant.name;
  return maskedLabel(combatant, { numbered });
}

/**
 * The masked name players see for a combatant whose name Privacy hides.
 * @param {Combatant} combatant The combatant.
 * @param {object} [options] Options.
 * @param {boolean} [options.numbered] Add the mask number while another visible combatant with a hidden name shares the masked name.
 * @returns {string} Masked name.
 */
export function maskedLabel(combatant, { numbered = true } = {}) {
  const masked = maskedName(combatant);
  const number = combatant.getFlag(MODULE.ID, MODULE.FLAGS.MASK_NUMBER);
  if (!numbered || !number) return masked;
  const twin = combatant.combat?.combatants.some(
    (other) => other !== combatant && !other.hidden && other.getFlag(MODULE.ID, MODULE.FLAGS.MASK_NUMBER) && nameMasked(other) && maskedName(other) === masked
  );
  return twin ? `${masked} ${number}` : masked;
}

/** @type {Map<string, number>} Mask numbers handed out this tick. */
const reservedNumbers = new Map();

/**
 * Next unused mask number for a combatant's masked name.
 * @param {Combatant} combatant The combatant being shown.
 * @returns {number} Mask number.
 */
export function nextMaskNumber(combatant) {
  const masked = maskedName(combatant);
  const key = `${combatant.combat?.id}|${masked}`;
  const taken = (combatant.combat?.combatants ?? []).filter((other) => maskedName(other) === masked).map((other) => other.getFlag(MODULE.ID, MODULE.FLAGS.MASK_NUMBER) ?? 0);
  const number = Math.max(0, reservedNumbers.get(key) ?? 0, ...taken) + 1;
  if (!reservedNumbers.size) setTimeout(() => reservedNumbers.clear());
  reservedNumbers.set(key, number);
  return number;
}

/**
 * The GM's masked name filled in for a combatant.
 * @param {Combatant} combatant The combatant.
 * @returns {string} Masked name.
 */
export function maskedName(combatant) {
  const mask = game.settings.get(MODULE.ID, MODULE.SETTINGS.NAME_MASK).trim() || _loc('ROLLCALL.Privacy.Unknown');
  return mask.replace(/\{(actor|token)\.name\}/g, (_match, source) => combatant[source]?.name ?? '');
}
