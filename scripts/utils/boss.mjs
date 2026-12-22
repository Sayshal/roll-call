import { MODULE } from '../constants.mjs';
import { combatantFor } from './combat.mjs';
import { isAlly } from './sides.mjs';

/**
 * Whether the GM marked a combatant as a boss.
 * @param {Combatant|null|undefined} combatant The combatant.
 * @returns {boolean} Whether it is a boss.
 */
export function isBoss(combatant) {
  return !!combatant?.getFlag(MODULE.ID, MODULE.FLAGS.BOSS);
}

/** @type {boolean} Whether the menu entries are in place. */
let registered = false;

/** Add the GM's Mark as Boss and Unmark entries to combatant menus. */
export function registerBossEntries() {
  if (registered) return;
  registered = true;
  Hooks.on('getCombatTrackerContextOptions', (tracker, entries) => {
    const entry = (label, boss) => ({
      label,
      icon: 'fa-solid fa-crown',
      visible: (target) => {
        const combatant = combatantFor(target, tracker.viewed);
        return game.user.isGM && !!combatant && !isAlly(combatant) && isBoss(combatant) !== boss;
      },
      onClick: (_event, target) => combatantFor(target, tracker.viewed).setFlag(MODULE.ID, MODULE.FLAGS.BOSS, boss)
    });
    entries.push(entry('ROLLCALL.Vs.MarkBoss', true), entry('ROLLCALL.Vs.UnmarkBoss', false));
  });
}
