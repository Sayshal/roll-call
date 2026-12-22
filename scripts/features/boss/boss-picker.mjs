import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { isBoss } from '../../utils/boss.mjs';
import { combatantArt } from '../../utils/card-data.mjs';
import { isEvent } from '../../utils/combat.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { isAlly } from '../../utils/sides.mjs';

const { DialogV2 } = foundry.applications.api;

/** Lets the GM choose which enemies get the Versus screen's big cards when an encounter begins. */
export class BossPicker {
  /** @type {number} Width of a dialog holding the picker. */
  static WIDTH = 480;

  /** @type {number} Most enemies shown as cards; more than this become a dropdown. */
  static #CARDS = 6;

  /**
   * Ask for bosses before an encounter begins.
   * @param {function(Combat): boolean} asksElsewhere Whether another dialog asks instead.
   * @returns {void}
   */
  static patchStart(asksElsewhere) {
    const proto = CONFIG.Combat.documentClass.prototype;
    const start = proto.startCombat;
    proto.startCombat = async function (...args) {
      if (!game.user.isGM || asksElsewhere(this)) return start.apply(this, args);
      const content = await BossPicker.render(this);
      if (!content) return start.apply(this, args);
      const picked = await DialogV2.prompt({
        window: { title: 'ROLLCALL.Initiative.Confirm.Title', icon: 'fa-solid fa-crown' },
        classes: ['roll-call', 'rc-begin'],
        position: { width: BossPicker.WIDTH },
        content,
        ok: { label: 'ROLLCALL.Initiative.Confirm.Start', icon: 'fa-solid fa-play', class: 'rc-btn-primary', callback: (_event, button) => BossPicker.save(this, button.form) },
        rejectClose: false
      });
      if (!picked) return this;
      return start.apply(this, args);
    };
  }

  /**
   * The enemies as checkbox cards, or a dropdown when there are many, strongest first, with current bosses checked.
   * @param {Combat} combat The combat about to begin.
   * @returns {Promise<string>} HTML, empty when the picker is off or there are no enemies.
   */
  static async render(combat) {
    const { VS_SCREEN, BOSS_PICKER } = MODULE.SETTINGS;
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER) || ![VS_SCREEN, BOSS_PICKER].every((key) => game.settings.get(MODULE.ID, key))) return '';
    const stacks = BossPicker.#stacks(combat);
    if (!stacks.length) return '';
    const foes = stacks.map((stack) => {
      const [lead] = stack;
      return {
        id: lead.id,
        name: lead.name,
        img: combatantArt(lead),
        count: stack.length,
        hidden: stack.every((combatant) => combatant.hidden),
        boss: stack.some(isBoss)
      };
    });
    return foundry.applications.handlebars.renderTemplate(MODULE.TEMPLATES.BOSSES, { foes, cards: foes.length <= BossPicker.#CARDS });
  }

  /**
   * Mark the checked enemies, and every member of a checked group, as bosses and the rest as not.
   * @param {Combat} combat The combat.
   * @param {HTMLElement} element Element holding the rendered picker.
   * @returns {Promise<Combatant[]|undefined>} The updated combatants, or nothing when the picker isn't shown.
   */
  static save(combat, element) {
    const select = element.querySelector('.rc-bosses multi-select');
    const choices = [...element.querySelectorAll('.rc-bosses :is(input, option)')].filter((choice) => choice.value);
    if (!choices.length) return Promise.resolve();
    const checked = new Map(choices.map((choice) => [choice.value, select ? select.value.includes(choice.value) : choice.checked]));
    const updates = BossPicker.#stacks(combat).flatMap((stack) => {
      const boss = stack.map((combatant) => checked.get(combatant.id)).find((value) => value !== undefined);
      if (boss === undefined) return [];
      return stack.filter((combatant) => isBoss(combatant) !== boss).map((combatant) => ({ _id: combatant.id, [`flags.${MODULE.ID}.${MODULE.FLAGS.BOSS}`]: boss }));
    });
    return combat.updateEmbeddedDocuments('Combatant', updates);
  }

  /**
   * Enemies stacked by group, ordered by challenge, then by maximum hit points.
   * @param {Combat} combat The combat.
   * @returns {Combatant[][]} Stacks.
   */
  static #stacks(combat) {
    const adapter = getAdapter();
    const foes = combat.combatants.filter((combatant) => !isAlly(combatant) && !isEvent(combatant));
    const challenge = (combatant) => adapter.challenge(combatant.actor) ?? -Infinity;
    const health = (combatant) => adapter.healthValues(combatant.actor)?.max ?? 0;
    const compare = (a, b) => {
      const [first, second] = [challenge(a), challenge(b)];
      return first === second ? health(b) - health(a) : second - first;
    };
    return [...Map.groupBy(foes.sort(compare), (combatant) => adapter.groupKey(combatant) ?? combatant.id).values()];
  }
}
