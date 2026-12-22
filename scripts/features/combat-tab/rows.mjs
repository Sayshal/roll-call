import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { buildStacks, combatantArt, displayOrder, doneButton, healthBar, healthTier, stackGroupKey } from '../../utils/card-data.mjs';
import { initiativeMode, isEvent, isHiddenDefeated } from '../../utils/combat.mjs';
import { shownDeathTally } from '../../utils/dice.mjs';
import { healthEstimate } from '../../utils/health.mjs';
import { canSee, deathSavesHidden, displayName } from '../../utils/privacy.mjs';
import { eventWhen, reachedCount, roundEvents, showsAsEntry, upcomingEvents } from '../../utils/round-events.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { canClaim, isAlly, isEnemy, pickLabel, sideActive } from '../../utils/sides.mjs';

/**
 * Which side filter a combatant falls under.
 * @param {Combatant} combatant The combatant.
 * @returns {string|null} `players`, `allies`, `enemies` or null for neutral.
 */
function sideOf(combatant) {
  if (combatant.hasPlayerOwner) return 'players';
  if (isAlly(combatant)) return 'allies';
  return isEnemy(combatant) ? 'enemies' : null;
}

/**
 * Creature type a viewer may filter by: none for combatants whose name they can't see.
 * @param {Combatant} combatant The combatant.
 * @returns {string|null} Localized type.
 */
export function typeOf(combatant) {
  return canSee(game.user, combatant, 'name') ? getAdapter().creatureType(combatant.actor) : null;
}

/**
 * Whether a combatant passes the filters. The acting combatant always passes the include rules.
 * @param {Combatant} combatant The combatant.
 * @param {object} filters The filters.
 * @param {boolean} member Whether it is listed under a group, where defeated members stay.
 * @returns {boolean} Whether it shows.
 */
function passes(combatant, filters, member) {
  const acting = combatant.combat?.started && combatant.combat.combatant === combatant;
  if (!acting && combatant.hidden && !filters.include.has('hidden')) return false;
  if (!acting && !member && getAdapter().isDefeated(combatant) && !filters.include.has('defeated')) return false;
  if (member && !filters.include.has('defeated') && isHiddenDefeated(combatant)) return false;
  if (filters.sides.size && !filters.sides.has(sideOf(combatant))) return false;
  if (filters.types.size && !filters.types.has(typeOf(combatant))) return false;
  const name = displayName(game.user, combatant).toLowerCase();
  if ([...filters.names].some((term) => !name.includes(term))) return false;
  return !filters.text || name.includes(filters.text.toLowerCase());
}

/**
 * Health text, bar and pf2e extras for a combatant, within the viewer's Privacy rules.
 * @param {Combatant} combatant The combatant.
 * @returns {{text: string|null, downed: boolean, death: object|null, bar: object|null, hero: boolean[]|null}} Health context.
 */
function healthContext(combatant) {
  const adapter = getAdapter();
  const actor = combatant.actor;
  const exact = canSee(game.user, combatant, 'health');
  const bucket = canSee(game.user, combatant, 'estimate') ? healthEstimate(actor) : null;
  const values = exact ? adapter.healthValues(actor) : null;
  const fraction = exact ? adapter.healthFraction(actor) : null;
  const downed = exact && combatant.hasPlayerOwner ? adapter.downedLabel(actor) : null;
  const hiddenSaves = downed && deathSavesHidden();
  const tally = downed && !hiddenSaves ? shownDeathTally(actor) : null;
  const dots = (count) => [0, 1, 2].map((index) => index < count);
  let text = null;
  if (tally || hiddenSaves) text = _loc('ROLLCALL.RollBar.Down');
  else if (downed) text = downed;
  else if (values) text = `${values.value} / ${values.max}${values.temp ? ` +${values.temp}` : ''}`;
  else if (bucket) text = bucket.label;
  let bar = healthBar(fraction, { temp: adapter.tempFraction(actor), color: bucket?.color });
  if (!bar && bucket) bar = { percent: bucket.threshold, tier: healthTier(bucket.threshold), color: bucket.color, temp: null };
  const points = combatant.hasPlayerOwner && exact ? adapter.heroPoints(actor) : null;
  return {
    text,
    downed: !!downed,
    death: tally && { success: dots(tally.success), failure: dots(tally.failure) },
    bar,
    hero: points ? Array.from({ length: points.max }, (_, index) => index < points.value) : null
  };
}

/**
 * Initiative badge: the whole number with the full value as its tooltip, or nothing in the variant modes.
 * @param {Combatant} combatant The combatant.
 * @returns {{whole: string, full: string}|null} Badge, or null when unrolled, hidden or in a variant mode.
 */
function initiativeBadge(combatant) {
  if (initiativeMode() !== 'standard' || combatant.initiative == null || !canSee(game.user, combatant, 'initiative')) return null;
  return { whole: String(Math.floor(combatant.initiative)), full: _loc('ROLLCALL.Tab.InitiativeFull', { value: Number(combatant.initiative.toFixed(2)) }) };
}

/**
 * Row buttons of the variant modes: Take Turn, and Done in Side mode.
 * @param {Combatant} combatant The combatant.
 * @param {boolean} active Whether it is acting.
 * @returns {object[]} Buttons.
 */
function rowButtons(combatant, active) {
  const buttons = [];
  if (canClaim(combatant)) buttons.push({ action: 'takeTurn', label: combatant.isOwner ? 'ROLLCALL.Dock.TakeTurn' : 'ROLLCALL.Dock.GiveTurn', icon: 'fa-hand', slot: true });
  if (active && initiativeMode() === 'side' && combatant.isOwner) buttons.push(doneButton([combatant]));
  return buttons;
}

/**
 * Whether a combatant is acting: the current turn, or in Side mode any member of the active side.
 * @param {Combat} combat The combat.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it acts now.
 */
function isActing(combat, combatant) {
  if (!combat.started) return false;
  if (initiativeMode() === 'side') return sideActive(combatant);
  return combat.combatant === combatant && !pickLabel(combat);
}

/**
 * Render data for one combatant row.
 * @param {Combat} combat The combat.
 * @param {Combatant} combatant The combatant.
 * @param {object} options Options.
 * @param {boolean} [options.member] Listed under a group row.
 * @param {boolean} [options.last] Last member of its group.
 * @param {boolean} [options.groupActive] Its group is acting.
 * @param {Set<string>} options.open Ids of rows with an open drawer.
 * @param {object} options.detailLines Row Detail Lines setting.
 * @returns {object} Row context.
 */
export function combatantRow(combat, combatant, { member = false, last = false, groupActive = false, open, detailLines }) {
  const isGM = game.user.isGM;
  const standard = initiativeMode() === 'standard';
  const active = isActing(combat, combatant) || groupActive;
  const canRoll = combatant.isOwner && combatant.initiative == null && standard;
  const isOpen = isGM && open.has(combatant.id);
  return {
    kind: 'combatant',
    id: combatant.id,
    member,
    last,
    side: sideOf(combatant) ?? 'neutral',
    name: displayName(game.user, combatant),
    img: combatantArt(combatant),
    obscured: !canSee(game.user, combatant, 'name'),
    initiative: initiativeBadge(combatant),
    canRoll,
    canEdit: isGM && !member && standard,
    active,
    highlight: isGM ? active : combatant.isOwner,
    defeated: getAdapter().isDefeated(combatant),
    hidden: combatant.hidden,
    health: healthContext(combatant),
    buttons: rowButtons(combatant, active),
    canExpand: isGM && !!combatant.actor,
    canRequest: isGM && !!combatant.token && game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR),
    open: isOpen,
    detail: isOpen ? detailContext(combatant, detailLines) : null
  };
}

/**
 * Drawer lines for a combatant, filtered by the Row Detail Lines setting.
 * @param {Combatant} combatant The combatant.
 * @param {object} detailLines Row Detail Lines setting.
 * @returns {{lines: object[]}} Drawer context.
 */
function detailContext(combatant, detailLines) {
  const lines = getAdapter()
    .rowDetail(combatant.actor)
    .filter((line) => detailLines[line.id] !== false);
  return { lines };
}

/**
 * Render data for a group row: the shared initiative, pooled health and the count still standing.
 * @param {Combat} combat The combat.
 * @param {Combatant[]} members The group's members.
 * @returns {object} Row context.
 */
function groupRow(combat, members) {
  const adapter = getAdapter();
  const { isGM } = game.user;
  const standard = initiativeMode() === 'standard';
  const [face] = members;
  const acting = members.some((member) => isActing(combat, member));
  const pooled = members.every((member) => canSee(game.user, member, 'health'))
    ? members.reduce(
        (sum, member) => {
          const values = adapter.healthValues(member.actor);
          return values ? { value: sum.value + values.value, max: sum.max + values.max } : sum;
        },
        { value: 0, max: 0 }
      )
    : null;
  return {
    kind: 'group',
    id: `group-${face.id}`,
    memberIds: members.map((member) => member.id).join(','),
    side: sideOf(face) ?? 'neutral',
    name: (canSee(game.user, face, 'name') && adapter.groupLabel(face)) || displayName(game.user, face, { numbered: false }),
    img: combatantArt(face),
    alive: members.filter((member) => !adapter.isDefeated(member)).length,
    initiative: initiativeBadge(face),
    canRoll: face.isOwner && face.initiative == null && standard,
    canEdit: isGM && standard,
    canRequest: isGM && members.some((member) => member.token) && game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR),
    active: acting,
    highlight: isGM ? acting : members.some((member) => member.isOwner),
    health: { text: pooled ? `${pooled.value} / ${pooled.max}` : null, bar: pooled?.max ? healthBar(pooled.value / pooled.max) : null },
    buttons: acting && initiativeMode() === 'side' && members.every((member) => member.isOwner) ? [doneButton(members)] : []
  };
}

/**
 * Event row for a turn-mode round event's placeholder combatant, which takes a real turn.
 * @param {Combat} combat The combat.
 * @param {Combatant} combatant The placeholder.
 * @returns {object} Row context.
 */
function placeholderRow(combat, combatant) {
  const eventId = combatant.getFlag(MODULE.ID, MODULE.FLAGS.EVENT);
  const event = roundEvents(combat).find((entry) => entry.id === eventId);
  return {
    kind: 'event',
    id: eventId,
    name: event?.label ?? combatant.name,
    when: event ? eventWhen(event, Math.max(combat.round, 1)) : '',
    badge: combatant.initiative == null || !game.user.isGM ? '' : String(Math.floor(combatant.initiative)),
    active: combat.started && combat.combatant === combatant,
    canRemove: game.user.isGM && !!event
  };
}

/**
 * Round event and lair rows for this user, with the combatant id they sit before.
 * @param {Combat} combat The combat.
 * @returns {{row: object, before: string|null}[]} Event rows; `before` null sits at the end.
 */
function eventRows(combat) {
  if (!suiteEnabled(MODULE.SUITES.ROUND_EVENTS)) return [];
  const variant = initiativeMode() !== 'standard';
  return upcomingEvents(combat)
    .filter(({ event }) => showsAsEntry(combat, event))
    .map(({ event, round }) => {
      const sameRound = combat.started && round === combat.round;
      const later = combat.started && !sameRound;
      return {
        before: (sameRound && combat.turns.find((combatant) => reachedCount(combatant.initiative, event.initiative))?.id) || null,
        row: {
          kind: 'event',
          id: event.id,
          name: event.label,
          when: eventWhen(event, round),
          badge: event.initiative == null || later ? _loc('ROLLCALL.Tab.RoundBadge', { round }) : game.user.isGM ? String(event.initiative) : '',
          canRemove: game.user.isGM,
          canTrigger: game.user.isGM && variant && sameRound
        }
      };
    });
}

/**
 * Every row the viewer sees, in display order, after filters.
 * @param {Combat} combat The viewed combat.
 * @param {object} filters The filters.
 * @param {Set<string>} open Ids of rows with an open drawer.
 * @param {Set<string>} folded Keys of collapsed groups.
 * @returns {{rows: object[], stacks: Map<string, Combatant[]>}} Rows and the stacks they came from.
 */
export function buildRows(combat, filters, open, folded) {
  const detailLines = game.settings.get(MODULE.ID, MODULE.SETTINGS.COMBAT_TAB_DETAIL);
  const stacks = buildStacks(displayOrder(combat), { showDefeated: true });
  const filtered = !!(filters.sides.size || filters.types.size || filters.names.size || filters.text);
  const rows = [];
  for (const members of stacks.values()) {
    const key = stackGroupKey(members);
    if (!key) {
      for (const combatant of members) {
        if (isEvent(combatant)) {
          if (!filtered) rows.push(placeholderRow(combat, combatant));
        } else if (passes(combatant, filters, false)) rows.push(combatantRow(combat, combatant, { open, detailLines }));
      }
      continue;
    }
    const shown = members.filter((member) => passes(member, filters, true));
    if (!shown.length) continue;
    const group = { ...groupRow(combat, members), groupKey: key, folded: !filtered && folded.has(key) };
    rows.push(group);
    if (group.folded) continue;
    shown.forEach((member, index) => rows.push(combatantRow(combat, member, { member: true, last: index === shown.length - 1, groupActive: group.active, open, detailLines })));
  }
  for (const { row, before } of filtered ? [] : eventRows(combat)) {
    const at = before ? rows.findIndex((entry) => entry.id === before || entry.memberIds?.split(',').includes(before)) : -1;
    if (at >= 0) rows.splice(at, 0, row);
    else rows.push(row);
  }
  return { rows, stacks };
}

/**
 * Combat log entries as round sections for the Log view.
 * @param {object[]} entries Entries from `logEntries`, oldest first.
 * @returns {{label: string, entries: object[]}[]} Round sections.
 */
export function logSections(entries) {
  const sameHit = (a, b) => a && b && a.t === b.t && a.target === b.target;
  const sections = [];
  entries.forEach((entry, index) => {
    if (entry.kind === 'tempLoss' && entries[index + 1]?.kind === 'damage' && sameHit(entry, entries[index + 1])) return;
    let section = sections.at(-1);
    if (section?.round !== entry.round) sections.push((section = { round: entry.round, label: _loc('ROLLCALL.Tab.Log.Round', { round: entry.round }), entries: [] }));
    const absorbed = entry.kind === 'damage' && entries[index - 1]?.kind === 'tempLoss' && sameHit(entries[index - 1], entry) ? entries[index - 1] : null;
    const exact = entry.amount != null && (!absorbed || absorbed.amount != null);
    const heal = entry.kind === 'healing';
    const gain = heal || entry.kind === 'tempGain';
    const temp = entry.kind === 'tempGain' || entry.kind === 'tempLoss';
    let tooltip = _loc(heal ? 'ROLLCALL.Tab.Log.Healed' : entry.kind === 'tempGain' ? 'ROLLCALL.Tab.Log.TempGained' : 'ROLLCALL.Tab.Log.Damaged');
    if (absorbed && exact) tooltip = _loc('ROLLCALL.Tab.Log.Absorbed', { amount: absorbed.amount });
    section.entries.push({
      heal: gain,
      temp,
      icon: gain ? 'fa-plus' : 'fa-sword',
      tooltip,
      from: entry.sourceName,
      to: entry.targetName,
      amount: exact ? entry.amount + (absorbed?.amount ?? 0) : (entry.estimate ?? '?')
    });
    const revealed = entry.amount != null || entry.estimate != null;
    if (entry.kind === 'damage' && revealed && entry.health != null && entry.health <= 0) {
      const [before, after] = _loc(entry.pc ? 'ROLLCALL.Tab.Log.Down' : 'ROLLCALL.Tab.Log.Defeated', { name: '\u0000' }).split('\u0000');
      section.entries.push({ fall: true, down: entry.pc, to: entry.targetName, before, after });
    }
  });
  return sections;
}
