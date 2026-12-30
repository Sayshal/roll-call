import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { holdAnnouncements } from '../utils/announce.mjs';
import { isBoss, registerBossEntries } from '../utils/boss.mjs';
import { combatantArt } from '../utils/card-data.mjs';
import { initiativeMode, isEvent } from '../utils/combat.mjs';
import { canSee, displayName } from '../utils/privacy.mjs';
import { suiteEnabled } from '../utils/settings.mjs';
import { combatantSide, sideName } from '../utils/sides.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Full-screen allies-versus-enemies intro when combat starts. */
export class VsScreen extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {number} Milliseconds the screen stays up before closing itself. */
  static #DURATION = 6500;

  /** @type {number} Most bosses given a big card; the rest join the fan. */
  static #MAX_BOSSES = 6;

  /** @type {number} Narrowest a fanned card may get, in rem, before the rest fold into one "more" card. */
  static #MIN_CARD = 5;

  /** @type {object|null} ATLAS registration handle used to replay the screen on every client. */
  static #relay = null;

  /** @type {string|null} Id of the combat being shown. */
  #combatId = null;

  /** @type {number|null} Timeout id of the automatic close. */
  #timer = null;

  /** @type {Function|null} Lets the announcements held behind the screen through. */
  #release = null;

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-vs`,
    classes: ['roll-call', 'rc-vs'],
    window: { frame: false, positioned: false },
    actions: { dismiss: VsScreen.#onDismiss }
  };

  /** @inheritdoc */
  static PARTS = { screen: { template: MODULE.TEMPLATES.VS } };

  /**
   * Create the screen and show it on combat start and on relayed replays, when the feature is enabled.
   * @param {object} atlas ATLAS registration handle.
   */
  static register(atlas) {
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER) || !game.settings.get(MODULE.ID, MODULE.SETTINGS.VS_SCREEN)) return;
    VsScreen.#relay = atlas;
    const screen = new this();
    registerBossEntries();
    Hooks.on('combatTurnChange', (combat, prior, current) => prior.round === 0 && current.round === 1 && screen.#show(combat.id));
    Hooks.on(MODULE.RELAY.VS, (combatId) => screen.#show(combatId));
  }

  /**
   * Show the screen for a combat on every client, the GM's included.
   * @param {Combat} combat The combat to show.
   */
  static replay(combat) {
    if (!VsScreen.#relay || !combat) return;
    Hooks.callAll(MODULE.RELAY.VS, combat.id);
    VsScreen.#relay.broadcast(MODULE.RELAY.VS, combat.id);
  }

  /**
   * Render the screen for a combat with at least one combatant this user may see, and schedule its close.
   * @param {string} combatId Combat id.
   */
  #show(combatId) {
    if (!game.combats.get(combatId)?.turns.some((combatant) => combatant.visible)) return;
    this.#combatId = combatId;
    this.#release ??= holdAnnouncements();
    clearTimeout(this.#timer);
    this.element?.classList.remove('is-leaving');
    this.render({ force: true });
    this.#timer = setTimeout(() => this.#leave(), VsScreen.#DURATION);
  }

  /** @inheritdoc */
  _onClose(options) {
    super._onClose(options);
    this.#release?.();
    this.#release = null;
  }

  /** Fade out, then close. */
  #leave() {
    clearTimeout(this.#timer);
    if (!this.rendered) return;
    this.element.classList.add('is-leaving');
    this.#timer = setTimeout(() => this.close({ animate: false }), 300);
  }

  /** @inheritdoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const stacks = { allies: [], enemies: [] };
    const grouped = new Map();
    const adapter = getAdapter();
    const combatants = game.combats.get(this.#combatId)?.turns.filter((member) => member.visible && !isEvent(member)) ?? [];
    for (const combatant of combatants) {
      const side = combatantSide(combatant);
      const boss = side === 'enemies' && isBoss(combatant);
      const key = boss ? null : adapter.groupKey(combatant);
      if (key && grouped.has(key)) {
        const stack = grouped.get(key);
        stack.count++;
        stack.hidden &&= combatant.hidden;
        continue;
      }
      const stack = { combatant, boss, count: 1, hidden: combatant.hidden };
      if (key) grouped.set(key, stack);
      stacks[side].push(stack);
    }
    context.sides = Object.entries(stacks).map(([side, members]) => this.#prepareSide(side, members));
    return context;
  }

  /**
   * One side's bosses and its other cards split into even fanned rows, numbered in the order they are dealt.
   * @param {string} side `allies` or `enemies`.
   * @param {{combatant: Combatant, boss: boolean, count: number, hidden: boolean}[]} stacks Cards in turn order.
   * @returns {object} Side context.
   */
  #prepareSide(side, stacks) {
    const adapter = getAdapter();
    const standard = initiativeMode() === 'standard';
    const lead = stacks.filter((stack) => stack.boss).slice(0, VsScreen.#MAX_BOSSES);
    const all = [...lead, ...stacks.filter((stack) => !lead.includes(stack))];
    const { shown, size } = VsScreen.#fan(all.length - lead.length, lead.length > 0);
    const folded = all.splice(lead.length + shown);
    const cards = all.map(({ combatant, count, hidden }, index) => ({
      count,
      hidden,
      index,
      name: displayName(game.user, combatant, { numbered: count === 1 }),
      img: canSee(game.user, combatant, 'name') ? combatantArt(combatant) : null,
      initiative: standard && canSee(game.user, combatant, 'initiative') ? (adapter.initiativeLabel(combatant) ?? null) : null
    }));
    const more = folded.reduce((sum, stack) => sum + stack.count, 0);
    if (more) cards.push({ more, count: 1, index: cards.length, name: _loc('ROLLCALL.Vs.More'), initiative: null });
    const bosses = cards.slice(0, lead.length);
    const hand = cards.slice(lead.length);
    const rows = Array.from({ length: Math.ceil(hand.length / size) }, (_, row) => hand.slice(row * size, (row + 1) * size));
    return { side, name: sideName(side), total: cards.length, bosses, rows, size };
  }

  /**
   * How many cards fit a side's fan, and how many go in a row.
   * Mirrors the card widths in `vs.css`.
   * @param {number} count Cards to fan.
   * @param {boolean} boss Whether a boss card sits above them.
   * @returns {{shown: number, size: number}} Cards to show, leaving room for the "more" card when some don't fit, and cards per row.
   */
  static #fan(count, boss) {
    const { innerWidth, innerHeight } = window;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const cap = boss ? 9 * rem : Math.min(16 * rem, innerHeight * 0.21);
    for (let total = count; total > 0; total--) {
      const options = Array.fromRange(Math.min(total, 5), 1).map((rows) => {
        const size = Math.ceil(total / rows);
        const height = boss ? (19 + 6 * rows) / (1.75 * rows) : 72 / (1.9 * rows);
        return { size, width: Math.min(cap, (innerWidth * 0.38) / (1 + 0.64 * (size - 1)), (innerHeight * height) / 100) };
      });
      const widest = Math.max(...options.map((option) => option.width));
      if (widest < VsScreen.#MIN_CARD * rem && total > 1) continue;
      const { size } = options.find((option) => option.width >= widest * 0.85);
      return { shown: total < count ? total - 1 : total, size };
    }
    return { shown: 0, size: 1 };
  }

  /**
   * Close the screen on click.
   * @this {VsScreen}
   */
  static #onDismiss() {
    this.#leave();
  }
}
