import { MODULE } from '../constants.mjs';
import { controlsCombatant } from '../utils/combat.mjs';
import { onSettingChange, suiteEnabled } from '../utils/settings.mjs';

/** Small changes to core's combat handling. */
export class CombatTweaks {
  /** Hook each change whose suite and setting are on. */
  static register() {
    CombatTweaks.#toggleSidebarTab();
    onSettingChange([MODULE.SETTINGS.FOCUS_ENABLED, MODULE.SETTINGS.HIDE_COMBAT_TAB], CombatTweaks.#onSidebarSetting);
    if (suiteEnabled(MODULE.SUITES.DOCK)) Hooks.on('renderCombatTrackerConfig', CombatTweaks.#addCoreNotice);
    if (suiteEnabled(MODULE.SUITES.REMINDERS)) {
      Hooks.on('combatTurnChange', (combat, prior) => combat.active && CombatTweaks.#clearTargetsFor(combat.combatants.get(prior.combatantId)));
      Hooks.on('deleteCombat', (combat) => combat.active && CombatTweaks.#clearTargetsFor(combat.combatants.get(combat.current.combatantId)));
    }
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER)) return;
    Hooks.on('renderTokenHUD', CombatTweaks.#lockHud);
    if (game.settings.get(MODULE.ID, MODULE.SETTINGS.LINK_SCENE)) Hooks.on('combatStart', CombatTweaks.#linkScene);
    Hooks.on('updateToken', CombatTweaks.#syncHidden);
  }

  /**
   * Hide the core sidebar's combat tab while Focus Mode is on and asks for it.
   * @returns {boolean} Whether the tab is hidden.
   */
  static #toggleSidebarTab() {
    const hide = game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_ENABLED) && game.settings.get(MODULE.ID, MODULE.SETTINGS.HIDE_COMBAT_TAB);
    return document.body.classList.toggle('rc-hide-combat-tab', hide);
  }

  /** Re-apply the hidden combat tab when a setting changes, leaving the tab if it is open. */
  static #onSidebarSetting() {
    if (CombatTweaks.#toggleSidebarTab() && ui.sidebar.tabGroups.primary === 'combat') ui.sidebar.changeTab('chat', 'primary');
  }

  /**
   * Tell the reader of core's combat tracker dialog that Roll Call's dock follows these settings.
   * @param {foundry.applications.apps.CombatTrackerConfig} _app The dialog.
   * @param {HTMLElement} element Its rendered element.
   */
  static #addCoreNotice(_app, element) {
    const notice = document.createElement('p');
    notice.className = 'notification info';
    notice.textContent = _loc('ROLLCALL.CoreConfig.Notice');
    element.querySelector('[data-application-part="body"]')?.prepend(notice);
  }

  /**
   * Clear this user's targets when they control the combatant whose turn ended.
   * @param {Combatant|undefined} combatant The combatant whose turn ended.
   */
  static #clearTargetsFor(combatant) {
    if (!combatant || !game.settings.get(MODULE.ID, MODULE.SETTINGS.CLEAR_TARGETS) || !game.user.targets.size) return;
    if (controlsCombatant(game.user, combatant)) canvas.tokens?.setTargets([], { mode: 'replace' });
  }

  /**
   * Lock the combat button for a token already in a started encounter.
   * @param {foundry.applications.hud.TokenHUD} hud The Token HUD.
   * @param {HTMLElement} html The HUD element.
   */
  static #lockHud(hud, html) {
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.LOCK_HUD_REMOVAL) || !hud.document.combatant?.combat?.started) return;
    const button = html.querySelector('[data-action="combat"]');
    if (!button) return;
    if (!game.user.isGM) {
      button.remove();
      return;
    }
    button.classList.add('rc-hud-locked');
    button.setAttribute('aria-disabled', 'true');
    button.dataset.tooltip = _loc('ROLLCALL.HudLock.Tooltip');
    button.insertAdjacentHTML('beforeend', '<i class="fa-solid fa-lock rc-hud-lock" aria-hidden="true"></i>');
    button.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true }
    );
  }

  /**
   * Link an unlinked combat to the viewed scene on start.
   * @param {Combat} combat The starting combat.
   * @param {object} updateData The start update, extended in place.
   */
  static #linkScene(combat, updateData) {
    const scene = canvas.scene;
    if (combat.scene || !scene || combat.combatants.some((combatant) => combatant.sceneId && combatant.sceneId !== scene.id)) return;
    updateData.scene = scene.id;
  }

  /**
   * Match the hidden state of the token's combatants. Primary GM only.
   * @param {TokenDocument} token The updated token.
   * @param {object} changes The changes.
   */
  static #syncHidden(token, changes) {
    if (!('hidden' in changes) || !ATLAS.isPrimaryGM) return;
    for (const combat of game.combats) {
      const updates = combat.combatants
        .filter((combatant) => combatant.token === token && combatant.hidden !== token.hidden && !combatant.getFlag(MODULE.ID, MODULE.FLAGS.AUTO_HIDDEN))
        .map((combatant) => ({ _id: combatant.id, hidden: token.hidden }));
      if (updates.length) combat.updateEmbeddedDocuments('Combatant', updates);
    }
  }
}
