import { naturalD20 } from '../../adapters/base.mjs';
import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { combatClock } from '../../utils/clock.mjs';
import { atZeroHealth, fightingCombatants, isEnding, registerDefeatWatcher, registerEndWatcher } from '../../utils/combat.mjs';
import { registerHealthWatcher } from '../../utils/health.mjs';
import { maskedLabel, playersSee } from '../../utils/privacy.mjs';
import { isAlly } from '../../utils/sides.mjs';

/** @type {string} Key of the encounter-wide moments inside the stats flag. */
const FIGHT = '_fight';

/** @type {object[]} Stat columns in table order. */
export const RECAP_STATS = [
  { id: 'dealt', award: 'MostDamage', needs: 'damageSource' },
  { id: 'kills', award: 'MostKills', needs: 'damageSource' },
  { id: 'healing', award: 'MostHealing', needs: 'damageSource' },
  { id: 'taken', award: 'DamageSponge' },
  { id: 'crits', award: 'MostCrits', needs: 'criticals' },
  { id: 'nat20', award: 'MostNat20' },
  { id: 'nat1', award: 'MostNat1' },
  { id: 'saves', award: 'SaveRecord', needs: 'saves' },
  { id: 'turn', award: 'QuickestTurns' }
];

/** @type {string[]} Every award in the order the chat card and spotlights fall back through. */
export const RECAP_AWARDS = [
  'MostDamage',
  'MostKills',
  'MostHealing',
  'HeaviestHit',
  'BarelyStanding',
  'DamageSponge',
  'LastHit',
  'FirstBlood',
  'NotDeadYet',
  'Overkill',
  'MostCrits',
  'SaveRecord',
  'Untouched',
  'MostNat20',
  'MostNat1',
  'Bodyguard',
  'LongestTurns',
  'ClutchHeal',
  'GiantSlayer',
  'GlassCannon',
  'DoubleDown',
  'QuickestTurns',
  'SpeedDemon',
  'SnakeEyes'
];

/** @type {WeakMap<Combat, object>} Totals not yet stored, by combat. */
const pending = new WeakMap();

/** @type {Set<Combat>} Combats whose totals changed since the last write. */
const changed = new Set();

/** @type {Promise} Settles when the last batch is stored; batches never overlap. */
let writing = Promise.resolve();

/** @type {Function} Write every changed combat's totals in one update each. */
const flush = foundry.utils.debounce(() => {
  writing = writing.then(() => {
    const batch = [...changed];
    changed.clear();
    return Promise.all(batch.map((combat) => store(combat).catch((error) => ATLAS.log(1, 'Encounter stats not stored:', error))));
  });
}, 150);

/**
 * Store a combat's totals.
 * @param {Combat} combat The combat.
 * @returns {Promise<void>} Settles when stored.
 */
async function store(combat) {
  if (isEnding(combat)) {
    if (game.combats.has(combat.id)) changed.add(combat);
    return;
  }
  await combat.setFlag(MODULE.ID, MODULE.FLAGS.STATS, foundry.utils.deepClone(pending.get(combat)));
  if (!changed.has(combat)) pending.delete(combat);
}

/**
 * A combat's current totals, including writes still waiting.
 * @param {Combat} combat The combat.
 * @returns {object} Totals by combatant id, plus the encounter-wide moments.
 */
function current(combat) {
  changed.add(combat);
  if (!pending.has(combat)) pending.set(combat, foundry.utils.deepClone(combat.getFlag(MODULE.ID, MODULE.FLAGS.STATS) ?? {}));
  return pending.get(combat);
}

/**
 * One combatant's totals, created empty on first use.
 * @param {object} stats Totals by combatant id.
 * @param {string} id Combatant id.
 * @returns {object} Its totals.
 */
function entry(stats, id) {
  stats[id] = {
    dealt: 0,
    taken: 0,
    healed: 0,
    healing: 0,
    biggestHit: 0,
    overkill: 0,
    kills: 0,
    doubleDown: 0,
    downs: 0,
    revived: 0,
    lowest: null,
    clutch: 0,
    bodyguard: 0,
    crits: 0,
    saves: 0,
    saveRolls: 0,
    nat20: 0,
    nat1: 0,
    highRounds: [],
    lowRounds: [],
    turnKills: null,
    lastSource: null,
    lastHealer: null,
    ...stats[id]
  };
  return stats[id];
}

/**
 * Take undone damage or healing back out of the totals.
 * @param {object} stats Totals by combatant id.
 * @param {Combatant} target The changed combatant.
 * @param {Combatant|null} from Who caused the undone change, when known.
 * @param {number} delta Health change of the undo.
 */
function takeBack(stats, target, from, delta) {
  const own = entry(stats, target.id);
  const lower = (totals, key) => (totals[key] = Math.max(0, totals[key] - Math.abs(delta)));
  if (delta < 0) {
    lower(own, 'healed');
    const healer = from ?? target.parent.combatants.get(own.lastHealer);
    if (healer && healer !== target) lower(entry(stats, healer.id), 'healing');
    return;
  }
  lower(own, 'taken');
  const attacker = from ?? target.parent.combatants.get(own.lastSource);
  if (attacker && isAlly(attacker) !== isAlly(target)) lower(entry(stats, attacker.id), 'dealt');
}

/**
 * Add a health change to the totals.
 * @param {Actor} actor The changed actor.
 * @param {{before: object, after: object, delta: number, source: string|null, amount: number|null, undo: boolean}} change The change.
 */
function onHealthChange(actor, { before, after, delta, source, amount, undo }) {
  if (!ATLAS.isPrimaryGM || !delta) return;
  for (const target of fightingCombatants(actor)) {
    const combat = target.parent;
    const stats = current(combat);
    const from = source ? combat.combatants.find((combatant) => combatant.actor?.uuid === source) : null;
    if (undo) {
      takeBack(stats, target, from, delta);
      continue;
    }
    const own = entry(stats, target.id);
    const by = from && from !== target ? entry(stats, from.id) : null;
    const ally = isAlly(target);
    if (delta < 0) {
      own.taken -= delta;
      own.lastSource = from?.id ?? null;
      if (ally && combat.combatants.some((other) => other !== target && isAlly(other) && atZeroHealth(other))) own.bodyguard += 1;
      if (ally && before.value > 0 && after.value <= 0) own.downs += 1;
      if (ally && after.value > 0) own.lowest = Math.min(own.lowest ?? after.value, after.value);
      const credited = by && isAlly(from) !== ally;
      if (credited) {
        by.dealt -= delta;
        by.biggestHit = Math.max(by.biggestHit, -delta);
        if (after.value <= 0 && amount != null) by.overkill = Math.max(by.overkill, amount - before.value - (before.temp ?? 0));
      }
      const fight = (stats[FIGHT] ??= {});
      if (!ally && !('firstBlood' in fight)) fight.firstBlood = credited && isAlly(from) ? { id: from.id, round: combat.round } : null;
    } else {
      own.healed += delta;
      own.lastHealer = from?.id ?? null;
      if (ally && before.value <= 0 && after.value > 0) own.revived += 1;
      if (by) by.healing += delta;
      if (by && ally && before.value <= 0) by.clutch += 1;
    }
  }
  flush();
}

/**
 * Credit a defeated enemy to whoever last damaged it.
 * @param {Combatant} combatant The combatant.
 * @param {boolean} defeated Whether it is now defeated.
 */
function onDefeatChange(combatant, defeated) {
  if (!ATLAS.isPrimaryGM || !defeated || isAlly(combatant)) return;
  const combat = combatant.parent;
  const stats = current(combat);
  const fight = (stats[FIGHT] ??= {});
  const lastSource = combat.combatants.get(stats[combatant.id]?.lastSource);
  const killer = lastSource && lastSource !== combatant && isAlly(lastSource) ? lastSource : null;
  fight.lastHit = killer?.id ?? null;
  const max = getAdapter().healthValues(combatant.actor)?.max ?? 0;
  if (max > (fight.giant?.max ?? 0)) fight.giant = { id: killer?.id ?? null, max };
  if (killer) {
    const by = entry(stats, killer.id);
    const key = `${combat.round}.${combat.turn}`;
    by.kills += 1;
    by.turnKills = by.turnKills?.key === key ? { key, count: by.turnKills.count + 1 } : { key, count: 1 };
    if (by.turnKills.count === 2) by.doubleDown += 1;
  }
  flush();
}

/**
 * Count a natural 20 or 1 for an actor's combatants, noting the round.
 * @param {Actor|null} actor The roller.
 * @param {string|null} natural `high`, `low` or null.
 */
function countNatural(actor, natural) {
  if (!actor || !natural) return;
  for (const combatant of fightingCombatants(actor)) {
    const combat = combatant.parent;
    const own = entry(current(combat), combatant.id);
    own[natural === 'high' ? 'nat20' : 'nat1'] += 1;
    const rounds = own[natural === 'high' ? 'highRounds' : 'lowRounds'];
    if (!rounds.includes(combat.round)) rounds.push(combat.round);
  }
  flush();
}

/**
 * Count a critical hit or a saving throw for an actor's combatants.
 * @param {Actor|null} actor The roller.
 * @param {{critical?: boolean, save?: boolean|null}} outcome What the roll was.
 */
function countOutcome(actor, { critical, save }) {
  if (!actor || (!critical && save == null)) return;
  for (const combatant of fightingCombatants(actor)) {
    const own = entry(current(combatant.parent), combatant.id);
    if (critical) own.crits += 1;
    if (save != null) {
      own.saveRolls += 1;
      if (save) own.saves += 1;
    }
  }
  flush();
}

/**
 * Count natural 20s and 1s on d20 rolls posted to chat, and the critical hits and saves the system marks.
 * @param {ChatMessage} message The new message.
 */
function onCreateMessage(message) {
  if (!ATLAS.isPrimaryGM || !message.rolls.length) return;
  const actor = ChatMessage.getSpeakerActor(message.speaker);
  for (const roll of message.rolls) countNatural(actor, naturalD20(roll));
  const outcome = getAdapter().messageOutcome(message);
  if (outcome) countOutcome(actor, outcome);
}

/**
 * Count a roll made on a Roll Call request card, leaving out what a grabbed or kept roll already counted.
 * @param {ChatMessage} _message The card.
 * @param {object} row The rolled row.
 */
function onRequestRolled(_message, row) {
  if (!ATLAS.isPrimaryGM) return;
  const actor = fromUuidSync(row.actorUuid);
  if (!row.repeat) countNatural(actor, row.natural);
  if (!row.saveCounted && row.type?.startsWith('save:') && row.passed != null) countOutcome(actor, { save: row.passed });
}

/** Keep encounter statistics on the primary GM. */
export function registerStats() {
  registerHealthWatcher();
  registerDefeatWatcher();
  registerEndWatcher(flush);
  Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, onHealthChange);
  Hooks.on(MODULE.HOOKS.DEFEAT_CHANGE, onDefeatChange);
  Hooks.on('createChatMessage', onCreateMessage);
  Hooks.on(MODULE.HOOKS.REQUEST_ROLLED, onRequestRolled);
}

/**
 * Everyone tied for the best score, or none when nobody scored.
 * @param {object[]} players Players with their totals.
 * @param {Function} score Reads a player's score, or null when it has none.
 * @param {boolean} [lowest] Lowest wins.
 * @returns {object[]} The holders.
 */
function best(players, score, lowest = false) {
  const scored = players.filter((player) => score(player) != null);
  if (!scored.length) return [];
  const top = lowest ? Math.min(...scored.map(score)) : Math.max(...scored.map(score));
  return scored.filter((player) => score(player) === top);
}

/**
 * A player's score in one stat, or null when it is not above 0.
 * @param {string} key The stat.
 * @returns {Function} Reads a player's score.
 */
function positive(key) {
  return (player) => (player[key] > 0 ? player[key] : null);
}

/** @type {number} Longest turn, in milliseconds, that still earns Speed Demon. */
const SPEED_DEMON_MS = 30000;

/** @type {object[]} Achievements in strip order. */
const ACHIEVEMENTS = [
  { id: 'HeaviestHit', needs: 'damageSource', holders: (players) => best(players, positive('biggestHit')), value: (player) => player.biggestHit },
  {
    id: 'BarelyStanding',
    holders: (players) => {
      const standing = players.filter((player) => !player.downs);
      return best(standing, (player) => (player.lowest != null && player.lowest <= player.maxHp / 2 ? player.lowest : null), true);
    },
    value: (player) => player.lowest,
    kind: 'hp'
  },
  { id: 'LastHit', needs: 'damageSource', holders: (players, fight, won) => players.filter((player) => won && player.id === fight.lastHit) },
  { id: 'FirstBlood', needs: 'damageSource', holders: (players, fight) => players.filter((player) => player.id === fight.firstBlood?.id) },
  { id: 'NotDeadYet', holders: (players) => players.filter((player) => player.revived), value: (player) => player.revived },
  { id: 'Overkill', needs: 'overkill', holders: (players) => best(players, positive('overkill')), value: (player) => player.overkill },
  { id: 'Untouched', holders: (players) => players.filter((player) => !player.taken) },
  { id: 'ClutchHeal', needs: 'damageSource', holders: (players) => players.filter((player) => player.clutch), value: (player) => player.clutch },
  { id: 'GiantSlayer', needs: 'damageSource', holders: (players, fight) => players.filter((player) => player.id === fight.giant?.id) },
  {
    id: 'GlassCannon',
    needs: 'damageSource',
    holders: (players) => best(players, (player) => (player.dealt > 0 && player.maxHp > 0 ? player.dealt / player.maxHp : null)),
    value: (player) => [player.dealt, player.maxHp],
    kind: 'ratio'
  },
  { id: 'DoubleDown', needs: 'damageSource', holders: (players) => players.filter((player) => player.doubleDown), value: (player) => player.doubleDown },
  { id: 'Bodyguard', holders: (players) => best(players, positive('bodyguard')), value: (player) => player.bodyguard },
  { id: 'SpeedDemon', holders: (players) => players.filter((player) => player.longestTurn != null && player.longestTurn < SPEED_DEMON_MS), value: (player) => player.longestTurn, kind: 'time' },
  { id: 'SnakeEyes', holders: (players) => players.filter((player) => player.highRounds.some((round) => player.lowRounds.includes(round))) }
];

/**
 * The awards a system gives the data for.
 * @param {Object<string, boolean>} tracks The adapter's tracked statistics.
 * @returns {string[]} Award ids in order.
 */
export function trackedAwards(tracks) {
  const needs = Object.fromEntries([...RECAP_STATS.map((stat) => [stat.award, stat.needs]), ...ACHIEVEMENTS.map((item) => [item.id, item.needs])]);
  return RECAP_AWARDS.filter((id) => !needs[id] || tracks[needs[id]]);
}

/**
 * The allies a recap lists, with their totals and turn times.
 * @param {Combat} combat The combat.
 * @param {object} stats Totals by combatant id; combatants without any get empty ones.
 * @param {object} turns Turn times by combatant id.
 * @returns {object[]} Players.
 */
function recapPlayers(combat, stats, turns) {
  return combat.combatants
    .filter((combatant) => isAlly(combatant) && !combatant.hidden && !combatant.token?.hidden)
    .map((combatant) => {
      const own = entry(stats, combatant.id);
      const turn = turns[combatant.id];
      return {
        id: combatant.id,
        name: combatant.hasPlayerOwner || playersSee(combatant, 'name') ? combatant.name : maskedLabel(combatant),
        realName: combatant.name,
        img: combatant.img || combatant.actor?.img,
        ...own,
        maxHp: getAdapter().healthValues(combatant.actor)?.max ?? 0,
        turn: turn?.count ? turn.total / turn.count : null,
        longestTurn: turn?.count >= 2 ? turn.longest : null
      };
    });
}

/**
 * A snapshot recap of a combat.
 * @param {Combat} combat The combat.
 * @param {boolean} won Whether the party won.
 * @returns {object} The recap.
 */
export function buildRecap(combat, won) {
  const tracks = getAdapter().tracks;
  const available = (item) => !item.needs || !!tracks[item.needs];
  const stats = foundry.utils.deepClone({ ...(combat.getFlag(MODULE.ID, MODULE.FLAGS.STATS) ?? {}), ...pending.get(combat) });
  const fight = stats[FIGHT] ?? {};
  const turns = combat.getFlag(MODULE.ID, MODULE.FLAGS.CLOCK)?.turns ?? {};
  const players = recapPlayers(combat, stats, turns);
  const columns = RECAP_STATS.filter(available);
  const awards = {};
  const award = (id, holders, value = () => null, kind = 'number') => {
    if (holders.length) awards[id] = holders.map((player) => ({ id: player.id, name: player.name, img: player.img, value: value(player), kind }));
  };
  const saveScore = (player) => (player.saves ? (player.saves / player.saveRolls) * 1000 + player.saves : null);
  const timed = players.filter((player) => player.turn != null);
  for (const column of columns) {
    if (column.id === 'saves') award('SaveRecord', best(players, saveScore), (player) => [player.saves, player.saveRolls], 'ratio');
    else if (column.id === 'turn') {
      if (new Set(timed.map((player) => player.turn)).size < 2) continue;
      award(
        'QuickestTurns',
        best(timed, (player) => player.turn, true),
        (player) => player.turn,
        'time'
      );
      award(
        'LongestTurns',
        best(timed, (player) => player.turn),
        (player) => player.turn,
        'time'
      );
    } else award(column.award, best(players, positive(column.id)), (player) => player[column.id]);
  }
  const achievements = ACHIEVEMENTS.filter(available);
  for (const { id, holders, value, kind = value ? 'number' : 'none' } of achievements) award(id, holders(players, fight, won), value, kind);
  return {
    rounds: combat.round,
    elapsed: combatClock(combat)?.total ?? null,
    columns: columns.map((column) => column.id),
    achievements: achievements.map(({ id }) => id),
    players: players.map((player) => ({
      id: player.id,
      name: player.name,
      img: player.img,
      values: Object.fromEntries(columns.map((column) => [column.id, column.id === 'saves' ? (player.saveRolls ? [player.saves, player.saveRolls] : null) : player[column.id]]))
    })),
    awards,
    realNames: Object.fromEntries(players.filter((player) => player.name !== player.realName).map((player) => [player.id, player.realName]))
  };
}
