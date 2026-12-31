import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { announce, playSound } from '../../utils/announce.mjs';
import { isBoss, registerBossEntries } from '../../utils/boss.mjs';
import { combatantArt } from '../../utils/card-data.mjs';
import { registerDefeatWatcher, viewedCombat } from '../../utils/combat.mjs';
import { reducedMotion } from '../../utils/effects.mjs';
import { healthEstimate, registerHealthWatcher } from '../../utils/health.mjs';
import { applyPlacement, dragDock } from '../../utils/placement.mjs';
import { canSee, displayName } from '../../utils/privacy.mjs';
import { cachedSetting, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { Blood } from '../defeat/blood.mjs';
import { RollCallDock } from '../dock/dock.mjs';
import { shatter } from './boss-fall.mjs';
import { BossLiquid } from './boss-liquid.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** A large health bar for the current boss, and its fall notice. */
export class BossBar extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {number} Milliseconds an emptied bar stays up. */
  static #LEAVE_DELAY = 1600;

  /** @type {number} How close to the middle of an edge, as a share of it, a dropped bar centers itself. */
  static #CENTER_SNAP = 0.06;

  /** @type {number} Pixels kept between the bar and the dock or the window's edge. */
  static #GAP = 8;

  /** @type {string} Color of the bar when it is not colored like blood. */
  static #RED = '#c4161c';

  /** @type {Set<Combatant>} Bosses that just fell, whose bars are still emptying. */
  #leaving = new Set();

  /** @type {string[]} Ids of bosses that acted or were hurt, the latest last. */
  #recent = [];

  /** @type {string|null} Id of the boss last drawn. */
  #shown = null;

  /** @type {boolean} Whether a hit brought the next boss to the bar. */
  #struck = false;

  /** @type {BossLiquid} The fill. */
  #liquid = new BossLiquid();

  /** @inheritdoc */
  static DEFAULT_OPTIONS = { id: `${MODULE.ID}-boss-bars`, classes: ['roll-call', 'rc-boss-bars'], window: { frame: false, positioned: false } };

  /** @inheritdoc */
  static PARTS = { bars: { template: MODULE.TEMPLATES.BOSS_BAR } };

  /** Create the bar and keep it current while the setting is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.BOSSES)) return;
    registerBossEntries();
    registerHealthWatcher();
    registerDefeatWatcher();
    const bar = new this();
    const refresh = foundry.utils.debounce(() => bar.#refresh(), 20);
    for (const hook of ['ready', 'renderCombatTracker', 'createCombatant', 'updateCombatant', 'deleteCombatant', 'updateCombat', 'deleteCombat']) Hooks.on(hook, refresh);
    Hooks.on('updateToken', (_token, changes) => ['name', 'texture', 'disposition', 'hidden', 'flags'].some((key) => key in changes) && refresh());
    Hooks.on('updateActor', (actor) => viewedCombat()?.combatants.some((combatant) => combatant.actor === actor && isBoss(combatant)) && refresh());
    const place = foundry.utils.debounce(() => bar.#place(), 350);
    onSettingChange([MODULE.SETTINGS.BOSS_BAR_POSITION], () => bar.#place());
    window.addEventListener('resize', place);
    for (const hook of [`render${RollCallDock.name}`, `close${RollCallDock.name}`, 'collapseSidebar', 'changeSidebarTab', 'renderHotbar']) Hooks.on(hook, place);
    onSettingChange([MODULE.SETTINGS.DOCK_PLACEMENT, MODULE.SETTINGS.DOCK_FORCED_EDGE, MODULE.SETTINGS.DOCK_SCALE], place);
    const { PRIVACY_RULES, HEALTH_BUCKETS, NAME_MASK, BOSS_BAR_ON_DEVICE, BOSS_BAR_BLOOD, BLOOD_COLOR, BLOOD_TYPE_COLORS } = MODULE.SETTINGS;
    onSettingChange([PRIVACY_RULES, HEALTH_BUCKETS, NAME_MASK, BOSS_BAR_ON_DEVICE, BOSS_BAR_BLOOD, BLOOD_COLOR, BLOOD_TYPE_COLORS], refresh);
    Hooks.on('updateCombat', (combat, changes) => ('turn' in changes || 'round' in changes) && isBoss(combat.combatant) && bar.#focus(combat.combatant));
    Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, (actor, { delta, tempDelta }) => (delta < 0 || (!delta && tempDelta < 0)) && bar.#onHurt(actor) && refresh());
    Hooks.on(MODULE.HOOKS.DEFEAT_CHANGE, (combatant, defeated) => {
      if (!isBoss(combatant)) return;
      bar.#leaving.delete(combatant);
      if (defeated) {
        bar.#focus(combatant);
        bar.#leaving.add(combatant);
        setTimeout(() => bar.#leaving.delete(combatant) && refresh(), BossBar.#LEAVE_DELAY);
        if (ATLAS.isPrimaryGM && !combatant.getFlag(MODULE.ID, MODULE.FLAGS.FALLEN)) combatant.setFlag(MODULE.ID, MODULE.FLAGS.FALLEN, true);
      }
      refresh();
    });
    Hooks.on('updateCombatant', (combatant, changes) => foundry.utils.getProperty(changes, `flags.${MODULE.ID}.${MODULE.FLAGS.FALLEN}`) === true && BossBar.#announceFall(combatant));
  }

  /**
   * Tell everyone viewing the encounter's scene who can see a boss that it fell.
   * @param {Combatant} combatant The boss.
   */
  static #announceFall(combatant) {
    const { scene } = combatant.combat;
    if (!combatant.visible || (scene && scene !== canvas.scene)) return;
    const onShow = (overlay) =>
      shatter(overlay, {
        img: combatantArt(combatant),
        known: canSee(game.user, combatant, 'name'),
        color: BossBar.#color(combatant),
        onBreak: () => playSound(MODULE.SETTINGS.SOUND_BOSS_DEFEATED)
      });
    announce({ variant: 'boss', title: _loc('ROLLCALL.Boss.Fallen'), name: displayName(game.user, combatant), glow: false, wait: true, onShow });
  }

  /**
   * Put a boss first in line for the bar.
   * @param {Combatant} combatant The boss.
   */
  #focus(combatant) {
    this.#recent = [...this.#recent.filter((id) => id !== combatant.id), combatant.id];
  }

  /**
   * The visible boss that last acted or was hurt.
   * Until one has, the last boss up to the current turn, else the first.
   * @returns {Combatant|null} The boss.
   */
  #boss() {
    const combat = viewedCombat();
    if (!combat?.started || !cachedSetting(MODULE.SETTINGS.BOSS_BAR_ON_DEVICE)) return null;
    const adapter = getAdapter();
    const bosses = combat.turns.filter((combatant) => isBoss(combatant) && combatant.visible && (!adapter.isDefeated(combatant) || this.#leaving.has(combatant)));
    const recent = this.#recent.findLast((id) => bosses.some((boss) => boss.id === id));
    return bosses.find((boss) => boss.id === recent) ?? bosses.findLast((boss) => combat.turns.indexOf(boss) <= combat.turn) ?? bosses[0] ?? null;
  }

  /**
   * Render the bar, or close it when there is no boss to show.
   * @returns {Promise|undefined} The render.
   */
  #refresh() {
    if (this.#boss()) return this.render({ force: true });
    this.#shown = null;
    this.#liquid.detach();
    if (this.rendered) this.close({ animate: false });
  }

  /** @inheritdoc */
  async _prepareContext(_options) {
    const boss = this.#boss();
    return boss ? this.#prepareBar(boss) : {};
  }

  /**
   * Color of a boss's bar: its blood while the setting is on, else red.
   * @param {Combatant} combatant The boss.
   * @returns {string} Hex color.
   */
  static #color(combatant) {
    if (!cachedSetting(MODULE.SETTINGS.BOSS_BAR_BLOOD)) return BossBar.#RED;
    return Blood.colorOf(combatant.token, combatant.actor) ?? cachedSetting(MODULE.SETTINGS.BLOOD_COLOR);
  }

  /**
   * One boss as this user may see it: true health, the range of its estimate, or a full bar that tells nothing.
   * @param {Combatant} combatant The boss.
   * @returns {object} Bar context.
   */
  #prepareBar(combatant) {
    const bar = {
      id: combatant.id,
      color: BossBar.#color(combatant),
      name: displayName(game.user, combatant),
      img: combatantArt(combatant),
      known: canSee(game.user, combatant, 'name'),
      percent: 100,
      temp: 0,
      range: null,
      label: null
    };
    const adapter = getAdapter();
    const health = adapter.healthValues(combatant.actor);
    if (!health?.max || !canSee(game.user, combatant, 'estimate')) return bar;
    if (adapter.isDefeated(combatant)) return { ...bar, percent: 0 };
    if (canSee(game.user, combatant, 'health')) {
      bar.percent = Math.clamp((health.value / health.max) * 100, 0, 100);
      bar.temp = Math.clamp((health.temp / health.max) * 100, 0, 100);
      bar.label = health.temp ? `${health.value} / ${health.max} (+${health.temp})` : `${health.value} / ${health.max}`;
    } else {
      const estimate = healthEstimate(combatant.actor);
      if (!estimate) return bar;
      const { floor: low, threshold: high, label } = estimate;
      bar.label = label;
      bar.percent = high === 100 ? high : (low + high) / 2;
      if (high > low && high < 100) bar.range = { low, high };
    }
    return bar;
  }

  /** @inheritdoc */
  _attachFrameListeners() {
    super._attachFrameListeners();
    this.element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.target.closest('.rc-boss-art')) return;
      event.preventDefault();
      dragDock(event, this.element, (placement) => {
        if (Math.abs(placement.offset - 0.5) < BossBar.#CENTER_SNAP) placement.offset = 0.5;
        game.settings.set(MODULE.ID, MODULE.SETTINGS.BOSS_BAR_POSITION, placement);
      });
    });
    this.element.addEventListener('dblclick', (event) => event.target.closest('.rc-boss-art') && game.settings.set(MODULE.ID, MODULE.SETTINGS.BOSS_BAR_POSITION, null));
  }

  /** Put the bar where this user left it, else centred clear of the dock. */
  #place() {
    if (!this.rendered || this.element.classList.contains('is-dragging')) return;
    const dock = document.querySelector('.rc-dock');
    const placement = game.settings.get(MODULE.ID, MODULE.SETTINGS.BOSS_BAR_POSITION) ?? { edge: dock?.dataset.edge === 'top' ? 'bottom' : 'top', offset: 0.5 };
    applyPlacement(this.element, placement, 1);
    const { edge } = placement;
    const { style } = this.element;
    if (edge === 'bottom' && this.element.getBoundingClientRect().top < 0) style.bottom = `${BossBar.#GAP}px`;
    if (edge === 'float' || dock?.dataset.edge !== edge) return;
    const [bar, taken] = [this.element, dock].map((element) => element.getBoundingClientRect());
    if (bar.left >= taken.right || bar.right <= taken.left || bar.top >= taken.bottom || bar.bottom <= taken.top) return;
    const overlap = { top: taken.bottom - bar.top, bottom: bar.bottom - taken.top, left: taken.right - bar.left, right: bar.right - taken.left }[edge];
    style[edge] = `${parseFloat(style[edge]) + overlap + BossBar.#GAP}px`;
  }

  /** @inheritdoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.#place();
    const { id, percent, range, color } = context;
    const track = this.element.querySelector('.rc-boss-track');
    if (!track) return;
    const isOther = this.#shown !== id;
    if (this.#shown && isOther) this.element.querySelector('.rc-boss').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    this.#shown = id;
    this.#liquid.attach(track, { low: range?.low ?? percent, high: range?.high ?? percent, color, reset: isOther });
    if (this.#struck) this.#liquid.splash();
    this.#struck = false;
  }

  /**
   * Bring a hurt boss to the bar and shake it, unless this user may not know how hurt it is.
   * @param {Actor} actor The hurt actor.
   * @returns {boolean} Whether a boss was hurt.
   */
  #onHurt(actor) {
    const boss = viewedCombat()?.combatants.find((combatant) => combatant.actor === actor && isBoss(combatant) && combatant.visible && canSee(game.user, combatant, 'estimate'));
    if (!boss) return false;
    this.#focus(boss);
    if (this.#shown === boss.id) this.#liquid.splash();
    else this.#struck = true;
    const steps = [0, -0.5, 0.45, -0.3, 0.2, 0].map((offset) => ({ translate: `${offset}rem 0` }));
    if (this.rendered && !reducedMotion()) this.element.animate(steps, { duration: 420, composite: 'add' });
    return true;
  }
}
