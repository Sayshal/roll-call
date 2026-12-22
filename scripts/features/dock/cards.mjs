import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { combatantArt, doneButton, healthBar, stackGroupKey, wordTier } from '../../utils/card-data.mjs';
import { averageTurn, formatClock } from '../../utils/clock.mjs';
import { controlsCombatant, initiativeMode } from '../../utils/combat.mjs';
import { initiativeRolling } from '../../utils/dice.mjs';
import { estimateFor } from '../../utils/health.mjs';
import { canNudge } from '../../utils/nudge.mjs';
import { canSee, displayName } from '../../utils/privacy.mjs';
import { eventWhen, reachedCount, upcomingEvents, upNext } from '../../utils/round-events.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { canClaim, pickLabel, sideActive } from '../../utils/sides.mjs';

/** @type {number} Most mini portraits a stacked card shows, counting the `+N` mini for the rest. */
const MAX_MINIS = 5;

/**
 * Where the dock's round starts.
 * @param {Combat} combat The viewed combat.
 * @param {Map<Combatant, number>} [indexes] Each combatant's position in the dock order.
 * @returns {number} Turn index the dock order starts from.
 */
export function orderPivot(combat, indexes) {
  return (actingIndex(combat, indexes) ?? 0) + (combat.started && pickLabel(combat) ? 1 : 0);
}

/**
 * The current turn's position in the dock order, which holds still while initiative dice roll.
 * @param {Combat} combat The viewed combat.
 * @param {Map<Combatant, number>} [indexes] Each combatant's position in the dock order.
 * @returns {number|null} Turn index.
 */
function actingIndex(combat, indexes) {
  return initiativeRolling(combat) ? (indexes?.get(combat.combatant) ?? combat.turn) : combat.turn;
}

/**
 * Token ids targeted by whoever controls the active combatant.
 * @param {Combat} combat The viewed combat.
 * @returns {Set<string>} Targeted token ids.
 */
export function activeTargets(combat) {
  const active = combat.started ? combat.combatant : null;
  if (!active?.visible || !game.settings.get(MODULE.ID, MODULE.SETTINGS.TARGET_ICONS)) return new Set();
  const users = game.users.filter((user) => controlsCombatant(user, active));
  return new Set(users.flatMap((user) => [...user.targets].map((token) => token.id)));
}

/**
 * Upcoming reminders this user may see, ordered among the cards.
 * @param {Combat} combat The viewed combat.
 * @param {boolean} fixed Whether cards keep their turn order instead of starting on the active one.
 * @returns {object[]} Event contexts, none in standard initiative where events take real turns.
 */
export function prepareEvents(combat, fixed) {
  if (initiativeMode() === 'standard') return [];
  const { turns, started } = combat;
  const turn = orderPivot(combat);
  const { isGM } = game.user;
  return upcomingEvents(combat).map(({ event, round }) => {
    const found = turns.findIndex((combatant) => reachedCount(combatant.initiative, event.initiative));
    const at = found < 0 ? turns.length : found;
    const thisRound = started && round === combat.round;
    let order = 999;
    if (thisRound) order = fixed ? at : at - turn;
    else if (started && round === combat.round + 1 && !fixed) order = turns.length - turn + 1 + at;
    return { id: event.id, label: event.label, order: Math.max(order, 0), when: eventWhen(event, round), canRemove: isGM, canTrigger: isGM && thisRound };
  });
}

/**
 * Render data for one card.
 * @param {Combat} combat The viewed combat.
 * @param {Combatant[]} members The card's combatants in turn order.
 * @param {object} view What the cards share.
 * @returns {object} Card context.
 */
export function prepareCard(combat, members, view) {
  const { indexes, targets, fixed } = view;
  const adapter = getAdapter();
  const combatant = members.find((member) => combat.started && member === combat.combatant) ?? members.find((member) => !adapter.isDefeated(member)) ?? members[0];
  const isGM = game.user.isGM;
  const index = indexes.get(combatant) ?? 0;
  const turn = orderPivot(combat, indexes);
  let order = index - turn;
  if (fixed) order = index;
  else if (index < turn) order = combat.turns.length - turn + 1 + index;
  const { active, acted, onDeck } = turnState(combat, combatant, indexes);
  const mode = initiativeMode();
  const initiative = mode === 'standard' && canSee(game.user, combatant, 'initiative') ? adapter.initiativeLabel(combatant) : null;
  const fraction = members.length > 1 ? stackHealth(members, adapter) : adapter.healthFraction(combatant.actor);
  const health = canSee(game.user, combatant, 'health') ? fraction : null;
  const bucket = canSee(game.user, combatant, 'estimate') && fraction != null ? estimateFor(fraction) : null;
  const average = isGM ? averageTurn(combat, combatant.id) : null;
  const movement = active && combatant.isOwner ? movementReadout(combatant, adapter) : null;
  const name = displayName(game.user, combatant, { numbered: members.length === 1 || !adapter.groupKey(combatant) });
  const group = canSee(game.user, combatant, 'name') ? groupLabel(combatant, adapter, view.groupLabels) : null;
  return {
    id: combatant.id,
    name,
    img: combatantArt(combatant),
    obscured: !canSee(game.user, combatant, 'name'),
    order,
    depth: 100 - Math.abs(order - (fixed && combat.started ? turn : 0)),
    active,
    acted,
    targeted: !active && targets.has(combatant.tokenId),
    onDeck,
    defeated: adapter.isDefeated(combatant),
    hidden: combatant.hidden,
    initiative: initiative ?? '–',
    rolled: initiative != null,
    canDrag: isGM && mode === 'standard' && !isFrozen(combat) && Number.isNumeric(combatant.initiative),
    group: group === name ? null : group,
    health: healthBar(health, { temp: members.length > 1 ? null : adapter.tempFraction(combatant.actor), color: bucket?.color }),
    estimate: health == null && bucket ? { label: bucket.label, tier: wordTier(bucket.threshold), color: bucket.color } : null,
    disposition: foundry.utils.Color.from(combatant.token?.object?.getDispositionColor() ?? CONFIG.Canvas.dispositionColors.INACTIVE).css,
    effects: canSee(game.user, combatant, 'effects') ? effectIcons(combatant) : [],
    avgTurn: average == null ? null : _loc('ROLLCALL.Dock.AvgTurn', { time: formatClock(average) }),
    movement,
    legendary: legendaryPips(combatant, combat.started && !active && suiteEnabled(MODULE.SUITES.REMINDERS) && game.settings.get(MODULE.ID, MODULE.SETTINGS.LEGENDARY_PROMPT)),
    stack: members.length > 1 ? prepareStack(combat, members, combatant, indexes) : null,
    buttons: cardButtons(combatant, members, active)
  };
}

/**
 * Buttons under a card.
 * @param {Combatant} combatant The combatant the card shows.
 * @param {Combatant[]} members The card's combatants.
 * @param {boolean} active Whether it is acting.
 * @returns {object[]} Button contexts for the `rcSeg` partial.
 */
function cardButtons(combatant, members, active) {
  const mode = initiativeMode();
  const canRoll = combatant.isOwner && combatant.initiative == null && mode === 'standard';
  const buttons = [];
  if (canRoll) buttons.push({ action: 'rollInitiative', icon: 'fa-dice-d20', label: 'COMBAT.InitiativeRoll', cta: !active, cssClass: 'rc-seg-pulse' });
  if (canClaim(combatant)) {
    const [label, short] = combatant.isOwner ? ['ROLLCALL.Dock.TakeTurn', 'ROLLCALL.Dock.TakeShort'] : ['ROLLCALL.Dock.GiveTurn', 'ROLLCALL.Dock.GiveShort'];
    buttons.push({ action: 'takeTurn', icon: 'fa-hand', label, short, cta: true, text: true });
  }
  if (active && combatant.isOwner) {
    if (mode === 'side') buttons.push(doneButton(members));
    else
      buttons.push({
        action: 'endTurn',
        icon: 'fa-forward-step',
        label: 'COMBAT.TurnEnd',
        short: 'ROLLCALL.Dock.EndShort',
        tooltip: members.length > 1 && mode === 'standard' ? 'ROLLCALL.Dock.EndTurnStack' : null,
        cta: true,
        text: true
      });
  }
  if (game.user.isGM && canNudge(combatant)) buttons.push({ action: 'nudge', icon: 'fa-bell', label: 'ROLLCALL.Nudge.Action' });
  if (combatant.sceneId === canvas.scene?.id && game.user.hasPermission('PING_CANVAS')) buttons.push({ action: 'ping', icon: 'fa-bullseye', label: 'COMBATANT.Ping' });
  if (!active && !canRoll && combatant.token) buttons.push({ action: 'pan', icon: 'fa-magnifying-glass-location', label: 'COMBATANT.PanTo' });
  if (game.user.isGM) buttons.push({ icon: 'fa-ellipsis-vertical', label: 'ROLLCALL.Dock.More', cssClass: 'rc-more', combatantId: combatant.id });
  return buttons;
}

/**
 * Whether the dock keeps join order because the combat is being set up in join order.
 * @param {Combat} combat The viewed combat.
 * @returns {boolean} Whether the order is frozen.
 */
function isFrozen(combat) {
  return !combat.started && game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_SETUP_ORDER) === 'joined';
}

/**
 * Distance the combatant's token moved this turn against its speed for the current movement action.
 * @param {Combatant} combatant The active combatant.
 * @param {object} adapter The system adapter.
 * @returns {{used: number, label: string}|null} Readout against speed. Null when off or tokenless.
 */
function movementReadout(combatant, adapter) {
  const token = combatant.token;
  if (!token || !game.settings.get(MODULE.ID, MODULE.SETTINGS.MOVEMENT_USED)) return null;
  const used = Math.round(token.movementHistory.reduce((total, waypoint) => total + (Number.isFinite(waypoint.cost) ? waypoint.cost : 0), 0) * 10) / 10;
  const speed = adapter.movementSpeed(token.actor, token.movementAction);
  const units = speed?.units ?? canvas.grid?.units ?? '';
  const label = speed ? _loc('ROLLCALL.Dock.Movement', { used, speed: speed.value, units }) : _loc('ROLLCALL.Dock.MovementOnly', { used, units });
  return { used, label };
}

/**
 * A combatant's group name, worked out once per group per render.
 * @param {Combatant} combatant The combatant.
 * @param {object} adapter The system adapter.
 * @param {Map<string, string|null>} groupLabels Names worked out so far, keyed by group key.
 * @returns {string|null} Group name, or null when ungrouped.
 */
function groupLabel(combatant, adapter, groupLabels) {
  const key = adapter.groupKey(combatant);
  if (!key) return null;
  if (!groupLabels.has(key)) groupLabels.set(key, adapter.groupLabel(combatant));
  return groupLabels.get(key);
}

/**
 * Where a combatant stands in the current round.
 * @param {Combat} combat The viewed combat.
 * @param {Combatant} combatant The combatant.
 * @param {Map<Combatant, number>} indexes Each combatant's position in the dock order.
 * @returns {{active: boolean, acted: boolean, onDeck: boolean}} Acting now, already acted this round, or next.
 */
function turnState(combat, combatant, indexes) {
  const index = indexes.get(combatant) ?? -1;
  const mode = initiativeMode();
  if (mode === 'side') {
    const active = sideActive(combatant);
    return { active, acted: active && !!combatant.getFlag(MODULE.ID, MODULE.FLAGS.DONE), onDeck: false };
  }
  const standard = mode === 'standard';
  const picking = !standard && !!pickLabel(combat);
  const turn = actingIndex(combat, indexes);
  const current = combat.started && index === turn;
  const active = current && !picking;
  return {
    active,
    acted: combat.started && (index < (turn ?? 0) || (current && picking)),
    onDeck: standard && combat.started && combat.turn != null && !current && upNext(combat) === combatant && !initiativeRolling(combat)
  };
}

/**
 * Mini portraits for a stacked card.
 * @param {Combat} combat The viewed combat.
 * @param {Combatant[]} members The card's combatants.
 * @param {Combatant} face The member the card shows.
 * @param {Map<Combatant, number>} indexes Each combatant's position in the dock order.
 * @returns {{count: number|null, minis: object[], before: object|null, after: object|null}} Stack context.
 */
function prepareStack(combat, members, face, indexes) {
  const adapter = getAdapter();
  const grouped = !!stackGroupKey(members);
  const listed = members.filter((member) => grouped || member !== face);
  let start = 0;
  let end = listed.length;
  if (listed.length > MAX_MINIS) {
    start = Math.clamp(listed.indexOf(face) - 1, 0, listed.length - (MAX_MINIS - 2));
    end = start + MAX_MINIS - 2;
    if (start === 0) end = MAX_MINIS - 1;
    else if (end === listed.length) start = listed.length - (MAX_MINIS - 1);
  }
  const folded = (list) => (list.length ? { count: list.length, names: list.map((member) => displayName(game.user, member)).join(', ') } : null);
  const minis = listed.slice(start, end).map((member) => ({
    id: member.id,
    img: combatantArt(member),
    obscured: !canSee(game.user, member, 'name'),
    name: displayName(game.user, member),
    ...turnState(combat, member, indexes),
    defeated: adapter.isDefeated(member)
  }));
  return { count: grouped ? members.length : null, minis, before: folded(listed.slice(0, start)), after: folded(listed.slice(end)) };
}

/**
 * A stack's combined health: total current over total max of its members.
 * @param {Combatant[]} members The stack's combatants.
 * @param {object} adapter The system adapter.
 * @returns {number|null} Fraction, or null when no member has health.
 */
function stackHealth(members, adapter) {
  const pools = members.map((member) => adapter.healthPool(member.actor)).filter(Boolean);
  const max = pools.reduce((sum, pool) => sum + pool.max, 0);
  return max ? pools.reduce((sum, pool) => sum + pool.value, 0) / max : null;
}

/**
 * Legendary action pips for the GM and the actor's owners.
 * @param {Combatant} combatant The combatant.
 * @param {boolean} ready Whether to pulse the pips: another creature's turn is running and the reminder is on.
 * @returns {{pips: boolean[], ready: boolean, label: string}|null} Pips, true for each action left, or null when hidden or none.
 */
function legendaryPips(combatant, ready) {
  if (!combatant.actor?.isOwner) return null;
  const counts = getAdapter().legendaryActions(combatant.actor);
  if (!counts) return null;
  return {
    pips: Array.from({ length: counts.max }, (_, index) => index < counts.value),
    ready: ready && counts.value > 0,
    label: _loc('ROLLCALL.Legendary.Label', { value: counts.value, max: counts.max })
  };
}

/**
 * Effects shown on a card, matching the core tracker's icon rules.
 * @param {Combatant} combatant The combatant.
 * @returns {{img: string, name: string}[]} Effect icons.
 */
function effectIcons(combatant) {
  const SHOW_ICON = CONST.ACTIVE_EFFECT_SHOW_ICON;
  return (combatant.actor?.appliedEffects ?? [])
    .filter((effect) => !effect.statuses.has(CONFIG.specialStatusEffects.DEFEATED) && (effect.showIcon === SHOW_ICON.ALWAYS || (effect.showIcon === SHOW_ICON.CONDITIONAL && effect.isTemporary)))
    .map(({ img, name }) => ({ img, name }));
}
