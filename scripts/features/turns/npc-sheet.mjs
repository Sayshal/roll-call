import { MODULE } from '../../constants.mjs';
import { announced } from '../../utils/announce.mjs';
import { isEvent } from '../../utils/combat.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';

/** Opens the acting NPC's sheet for every GM at a remembered position, and closes it when the turn ends. */
export class NpcSheet {
  /** @type {string|null} UUID of the actor whose sheet opened for the current turn. */
  static #opened = null;

  /** Hook turn changes, combat end and sheet closing on GM clients. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.REMINDERS)) return;
    Hooks.on('combatTurnChange', NpcSheet.#onTurnChange);
    Hooks.on('deleteCombat', (combat) => combat.active && NpcSheet.#close());
    Hooks.on('updateCombat', (_combat, changes) => changes.active === false && NpcSheet.#close());
    for (const hook of ['closeApplication', 'closeApplicationV2']) Hooks.on(hook, (app) => app.document?.uuid === NpcSheet.#opened && NpcSheet.#remember(app));
  }

  /**
   * Swap the auto-opened sheet for the new combatant's.
   * @param {Combat} combat The combat whose turn changed.
   */
  static async #onTurnChange(combat) {
    if (!game.user.isGM || !combat.active) return;
    NpcSheet.#close();
    const combatant = combat.combatant;
    await new Promise((resolve) => setTimeout(resolve));
    await announced();
    if (combat.combatant !== combatant) return;
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.OPEN_NPC_SHEET) || !combat.active || !combat.started) return;
    if (!combatant?.actor || combatant.hasPlayerOwner || isEvent(combatant)) return;
    const sheet = combatant.actor.sheet;
    if (NpcSheet.#isOpen(sheet)) return;
    const saved = game.settings.get(MODULE.ID, MODULE.SETTINGS.NPC_SHEET_POSITION);
    const position = Object.fromEntries(Object.entries(saved).filter(([, value]) => value != null));
    if (sheet instanceof foundry.applications.api.ApplicationV2) sheet.render({ force: true, position });
    else sheet.render(true, position);
    NpcSheet.#opened = combatant.actor.uuid;
  }

  /**
   * Save where an auto-opened sheet was when it closed, for the next one on this device.
   * @param {foundry.appv1.api.Application|foundry.applications.api.ApplicationV2} sheet The closed sheet.
   */
  static #remember(sheet) {
    NpcSheet.#opened = null;
    const { left, top, width, height } = sheet.position;
    const position = { left, top, width: Number.isFinite(width) ? width : null, height: Number.isFinite(height) ? height : null };
    const saved = game.settings.get(MODULE.ID, MODULE.SETTINGS.NPC_SHEET_POSITION);
    if (!foundry.utils.equals(saved, position)) game.settings.set(MODULE.ID, MODULE.SETTINGS.NPC_SHEET_POSITION, position);
  }

  /**
   * Whether a sheet is open, counting one mid re-render.
   * @param {foundry.appv1.api.Application|foundry.applications.api.ApplicationV2} sheet The sheet.
   * @returns {boolean} Whether it is rendering or rendered.
   */
  static #isOpen(sheet) {
    return (sheet.state ?? sheet._state) > 0;
  }

  /** Close the sheet Roll Call opened, if it is still open. */
  static #close() {
    const sheet = NpcSheet.#opened && fromUuidSync(NpcSheet.#opened)?.sheet;
    NpcSheet.#opened = null;
    if (!sheet || !NpcSheet.#isOpen(sheet)) return;
    NpcSheet.#remember(sheet);
    sheet.close({ force: true });
  }
}
