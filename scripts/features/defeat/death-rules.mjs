import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { announce } from '../../utils/announce.mjs';
import { fightingCombatants, initiativeMode, movedForward } from '../../utils/combat.mjs';
import { registerHealthWatcher } from '../../utils/health.mjs';
import { deathSavesHidden } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { sideActive } from '../../utils/sides.mjs';
import { Requests } from '../roll-bar/requests.mjs';

/** House rules on dying, and the death save prompt. */
export class DeathRules {
  /** @type {object|null} ATLAS relay for sending massive damage to the primary GM. */
  static #relay = null;

  /**
   * Hook the rules the world has on.
   * @param {object} atlas The module's ATLAS relay.
   */
  static register(atlas) {
    if (suiteEnabled(MODULE.SUITES.ROLL_BAR)) Hooks.on('combatTurnChange', DeathRules.#onTurnChange);
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER)) return;
    DeathRules.#relay = atlas;
    Hooks.on(MODULE.RELAY.MASSIVE, DeathRules.#whisperMassive);
    Hooks.on('createChatMessage', DeathRules.#onCreateMessage);
    Hooks.on('renderChatMessageHTML', DeathRules.#onRenderMessage);
    registerHealthWatcher();
    Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, DeathRules.#onHealthChange);
  }

  /** Hook the system's damage rules once the adapter is known. */
  static hookSystem() {
    if (DeathRules.#relay) getAdapter().onMassiveDamage(DeathRules.#onMassiveDamage);
    if (suiteEnabled(MODULE.SUITES.ROLL_BAR)) getAdapter().onStable(DeathRules.#onStable);
  }

  /**
   * Note on an actor's combatants that it is stable, or clear the note. Runs on the client whose user made the change.
   * @param {Actor} actor The actor.
   * @param {boolean} stable Whether it is stable.
   */
  static #onStable(actor, stable) {
    for (const combatant of fightingCombatants(actor)) {
      if (stable) combatant.setFlag(MODULE.ID, MODULE.FLAGS.STABLE, true);
      else if (combatant.getFlag(MODULE.ID, MODULE.FLAGS.STABLE)) combatant.unsetFlag(MODULE.ID, MODULE.FLAGS.STABLE);
    }
  }

  /**
   * The death save a combatant's turn opens with, if any.
   * @param {Combatant} combatant The combatant whose turn starts.
   * @returns {string|null} The request type.
   */
  static deathSaveFor(combatant) {
    if (!suiteEnabled(MODULE.SUITES.ROLL_BAR) || !game.settings.get(MODULE.ID, MODULE.SETTINGS.DEATH_SAVE_PROMPT)) return null;
    if (!combatant?.hasPlayerOwner || !combatant.token || combatant.getFlag(MODULE.ID, MODULE.FLAGS.STABLE)) return null;
    return getAdapter().dyingType(combatant.actor);
  }

  /**
   * Post the death save notice when a dying player character's turn starts. Primary GM only.
   * @param {Combat} combat The combat.
   * @param {object} prior State before the change.
   * @param {object} current State after the change.
   */
  static #onTurnChange(combat, prior, current) {
    if (!ATLAS.isPrimaryGM || !combat.started || !movedForward(prior, current)) return;
    const starting = initiativeMode() === 'side' ? combat.combatants.filter(sideActive) : [combat.combatant];
    for (const combatant of starting) {
      const type = DeathRules.deathSaveFor(combatant);
      if (!type) continue;
      const whisper = game.users.filter((user) => user.isGM || combatant.actor.testUserPermission(user, 'OWNER')).map((user) => user.id);
      Requests.requestRoll([combatant.token], { types: [type], death: true, whisper, ...(type === 'death' && { dc: 10, showDC: true }) });
    }
  }

  /**
   * Chat notice markup: the outcome in bold, the rule's numbers underneath.
   * @param {string} severity `death` or `down`.
   * @param {string} title The outcome, as plain text.
   * @param {string[]} details Lines under it, as plain text.
   * @returns {string} HTML.
   */
  static #notice(severity, title, details) {
    const { escapeHTML } = foundry.utils;
    const icon = severity === 'death' ? 'fa-skull' : 'fa-heart-crack';
    const lines = details.map((line) => `<span>${escapeHTML(line)}</span>`).join('');
    return `<div class="roll-call rc-chat-notice is-${severity}"><i class="fa-solid ${icon}" aria-hidden="true"></i><div><strong>${escapeHTML(title)}</strong>${lines}</div></div>`;
  }

  /**
   * Post a notice about an actor for everyone, or only for GMs while a token of it is hidden.
   * @param {Actor} actor The actor.
   * @param {string} severity `death` or `down`.
   * @param {string} title The outcome.
   * @param {string[]} details Lines under it.
   */
  static #post(actor, severity, title, details) {
    const hidden = actor.getActiveTokens(false, true).some((token) => token.hidden);
    ChatMessage.create({ content: DeathRules.#notice(severity, title, details), speaker: { alias: MODULE.NAME }, whisper: hidden ? ChatMessage.getWhisperRecipients('GM') : [] });
  }

  /**
   * Whether an actor has a player-owned combatant in a started combat.
   * @param {Actor} actor The actor.
   * @returns {boolean} Whether it is fighting.
   */
  static #inCombat(actor) {
    return fightingCombatants(actor).some((combatant) => combatant.hasPlayerOwner);
  }

  /**
   * Send massive damage to a player character on to the primary GM.
   * @param {Actor} actor The damaged actor.
   * @param {{overflow: number, max: number}} damage Damage beyond 0 and the hit point maximum.
   * @returns {Promise<ChatMessage>|undefined} The whisper, when this client sends it.
   */
  static #onMassiveDamage(actor, { overflow, max }) {
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.MASSIVE_DAMAGE_NOTICE) || !DeathRules.#inCombat(actor)) return;
    if (ATLAS.isPrimaryGM) return DeathRules.#whisperMassive(actor.uuid, overflow, max);
    DeathRules.#relay.broadcast(MODULE.RELAY.MASSIVE, actor.uuid, overflow, max);
  }

  /**
   * Whisper the GMs that a player character took enough damage to die outright. Primary GM only.
   * @param {string} uuid The damaged actor's uuid.
   * @param {number} overflow Damage beyond 0.
   * @param {number} max Hit point maximum.
   * @returns {Promise<ChatMessage>|undefined} The whisper.
   */
  static #whisperMassive(uuid, overflow, max) {
    const actor = ATLAS.isPrimaryGM ? fromUuidSync(uuid) : null;
    if (!actor) return;
    const title = _loc('ROLLCALL.MassiveDamage.Dies', { name: actor.name });
    const buttons = `<div class="roll-call rc-chat-notice-actions rc-footer"><button type="button" class="rc-btn-danger" data-ruling="dies"><i class="fa-solid fa-skull" aria-hidden="true"></i> ${_loc('ROLLCALL.MassiveDamage.RuleDies')}</button><button type="button" class="rc-btn" data-ruling="down"><i class="fa-solid fa-heart-crack" aria-hidden="true"></i> ${_loc('ROLLCALL.MassiveDamage.RuleDown')}</button></div>`;
    return ChatMessage.create({
      speaker: { alias: MODULE.NAME },
      content: DeathRules.#notice('death', title, [_loc('ROLLCALL.MassiveDamage.Detail', { overflow, max })]) + buttons,
      whisper: ChatMessage.getWhisperRecipients('GM'),
      flags: { [MODULE.ID]: { [MODULE.FLAGS.MASSIVE]: title, [MODULE.FLAGS.MASSIVE_ACTOR]: uuid } }
    });
  }

  /**
   * Wire the GM's ruling buttons on an open massive damage whisper; hide them once ruled.
   * @param {ChatMessage} message The rendered message.
   * @param {HTMLElement} html The message element.
   * @returns {void}
   */
  static #onRenderMessage(message, html) {
    const actions = message.getFlag(MODULE.ID, MODULE.FLAGS.MASSIVE) && html.querySelector('.rc-chat-notice-actions');
    if (!actions) return;
    if (!game.user.isGM || message.getFlag(MODULE.ID, MODULE.FLAGS.MASSIVE_RULING)) return actions.remove();
    actions.addEventListener('click', (event) => {
      const ruling = event.target.closest('[data-ruling]')?.dataset.ruling;
      if (ruling) DeathRules.#rule(message, ruling);
    });
  }

  /**
   * Settle a massive damage whisper: the character dies, with a public notice and the dead status, or is only down.
   * @param {ChatMessage} message The whisper.
   * @param {string} ruling `dies` or `down`.
   * @returns {Promise<void>}
   */
  static async #rule(message, ruling) {
    const actor = fromUuidSync(message.getFlag(MODULE.ID, MODULE.FLAGS.MASSIVE_ACTOR));
    await message.setFlag(MODULE.ID, MODULE.FLAGS.MASSIVE_RULING, ruling);
    if (!actor) return;
    if (ruling === 'down') return DeathRules.#postDown(actor);
    await actor.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { active: true, overlay: true });
    DeathRules.#post(actor, 'death', _loc('ROLLCALL.MassiveDamage.Died', { name: actor.name }), [_loc('ROLLCALL.MassiveDamage.Title')]);
  }

  /**
   * Show GMs a notice for a massive damage whisper.
   * @param {ChatMessage} message The new message.
   */
  static #onCreateMessage(message) {
    if (!game.user.isGM || !message.getFlag(MODULE.ID, MODULE.FLAGS.MASSIVE)) return;
    const actor = fromUuidSync(message.getFlag(MODULE.ID, MODULE.FLAGS.MASSIVE_ACTOR));
    announce({ variant: 'massive', title: _loc('ROLLCALL.MassiveDamage.Title'), name: actor?.name, img: actor?.img, icon: 'fa-skull' });
  }

  /**
   * Post that a player character in an encounter is down.
   * @param {Actor} actor The actor.
   * @param {{before: {value: number}, after: {value: number}, massive: boolean}} change The health change.
   */
  static #onHealthChange(actor, { before, after, massive }) {
    if (!ATLAS.isPrimaryGM || before.value <= 0 || after.value > 0 || !DeathRules.#inCombat(actor)) return;
    if (massive && game.settings.get(MODULE.ID, MODULE.SETTINGS.MASSIVE_DAMAGE_NOTICE)) return;
    DeathRules.#postDown(actor);
  }

  /**
   * Post the down notice and add exhaustion, as the house rules ask.
   * @param {Actor} actor The actor.
   */
  static async #postDown(actor) {
    const prompt = game.settings.get(MODULE.ID, MODULE.SETTINGS.DEATH_SAVE_PROMPT) && suiteEnabled(MODULE.SUITES.ROLL_BAR) && getAdapter().dyingType(actor);
    const level = game.settings.get(MODULE.ID, MODULE.SETTINGS.EXHAUSTION_ON_DROP) ? await getAdapter().addExhaustion(actor, 1) : null;
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.DOWN_NOTICE) && level == null) return;
    const details = [
      prompt && _loc(prompt === 'recovery' ? 'ROLLCALL.DeathSaves.RecoveryOnTurn' : 'ROLLCALL.DeathSaves.StartOnTurn'),
      level != null && _loc('ROLLCALL.Exhaustion.Gains', { level })
    ].filter(Boolean);
    const name = fightingCombatants(actor).find((combatant) => combatant.token)?.token.name ?? actor.name;
    DeathRules.#post(actor, 'down', _loc('ROLLCALL.DeathSaves.IsDown', { name }), details);
  }
}

/** Forces every death save, however it was started, to post with the world's chosen message mode. */
export class DeathSaves {
  /** Watch death save rolls, their window and new chat messages while the Privacy suite is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.PRIVACY)) return;
    Hooks.on('preCreateChatMessage', DeathSaves.#onPreCreate);
    Hooks.on('dnd5e.preRollDeathSaveV2', DeathSaves.#onPreRoll);
    Hooks.on('renderRollConfigurationDialog', DeathSaves.#onRenderDialog);
    Hooks.on('renderActorSheetV2', DeathSaves.#onRenderSheet);
  }

  /**
   * Hide the saves and fails on a player's own sheet when death saves are rolled blind.
   * @param {foundry.applications.api.ApplicationV2} _sheet The actor sheet.
   * @param {HTMLElement} element Its element.
   */
  static #onRenderSheet(_sheet, element) {
    const selector = getAdapter().deathTallySelector;
    if (selector && deathSavesHidden()) for (const tally of element.querySelectorAll(selector)) tally.remove();
  }

  /**
   * Open the system's roll window on the forced mode. Request cards bring their own.
   * @param {object} _config The roll configuration.
   * @param {object} _dialog The dialog configuration.
   * @param {object} message The message configuration.
   */
  static #onPreRoll(_config, _dialog, message) {
    if (message.create !== false) message.rollMode = game.settings.get(MODULE.ID, MODULE.SETTINGS.DEATH_SAVE_MODE);
  }

  /**
   * Lock the roll window's mode for a death save.
   * @param {foundry.applications.api.ApplicationV2} app The roll window.
   * @param {HTMLElement} element Its element.
   */
  static #onRenderDialog(app, element) {
    const select = app.config?.saveType === 'death' && element.querySelector('[name="rollMode"]');
    if (select) select.disabled = true;
  }

  /**
   * Apply the forced mode to a death save message before it is created, in place of the roller's own mode.
   * @param {ChatMessage} message The pending message.
   */
  static #onPreCreate(message) {
    if (!getAdapter().isDeathSave(message)) return;
    message.updateSource({ whisper: [] });
    message.applyMode(game.settings.get(MODULE.ID, MODULE.SETTINGS.DEATH_SAVE_MODE));
  }
}
