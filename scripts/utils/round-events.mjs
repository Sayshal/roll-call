import { MODULE } from '../constants.mjs';
import { initiativeMode, isEvent } from './combat.mjs';
import { cachedSetting, suiteEnabled } from './settings.mjs';

const { DialogV2 } = foundry.applications.api;
const { BooleanField, FilePathField, NumberField, StringField } = foundry.data.fields;

/** @type {object} Values of the fields a new event leaves out. */
const EVENT_DEFAULTS = { schedule: '', next: null, initiative: null, img: null, visible: false, lair: null };

/**
 * A combat's round events.
 * @param {Combat} combat The combat.
 * @returns {object[]} Events.
 */
export function roundEvents(combat) {
  return combat?.getFlag(MODULE.ID, MODULE.FLAGS.EVENTS) ?? [];
}

/**
 * Events this user may see, with the round each next happens on.
 * @param {Combat} combat The combat.
 * @returns {object[]} Upcoming events, as `{event, round}`.
 */
export function upcomingEvents(combat) {
  return roundEvents(combat)
    .filter((event) => game.user.isGM || event.visible)
    .map((event) => ({ event, round: nextOccurrence(combat, event) }))
    .filter(({ round }) => round != null);
}

/**
 * Whether an event shows as its own entry.
 * @param {Combat} combat The combat.
 * @param {object} event The round event.
 * @returns {boolean} Whether it shows.
 */
export function showsAsEntry(combat, event) {
  if (initiativeMode() !== 'standard') return true;
  return game.user.isGM && !combat.combatants.some((combatant) => combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT) === event.id);
}

/**
 * Whether a schedule is a dice formula.
 * @param {string} schedule Schedule text.
 * @returns {boolean} Whether it rolls.
 */
function isFormula(schedule = '') {
  return /\dd\d|\bd\d/i.test(schedule);
}

/**
 * Turn a schedule into a test for a round.
 * @param {string} schedule Schedule text.
 * @param {number|null} [next] Round a formula event next happens on.
 * @returns {Function|null} Test taking a round number, or null when the text is not a valid schedule.
 */
function parseSchedule(schedule = '', next = null) {
  if (isFormula(schedule)) return Roll.validate(schedule) ? (round) => next != null && round >= next : null;
  const parts = schedule
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return () => true;
  const tests = parts.map((part) => {
    let match = part.match(/^(\d+)$/);
    if (match) return (round) => round === Number(match[1]);
    match = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (match) return (round) => round >= Number(match[1]) && round <= Number(match[2]);
    match = part.match(/^(\d+)\s*\+$/);
    if (match) return (round) => round >= Number(match[1]);
    match = part.match(/^(\d+)\s*\/\s*([1-9]\d*)$/);
    if (match) return (round) => round >= Number(match[1]) && (round - Number(match[1])) % Number(match[2]) === 0;
    return null;
  });
  return tests.includes(null) ? null : (round) => tests.some((test) => test(round));
}

/**
 * The first rounds a schedule matches from a round on, for the dialog preview.
 * @param {string} schedule Schedule text.
 * @param {number} from First round to check.
 * @returns {number[]|null} Matching rounds, or null when the schedule is invalid.
 */
function upcomingRounds(schedule, from) {
  const test = parseSchedule(schedule);
  if (!test) return null;
  const rounds = [];
  for (let round = from; round < from + 500 && rounds.length < 5; round++) if (test(round)) rounds.push(round);
  return rounds;
}

/**
 * Whether an event comes up on a round and has not already fired or been skipped there.
 * @param {object} event The event.
 * @param {number} round Round number.
 * @returns {boolean} Whether it is pending on that round.
 */
export function pendingOn(event, round) {
  return !!parseSchedule(event.schedule, event.next)?.(round) && !loggedOn(event, round);
}

/**
 * Whether an event already fired or was skipped on a round.
 * @param {object} event The event.
 * @param {number} round Round number.
 * @returns {boolean} Whether it is logged.
 */
function loggedOn(event, round) {
  return event.log.some((entry) => entry.round === round);
}

/**
 * Whether the current turn is at or past an event's initiative count.
 * @param {Combat} combat The combat.
 * @param {object} event The event.
 * @returns {boolean} Whether the count has passed.
 */
function countPassed(combat, event) {
  return combat.started && initiativeMode() === 'standard' && reachedCount(combat.combatant?.initiative, event.initiative);
}

/**
 * Whether a turn at one initiative has reached an event's initiative count, honouring reversed turn order.
 * @param {number|null} turnInitiative Initiative of the turn.
 * @param {number|null} eventInitiative Event's initiative count, or null for the start of the round.
 * @returns {boolean} Whether the event's count has been reached.
 */
export function reachedCount(turnInitiative, eventInitiative) {
  if (eventInitiative == null) return true;
  if (!Number.isNumeric(turnInitiative)) return false;
  const reverse = game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REVERSE);
  return reverse ? turnInitiative >= eventInitiative : turnInitiative <= eventInitiative;
}

/**
 * The next round an event happens on.
 * @param {Combat} combat The combat.
 * @param {object} event The event.
 * @returns {number|null} Round, or null when it never comes up again.
 */
function nextOccurrence(combat, event) {
  const test = parseSchedule(event.schedule, event.next);
  if (!test) return null;
  const now = Math.max(combat.round, 1);
  const from = countPassed(combat, event) ? now + 1 : now;
  for (let round = from; round < from + 50; round++) if (test(round) && !loggedOn(event, round)) return round;
  return null;
}

/**
 * When an event happens, as shown on its dock card and core tracker row.
 * @param {object} event The event.
 * @param {number|null} round Round it next happens on.
 * @returns {string} Localized round and initiative count.
 */
export function eventWhen(event, round) {
  return _loc('ROLLCALL.RoundEvents.When', { round: round ?? '–', initiative: event.initiative ?? '–' });
}

/**
 * Write a combat's events.
 * @param {Combat} combat The combat.
 * @param {object[]} events Events.
 * @returns {Promise<Combat>} The updated combat.
 */
function saveEvents(combat, events) {
  return combat.setFlag(MODULE.ID, MODULE.FLAGS.EVENTS, events);
}

/**
 * Add events in one write, logging past occurrences as skipped.
 * @param {Combat} combat The combat.
 * @param {object[]} entries Event data; missing fields take their defaults.
 * @returns {Promise<object[]>} The events.
 */
export async function addRoundEvents(combat, entries) {
  const events = [];
  for (const data of entries) {
    const event = { id: foundry.utils.randomID(), ...EVENT_DEFAULTS, log: [], ...data };
    if (isFormula(event.schedule)) event.next = await rollNext(event, combat.started ? combat.round : 0);
    else if (countPassed(combat, event) && pendingOn(event, combat.round)) event.log.push({ round: combat.round, result: 'skipped' });
    events.push(event);
  }
  await saveEvents(combat, [...roundEvents(combat), ...events]);
  await syncTurnEvents(combat);
  return events;
}

/**
 * Record that an event fired on a round, rerolling a formula event.
 * @param {Combat} combat The combat.
 * @param {string} eventId Event id.
 * @param {number} round Round number.
 * @returns {Promise<Combat>} The updated combat.
 */
export async function logFired(combat, eventId, round) {
  const events = [];
  for (const event of roundEvents(combat)) {
    if (event.id !== eventId || loggedOn(event, round)) events.push(event);
    else events.push({ ...event, log: [...event.log, { round, result: 'fired' }], next: isFormula(event.schedule) ? await rollNext(event, round) : event.next });
  }
  return saveEvents(combat, events);
}

/**
 * Roll a formula event's gap and whisper it to GMs.
 * @param {object} event The event.
 * @param {number} round Round the gap counts from.
 * @returns {Promise<number>} Round it next happens on.
 */
async function rollNext(event, round) {
  const roll = await new Roll(event.schedule).evaluate();
  const next = round + Math.max(1, roll.total);
  await roll.toMessage({ flavor: _loc('ROLLCALL.RoundEvents.Rolled', { label: foundry.utils.escapeHTML(event.label), round: next }) }, { messageMode: 'gm' });
  return next;
}

/**
 * Remove an event and its turn combatant.
 * @param {Combat} combat The combat.
 * @param {string} eventId Event id.
 * @returns {Promise<void>} Resolves once the event is gone.
 */
export async function removeRoundEvent(combat, eventId) {
  await saveEvents(
    combat,
    roundEvents(combat).filter((event) => event.id !== eventId)
  );
  await combat.combatants.find((combatant) => combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT) === eventId)?.delete({ rollCallSync: true });
}

/**
 * The combatants standing in for a combat's events.
 * @param {Combat} combat The combat.
 * @returns {Map<string, Combatant>} Combatants by event id.
 */
function eventCombatants(combat) {
  return new Map(combat.combatants.filter(isEvent).map((combatant) => [combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT), combatant]));
}

/**
 * Events that take a turn on a round. The other initiative modes leave events out of the order.
 * @param {Combat} combat The combat.
 * @param {number} round Round number.
 * @returns {object[]} Events.
 */
function dueOn(combat, round) {
  return initiativeMode() === 'standard' ? roundEvents(combat).filter((event) => parseSchedule(event.schedule, event.next)?.(round)) : [];
}

/**
 * Add a combatant for each event.
 * @param {Combat} combat The combat.
 * @param {object[]} events Events without a combatant.
 * @returns {Promise<Combatant[]>} The new combatants.
 */
async function joinEvents(combat, events) {
  if (!events.length) return [];
  const data = events.map((event) => ({
    name: event.label,
    img: event.img || 'icons/svg/clockwork.svg',
    initiative: event.initiative ?? firstCount(combat),
    hidden: !event.visible,
    flags: { [MODULE.ID]: { [MODULE.FLAGS.EVENT]: event.id } }
  }));
  return combat.createEmbeddedDocuments('Combatant', data);
}

/**
 * Combatants of events that take no turn on a round. The other initiative modes have none.
 * @param {Combat} combat The combat.
 * @param {number} round Round number.
 * @returns {Combatant[]} Combatants.
 */
function leavingOn(combat, round) {
  if (initiativeMode() !== 'standard') return [];
  const staying = new Set(dueOn(combat, round).map((event) => event.id));
  return combat.combatants.filter((combatant) => isEvent(combatant) && !staying.has(combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT)));
}

/**
 * The first combatant in the order, or after a turn, that takes a turn.
 * @param {Combat} combat The combat.
 * @param {Combatant[]} leaving Combatants that take no turn on the round.
 * @param {number} [from] First turn to look at.
 * @returns {Combatant|undefined} The combatant.
 */
function openerOf(combat, leaving, from = 0) {
  return combat.turns.slice(from).find((combatant) => !leaving.includes(combatant) && !(combat.settings.skipDefeated && combatant.isDefeated));
}

/**
 * What has to change in the order before the next round begins.
 * @param {Combat} combat The combat.
 * @returns {{joining: object[], leaving: Combatant[]}} Events to add and combatants to remove.
 */
function openingChanges(combat) {
  if (!suiteEnabled(MODULE.SUITES.ROUND_EVENTS)) return { joining: [], leaving: [] };
  const present = eventCombatants(combat);
  const leaving = leavingOn(combat, combat.round + 1);
  const opener = openerOf(combat, leaving);
  const acting = combat.current?.combatantId ?? combat.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING);
  return {
    joining: dueOn(combat, combat.round + 1).filter((event) => !present.has(event.id) && (opener?.initiative == null || reachedCount(opener.initiative, event.initiative))),
    leaving: leaving.filter((combatant) => combatant.id !== acting)
  };
}

/**
 * Whether the order has to change before the next round begins.
 * @param {Combat} combat The combat.
 * @returns {boolean} Whether it does.
 */
export function needsOpening(combat) {
  const { joining, leaving } = openingChanges(combat);
  return joining.length + leaving.length > 0;
}

/**
 * Swap finished events for the next round's opening ones. GM only.
 * @param {Combat} combat The combat about to start or change round.
 * @returns {Promise<void>} Resolves once the order is ready.
 */
export async function prepareOpening(combat) {
  if (!game.user.isGM) return;
  const { joining, leaving } = openingChanges(combat);
  if (leaving.length)
    await combat.deleteEmbeddedDocuments(
      'Combatant',
      leaving.map((combatant) => combatant.id),
      { rollCallSync: true }
    );
  await joinEvents(combat, joining);
}

/**
 * The turn a round change lands on, passing over an event that takes no turn on that round.
 * @param {Combat} combat The combat, still on the old round.
 * @param {number} round The new round.
 * @param {number|null} turn The turn core picked.
 * @returns {number|null} The turn.
 */
export function landingTurn(combat, round, turn) {
  const leaving = leavingOn(combat, round);
  if (!leaving.includes(combat.turns[turn])) return turn;
  const landed = round > combat.round ? openerOf(combat, leaving) : combat.turns.findLast((combatant) => !leaving.includes(combatant));
  return landed ? combat.turns.indexOf(landed) : turn;
}

/**
 * The combatant whose turn comes after the current one. Only standard initiative has a set order, and a reroll ends it with the round.
 * @param {Combat} combat The combat.
 * @returns {Combatant|undefined} The combatant.
 */
export function upNext(combat) {
  if (initiativeMode() !== 'standard') return;
  const { turn, round } = combat;
  const next = openerOf(combat, leavingOn(combat, round), (turn ?? -1) + 1);
  if (next || (suiteEnabled(MODULE.SUITES.INITIATIVE) && cachedSetting(MODULE.SETTINGS.INITIATIVE_REROLL))) return next;
  return openerOf(combat, leavingOn(combat, round + 1));
}

/**
 * Add or remove each turn event's combatant for the current round.
 * @param {Combat} combat The combat.
 * @returns {Promise<void>} Resolves once the events match the round.
 */
export async function syncTurnEvents(combat) {
  const present = eventCombatants(combat);
  const due = combat.started ? dueOn(combat, combat.round) : [];
  const remove = roundEvents(combat)
    .filter((event) => !due.includes(event) && present.has(event.id))
    .map((event) => present.get(event.id).id);
  if (remove.length) await combat.deleteEmbeddedDocuments('Combatant', remove, { rollCallSync: true });
  const joining = due.filter((event) => !present.has(event.id));
  const created = await joinEvents(combat, joining);
  const pending = new Set(joining.filter((event) => !loggedOn(event, combat.round)).map((event) => event.id));
  const first = Math.min(...created.filter((combatant) => pending.has(combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT))).map((combatant) => combat.turns.indexOf(combatant)));
  if (first < combat.turn) await combat.update({ turn: first });
}

/**
 * An initiative count ahead of every combatant now in the combat and of every event's count.
 * @param {Combat} combat The combat.
 * @returns {number|null} Count, or null when there is no count to be ahead of.
 */
function firstCount(combat) {
  const counts = [...combat.combatants, ...roundEvents(combat)].map(({ initiative }) => initiative).filter((initiative) => Number.isNumeric(initiative));
  if (!counts.length) return null;
  return game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REVERSE) ? Math.floor(Math.min(...counts)) - 1 : Math.ceil(Math.max(...counts)) + 1;
}

/**
 * Ask the GM for a new round event.
 * @param {Combat} combat The combat.
 * @returns {Promise<object|null>} The added event, or null when cancelled.
 */
export async function promptRoundEvent(combat) {
  const fields = {
    label: new StringField({ label: 'ATLAS.Common.Label', required: true, blank: false }),
    schedule: new StringField({ label: 'ROLLCALL.RoundEvents.Schedule', hint: 'ROLLCALL.RoundEvents.ScheduleHint', blank: true }),
    initiative: new NumberField({ label: 'ROLLCALL.RoundEvents.Initiative', hint: 'ROLLCALL.RoundEvents.InitiativeHint', nullable: true }),
    img: new FilePathField({ label: 'ROLLCALL.RoundEvents.Image', categories: ['IMAGE'] }),
    visible: new BooleanField({ label: 'ROLLCALL.RoundEvents.Visible', hint: 'ROLLCALL.RoundEvents.VisibleHint' })
  };
  const start = Math.max(combat.round, 1);
  const values = { schedule: String(start), visible: false };
  const groups = Object.entries(fields).map(([name, field]) => field.toFormGroup({ localize: true }, { name, value: values[name], autofocus: name === 'label', localize: true }).outerHTML);
  const data = await DialogV2.input({
    window: { title: 'ROLLCALL.RoundEvents.Add', icon: 'fa-solid fa-hourglass-half' },
    classes: ['roll-call'],
    ok: { class: 'rc-btn-primary' },
    content: `${groups.join('')}<p class="hint rc-schedule-preview"></p>`,
    rejectClose: false,
    render: (_event, dialog) => bindPreview(dialog.element, start)
  });
  if (!data?.label) return null;
  if (!parseSchedule(data.schedule)) {
    ui.notifications.warn('ROLLCALL.RoundEvents.Invalid', { localize: true });
    return null;
  }
  const [event] = await addRoundEvents(combat, [{ label: data.label, schedule: data.schedule.trim(), initiative: data.initiative ?? null, img: data.img || null, visible: data.visible }]);
  return event;
}

/**
 * Keep the dialog's preview of matching rounds in step with its schedule field.
 * @param {HTMLElement} element The dialog element.
 * @param {number} start First round to preview.
 */
function bindPreview(element, start) {
  const schedule = element.querySelector('[name="schedule"]');
  const preview = element.querySelector('.rc-schedule-preview');
  const update = () => {
    const rounds = upcomingRounds(schedule.value, start);
    if (!rounds) preview.textContent = _loc('ROLLCALL.RoundEvents.Invalid');
    else if (isFormula(schedule.value)) preview.textContent = _loc('ROLLCALL.RoundEvents.FormulaPreview', { formula: schedule.value.trim() });
    else if (!schedule.value.trim()) preview.textContent = _loc('ROLLCALL.RoundEvents.EveryRound');
    else preview.textContent = _loc('ROLLCALL.RoundEvents.Preview', { rounds: rounds.length ? rounds.join(', ') : '–' });
  };
  schedule.addEventListener('input', update);
  update();
}
