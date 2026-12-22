import { MODULE } from '../constants.mjs';
import { isEnding, movedForward } from './combat.mjs';
import { suiteEnabled } from './settings.mjs';

/**
 * Elapsed combat and turn time from the combat's clock flag, frozen while the game is paused; the total keeps running through a reroll.
 * @param {Combat} combat The combat.
 * @returns {{total: number, round: number, turn: number}|null} Milliseconds, or null before the primary GM stamped the clock.
 */
export function combatClock(combat) {
  const clock = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK);
  if (!clock) return null;
  const now = clock.pausedAt ?? game.time.serverTime;
  const totalNow = clock.held && !game.paused ? game.time.serverTime : now;
  return { total: totalNow - clock.startedAt, round: now - (clock.roundStartedAt ?? clock.startedAt), turn: now - clock.turnStartedAt };
}

/**
 * A combatant's average finished turn length, pauses excluded.
 * @param {Combat} combat The combat.
 * @param {string} combatantId The combatant's id.
 * @returns {number|null} Milliseconds, or null before its first finished turn.
 */
export function averageTurn(combat, combatantId) {
  const record = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK)?.turns?.[combatantId];
  return record?.count ? record.total / record.count : null;
}

/**
 * Format milliseconds as `m:ss`, or `h:mm:ss` from one hour, with a leading minus when negative.
 * @param {number} ms Milliseconds.
 * @returns {string} Clock text.
 */
export function formatClock(ms) {
  const seconds = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = (seconds % 60).paddedString(2);
  const text = h ? `${h}:${m.paddedString(2)}:${s}` : `${m}:${s}`;
  return ms < 0 && seconds ? `-${text}` : text;
}

/** Milliseconds the server's start may move before it counts as a restart. */
const RESTART_TOLERANCE = 5 * 60 * 1000;

/**
 * When the server started, by this computer's clock.
 * @returns {number} Milliseconds since 1970.
 */
function serverStart() {
  return Date.now() - game.time.serverTime;
}

/**
 * Stamp combat and turn start times. Primary GM only.
 * Times use the server clock so every client computes the same elapsed time.
 */
export function registerCombatClock() {
  const { DOCK, REMINDERS, ENCOUNTER } = MODULE.SUITES;
  if (![DOCK, REMINDERS, ENCOUNTER].some(suiteEnabled)) return;
  Hooks.on('combatTurnChange', onTurnChange);
  Hooks.on('pauseGame', onPause);
  Hooks.once('ready', resumeClocks);
}

/** Carry each running encounter's times over a server restart. */
function resumeClocks() {
  if (!ATLAS.isPrimaryGM) return;
  const now = game.time.serverTime;
  for (const combat of game.combats) {
    const clock = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK);
    if (!combat.started || !clock) continue;
    const restarted = clock.serverStart == null ? clock.turnStartedAt > now : Math.abs(serverStart() - clock.serverStart) > RESTART_TOLERANCE;
    if (restarted)
      combat.setFlag(MODULE.ID, MODULE.FLAGS.CLOCK, {
        ...shiftClock(clock, now - (clock.pausedAt ?? clock.turnStartedAt)),
        pausedAt: clock.pausedAt == null && !game.paused ? null : now,
        serverStart: serverStart()
      });
  }
}

/**
 * Move a clock's start times.
 * @param {object} clock The clock flag.
 * @param {number} shift Milliseconds.
 * @returns {object} The moved clock.
 */
function shiftClock(clock, shift) {
  return { ...clock, startedAt: clock.startedAt + shift, roundStartedAt: (clock.roundStartedAt ?? clock.startedAt) + shift, turnStartedAt: clock.turnStartedAt + shift };
}

/**
 * Start the turn, round and combat clocks.
 * @param {Combat} combat The combat whose turn changed.
 * @param {{round: number, turn: number, combatantId: string|null}} prior The previous round and turn.
 * @param {{round: number, turn: number}} current The new round and turn.
 */
function onTurnChange(combat, prior, current) {
  if (!ATLAS.isPrimaryGM || isEnding(combat)) return;
  const clock = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK) ?? {};
  const now = game.time.serverTime;
  const end = clock.pausedAt ?? now;
  const pausedAt = clock.held || clock.pausedAt == null ? (game.paused ? now : null) : clock.pausedAt;
  const turns = { ...clock.turns };
  if (movedForward(prior, current) && prior.combatantId && (clock.held || clock.turnKey === `${prior.round}.${prior.turn}`)) {
    const record = turns[prior.combatantId] ?? { total: 0, count: 0 };
    const redone = record.last === clock.turnKey;
    const length = end - clock.turnStartedAt;
    turns[prior.combatantId] = { total: record.total + length, count: record.count + (redone ? 0 : 1), last: clock.turnKey, longest: Math.max(record.longest ?? 0, length) };
  }
  const turnStartedAt = pausedAt ?? now;
  const roundStartedAt = clock.roundStartedAt == null || current.round !== prior.round ? turnStartedAt : clock.roundStartedAt;
  combat.setFlag(MODULE.ID, MODULE.FLAGS.CLOCK, {
    startedAt: clock.startedAt ?? now,
    roundStartedAt,
    turnStartedAt,
    pausedAt,
    held: false,
    turnKey: `${combat.round}.${combat.turn}`,
    turns,
    serverStart: serverStart()
  });
}

/**
 * Stop charging the current turn while the table rerolls initiative; it still records when the round advances.
 * @param {Combat} combat The combat.
 * @returns {Promise<Combat>|undefined} The update, when the combat has a clock.
 */
export function holdClock(combat) {
  const clock = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK);
  if (!clock) return;
  return combat.setFlag(MODULE.ID, MODULE.FLAGS.CLOCK, { ...clock, pausedAt: clock.pausedAt ?? game.time.serverTime, held: true });
}

/**
 * Freeze every started combat's clock on pause; on unpause, shift its start times by the paused duration.
 * @param {boolean} paused Whether the game is now paused.
 */
function onPause(paused) {
  if (!ATLAS.isPrimaryGM) return;
  const now = game.time.serverTime;
  for (const combat of game.combats) {
    const clock = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK);
    if (!combat.started || !clock) continue;
    if (paused) {
      if (clock.pausedAt == null) combat.setFlag(MODULE.ID, MODULE.FLAGS.CLOCK, { ...clock, pausedAt: now });
    } else if (clock.pausedAt != null && !clock.held) combat.setFlag(MODULE.ID, MODULE.FLAGS.CLOCK, { ...shiftClock(clock, now - clock.pausedAt), pausedAt: null });
  }
}
