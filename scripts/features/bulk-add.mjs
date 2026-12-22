import { MODULE } from '../constants.mjs';
import { addTokenTool } from '../utils/core-actions.mjs';
import { suiteEnabled } from '../utils/settings.mjs';

const { DialogV2 } = foundry.applications.api;

/** GM token-layer button that adds many tokens to the viewed combat at once. */
export class BulkAdd {
  /** Add the scene control button when the feature is enabled. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.BULK_ADD)) return;
    addTokenTool('rollCallBulkAdd', 'ROLLCALL.BulkAdd.Title', 'fa-solid fa-people-group', BulkAdd.#prompt);
  }

  /** Ask which dispositions to add, then add every token of them on the scene. */
  static async #prompt() {
    const { createCheckboxInput, createFormGroup } = foundry.applications.fields;
    const dispositions = ['HOSTILE', 'NEUTRAL', 'FRIENDLY'];
    const groups = dispositions.map((key) => createFormGroup({ label: `TOKEN.DISPOSITION.${key}`, localize: true, input: createCheckboxInput({ name: key, value: key === 'HOSTILE' }) }).outerHTML);
    const chosen = await DialogV2.wait({
      window: { title: 'ROLLCALL.BulkAdd.Title', icon: 'fa-solid fa-people-group' },
      classes: ['roll-call'],
      content: `<p>${_loc('ROLLCALL.BulkAdd.Hint')}</p>${groups.join('')}`,
      buttons: [
        {
          action: 'add',
          label: 'ATLAS.Common.Add',
          icon: 'fa-solid fa-plus',
          class: 'rc-btn-primary',
          default: true,
          callback: (_event, button) => dispositions.filter((key) => button.form.elements[key].checked).map((key) => CONST.TOKEN_DISPOSITIONS[key])
        }
      ],
      rejectClose: false
    });
    if (!chosen?.length) return;
    const tokens = canvas.scene.tokens.filter((token) => token.actor && !token.inCombat && chosen.includes(token.disposition));
    if (tokens.length) await TokenDocument.implementation.createCombatants(tokens);
    else ui.notifications.info('ROLLCALL.BulkAdd.None', { localize: true });
  }
}
