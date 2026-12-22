import { MODULE } from '../constants.mjs';
import { announce } from './announce.mjs';
import { combatantArt } from './card-data.mjs';
import { combatantFor, onlineOwners } from './combat.mjs';
import { playCombatSound } from './core-actions.mjs';
import { suiteEnabled } from './settings.mjs';

/** @type {object|null} ATLAS registration handle used to relay nudges. */
let relay = null;

/**
 * Listen for nudges, and add the GM's Nudge Player menu entry.
 * @param {object} atlas ATLAS registration handle.
 */
export function registerNudge(atlas) {
  relay = atlas;
  Hooks.on(MODULE.RELAY.NUDGE, onNudge);
  Hooks.on('getCombatTrackerContextOptions', (tracker, entries) =>
    entries.push({
      label: 'ROLLCALL.Nudge.Action',
      icon: 'fa-solid fa-bell',
      visible: (target) => game.user.isGM && canNudge(combatantFor(target, tracker.viewed)),
      onClick: (_event, target) => nudge(combatantFor(target, tracker.viewed))
    })
  );
}

/**
 * Whether a combatant can be nudged.
 * @param {Combatant|undefined} combatant The combatant.
 * @returns {boolean} Whether the nudge applies.
 */
export function canNudge(combatant) {
  return suiteEnabled(MODULE.SUITES.REMINDERS) && !!combatant?.parent.started && combatant.parent.combatant === combatant && combatant.hasPlayerOwner;
}

/**
 * Alert the players who own a combatant that it is their turn: sound, banner, glow and a whisper.
 * @param {Combatant} combatant The combatant whose players are nudged.
 */
export function nudge(combatant) {
  const userIds = combatant.players.map((user) => user.id);
  if (!userIds.length) return;
  relay.broadcast(MODULE.RELAY.NUDGE, combatant.parent.id, combatant.id, userIds);
  ChatMessage.create({ content: _loc('ROLLCALL.Nudge.Whisper', { name: foundry.utils.escapeHTML(combatant.name) }), whisper: userIds });
}

/**
 * Alert an actor's players that a requested roll is waiting on them.
 * @param {Actor} actor The actor that owes the roll.
 * @param {string} type The roll's label.
 */
export function nudgeRoll(actor, type) {
  const userIds = onlineOwners(actor).map((user) => user.id);
  if (!userIds.length) {
    ui.notifications.warn('ROLLCALL.Request.NudgeNobody', { localize: true });
    return;
  }
  relay.broadcast(MODULE.RELAY.NUDGE, null, null, userIds, { name: actor.name, type, img: actor.img });
}

/**
 * Play the nudge for this user when it is one of the targets.
 * @param {string|null} combatId Combat id, or null for a roll nudge.
 * @param {string|null} combatantId Nudged combatant id, or null for a roll nudge.
 * @param {string[]} userIds Target user ids.
 * @param {{name: string, type: string, img: string}} [roll] A roll nudge's actor name, roll label and art.
 */
function onNudge(combatId, combatantId, userIds, roll) {
  if (!userIds.includes(game.user.id)) return;
  if (!combatId) {
    if (game.combat) playCombatSound(game.combat, 'yourTurn');
    announce({ variant: 'nudge', title: _loc('ROLLCALL.Request.NudgeTitle'), name: roll.name, chips: [roll.type], img: roll.img, tag: _loc('ROLLCALL.Nudge.Tag') });
    return;
  }
  const combat = game.combats.get(combatId);
  const combatant = combat?.combatants.get(combatantId);
  if (!combatant) return;
  playCombatSound(combat, 'yourTurn');
  announce({ variant: 'nudge', title: _loc('ROLLCALL.Reminder.YourTurn'), name: combatant.name, img: combatantArt(combatant), tag: _loc('ROLLCALL.Nudge.Tag') });
}
