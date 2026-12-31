import { combatantFor } from './combat.mjs';

/**
 * Pan the canvas to a combatant's token.
 * @param {Combatant} combatant The combatant.
 * @returns {Promise|void} Pan animation.
 */
export function panToCombatant(combatant) {
  return ui.combat._onPanToCombatant(combatant);
}

/**
 * Pan to a clicked combatant the user does not own, where core would drop the user's own selection.
 * @param {PointerEvent} event The triggering event.
 * @param {Combatant|undefined} combatant The combatant.
 * @returns {boolean} Whether the click was handled.
 */
export function panToUnowned(event, combatant) {
  if (event.type === 'dblclick' || !combatant?.token || combatant.isOwner || event.target.closest('button, input')) return false;
  panToCombatant(combatant);
  return true;
}

/**
 * Control and pan to a combatant's token on click, or open its sheet on double-click. One the user does not own is only panned to.
 * @param {PointerEvent} event The triggering event.
 * @param {HTMLElement} target Element carrying `data-combatant-id`.
 * @returns {void}
 */
export function activateCombatant(event, target) {
  if (!panToUnowned(event, combatantFor(target))) ui.combat._onCombatantMouseDown(event, target);
}

/**
 * Ping a combatant's token.
 * @param {Combatant} combatant The combatant.
 * @returns {Promise|void} Ping result.
 */
export function pingCombatant(combatant) {
  return ui.combat._onPingCombatant(combatant);
}

/**
 * Play a sound from the client's combat sound theme.
 * @param {Combat} combat The combat.
 * @param {string} announcement `startEncounter`, `nextUp` or `yourTurn`.
 */
export function playCombatSound(combat, announcement) {
  combat._playCombatSound(announcement);
}

/**
 * Toggle a combatant's defeated state, and its defeated status effect when the token exists or the actor is linked.
 * @param {Combatant} combatant The combatant.
 * @returns {Promise<void>} Resolves after both updates.
 */
export async function toggleDefeated(combatant) {
  const isDefeated = !combatant.isDefeated;
  await combatant.update({ defeated: isDefeated });
  const actor = combatant.token || combatant.actor?.prototypeToken.actorLink ? combatant.actor : null;
  await actor?.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { overlay: true, active: isDefeated });
}

/**
 * Toggle a combatant's hidden state.
 * @param {Combatant} combatant The combatant.
 * @returns {Promise<Combatant>} The updated combatant.
 */
function toggleHidden(combatant) {
  return ui.combat._onToggleHidden(combatant);
}

/**
 * Make a combatant the current turn in the same round, with the options core's own turn steps pass.
 * @param {Combatant} combatant The combatant.
 * @returns {Promise<Combat>} The updated combat.
 */
function setCurrentTurn(combatant) {
  const combat = combatant.combat;
  const turn = combat.turns.indexOf(combatant);
  const delta = combat.getTimeDelta(combat.round, combat.turn, combat.round, turn);
  return combat.update({ turn }, { direction: Math.sign(turn - combat.turn), worldTime: { delta } });
}

/**
 * Target or untarget combatants' tokens for this user.
 * @param {Combatant[]} combatants The combatants; all are targeted when the first is not.
 * @param {boolean} additive Keep existing targets when targeting.
 */
function toggleTargets(combatants, additive) {
  const tokens = combatants.map((combatant) => combatant.token?.object).filter((token) => token?.isVisible);
  const state = !tokens[0]?.isTargeted;
  tokens.forEach((token, index) => token.setTarget(state, { releaseOthers: state && !additive && index === 0 }));
}

/**
 * Add a GM button to the token tools. Call at init.
 * @param {string} name Tool name.
 * @param {string} title Label key.
 * @param {string} icon Font Awesome classes.
 * @param {Function} onChange Runs on click.
 */
export function addTokenTool(name, title, icon, onChange) {
  Hooks.on('getSceneControlButtons', ({ tokens }) => {
    if (!tokens) return;
    tokens.tools[name] = { name, title, icon, onChange, order: Object.keys(tokens.tools).length + 1, button: true, visible: game.user.isGM };
  });
}

/**
 * Whether a menu target's token is on the viewed scene and visible to this user.
 * @param {HTMLElement} target Element carrying `data-combatant-id`.
 * @returns {boolean} Whether it can be targeted.
 */
function targetable(target) {
  const token = combatantFor(target)?.token;
  return token?.parent === canvas.scene && !!token.object?.isVisible;
}

/**
 * Combatant context menu shared by the dock and the combat tab.
 * @param {function(Combatant): Combatant[]|undefined} stackOf The stack a combatant is shown in.
 * @returns {object[]} Context menu entries.
 */
export function rollCallContextOptions(stackOf) {
  const entries = ui.combat._getEntryContextOptions();
  const remove = entries.pop();
  const core = entries.length;
  Hooks.callAll('getCombatTrackerContextOptions', ui.combat, entries);
  const flip = (label, icon, key, on, change) => ({
    label,
    icon: `fa-solid ${icon}`,
    visible: (target) => game.user.isGM && !!combatantFor(target)?.[key] === on,
    onClick: (_event, target) => change(combatantFor(target))
  });
  const state = [
    flip('COMBATANT.MarkDefeated', 'fa-skull', 'isDefeated', false, toggleDefeated),
    flip('COMBATANT.UnmarkDefeated', 'fa-heart-pulse', 'isDefeated', true, toggleDefeated),
    flip('COMBATANT.Hide', 'fa-eye-slash', 'hidden', false, toggleHidden),
    flip('COMBATANT.Show', 'fa-eye', 'hidden', true, toggleHidden)
  ];
  const play = [
    {
      label: 'ROLLCALL.Context.SetCurrentTurn',
      icon: 'fa-solid fa-play',
      visible: (target) => {
        const combatant = combatantFor(target);
        return game.user.isGM && !!combatant?.combat.started && combatant !== combatant.combat.combatant;
      },
      onClick: (_event, target) => setCurrentTurn(combatantFor(target))
    },
    {
      label: 'ROLLCALL.Context.Target',
      icon: 'fa-solid fa-bullseye',
      visible: (target) => targetable(target) && !combatantFor(target).token.object.isTargeted,
      onClick: (event, target) => {
        const combatant = combatantFor(target);
        const members = stackOf(combatant) ?? [combatant];
        toggleTargets(event.shiftKey ? [combatant, ...members.filter((member) => member !== combatant)] : [combatant], event.shiftKey);
      }
    },
    {
      label: 'ROLLCALL.Context.Untarget',
      icon: 'fa-solid fa-xmark',
      visible: (target) => targetable(target) && combatantFor(target).token.object.isTargeted,
      onClick: (_event, target) => toggleTargets([combatantFor(target)], true)
    }
  ];
  return [
    ...[...entries.slice(0, core), ...state, remove].map((entry) => ({ ...entry, group: 'core' })),
    ...play.map((entry) => ({ ...entry, group: 'play' })),
    ...entries.slice(core).map((entry) => ({ ...entry, group: 'features' }))
  ];
}
