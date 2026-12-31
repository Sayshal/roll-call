import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { buildStacks, displayOrder } from '../../utils/card-data.mjs';
import { combatClock, formatClock } from '../../utils/clock.mjs';
import { combatantFor, hidesDefeated, initiativeMode, onConditionChange, viewedCombat, registerDefeatWatcher } from '../../utils/combat.mjs';
import { activateCombatant, panToCombatant, pingCombatant, rollCallContextOptions } from '../../utils/core-actions.mjs';
import { turnHeld } from '../../utils/dice.mjs';
import { reducedMotion } from '../../utils/effects.mjs';
import { nudge } from '../../utils/nudge.mjs';
import { applyPlacement, dragDock, isCrowded, orient, roomAlong } from '../../utils/placement.mjs';
import { promptRoundEvent, removeRoundEvent } from '../../utils/round-events.mjs';
import { onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { pickLabel, sideCounts, toggleDone } from '../../utils/sides.mjs';
import { InitiativeModes } from '../initiative/initiative-modes.mjs';
import { Initiative } from '../initiative/initiative.mjs';
import { RollCallSettings } from '../settings/settings-panel.mjs';
import { RoundEvents } from '../turns/round-events.mjs';
import { VsScreen } from '../vs-screen.mjs';
import { activeTargets, orderPivot, prepareCard, prepareEvents } from './cards.mjs';
import { bladeView, codexView } from './views.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Frameless combat dock with one render part per card plus a strip part. */
export class RollCallDock extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {Object<string, object>} Dock views by id. */
  static #VIEWS = { blade: bladeView, codex: codexView };

  /**
   * This client's chosen view.
   * @returns {object} View definition.
   */
  get #view() {
    return RollCallDock.#VIEWS[game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_VIEW)] ?? bladeView;
  }

  /**
   * Card order: the world setting, or the view's own order when set to follow the view.
   * @returns {string} 'activeFirst' or 'fixed'.
   */
  get #cardOrder() {
    const order = game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_ORDER);
    return order === 'view' ? this.#view.order : order;
  }

  /** @type {Promise|null} Loading of the partials the card and strip templates use; renders wait for it. */
  static #partials = null;

  /** @type {number|null} Interval id of the one-second clock tick. */
  #ticker = null;

  /** @type {Map<string, DOMRect>} Card part positions captured before a render, keyed by part id. */
  #positions = new Map();

  /** @type {Map<string, {size: string, clipped: boolean}>} Fitted sizes of overflowing card names, keyed by everything that decides the fit. */
  #nameFits = new Map();

  /** @type {Map<string, Combatant[]>} Cards of the current render, keyed by the first combatant's id. */
  #stacks = new Map();

  /** @type {Map<Combatant, number>} Each combatant's position in the dock order of the current render. */
  #indexes = new Map();

  /** @type {Set<string>} Token ids targeted for the active combatant in the current render. */
  #targets = new Set();

  /** @type {number} Cards the faded dock is scrolled past its default window, by the mouse wheel. */
  #fadeShift = 0;

  /** @type {string|null} Round and turn the fade scroll belongs to; a new turn scrolls back. */
  #fadeTurn = null;

  /** @type {Map<string, string|null>} Group names worked out in the current render, keyed by group key. */
  #groupLabels = new Map();

  /** @type {Set<string>} Card parts waiting for the next batched render. */
  #pendingCards = new Set();

  /** Refresh after the current document operation settles. */
  #queueRefresh = foundry.utils.debounce(() => this.refresh(), 20);

  /** @type {string|undefined} Id of the combat the tracker last showed, to notice when a user switches encounters. */
  #viewedId;

  /** @type {Map<string, {face: string, body: HTMLElement}>} Each re-rendered card's face from before the render, by part id. */
  #faces = new Map();

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-dock`,
    classes: ['roll-call', 'rc-dock'],
    window: { frame: false, positioned: false },
    actions: {
      activate: activateCombatant,
      addEvent: RollCallDock.#onAddEvent,
      endCombat: RollCallDock.#onCombatControl,
      endTurn: RollCallDock.#onEndTurn,
      nextRound: RollCallDock.#onCombatControl,
      nextTurn: RollCallDock.#onTurnNav,
      nudge: RollCallDock.#onNudge,
      pan: RollCallDock.#onPan,
      ping: RollCallDock.#onPing,
      previousRound: RollCallDock.#onCombatControl,
      previousTurn: RollCallDock.#onTurnNav,
      removeEvent: RollCallDock.#onRemoveEvent,
      resetMovement: RollCallDock.#onResetMovement,
      rollAll: RollCallDock.#onCombatControl,
      reroll: RollCallDock.#onReroll,
      requestInitiative: () => Initiative.requestInitiative(viewedCombat()),
      toggleDefeated: RollCallDock.#onToggleDefeated,
      takeTurn: RollCallDock.#onTakeTurn,
      toggleDone: RollCallDock.#onToggleDone,
      triggerEvent: RollCallDock.#onTriggerEvent,
      rollInitiative: RollCallDock.#onRollInitiative,
      rollNPC: RollCallDock.#onCombatControl,
      settings: RollCallDock.#onSettings,
      showVs: RollCallDock.#onShowVs,
      spendLegendary: RollCallDock.#onSpendLegendary,
      startCombat: RollCallDock.#onCombatControl
    }
  };

  /** @type {Set<string>} Ids of combats whose end prompt is open. */
  static #ending = new Set();

  /** @type {string} Pointer targets that keep their own press: controls, and cards the GM drags to reorder. */
  static #NO_DRAG = 'button, a, input, select, textarea, .rc-card[draggable="true"]';

  /** @type {object[]} GM turn and round navigation buttons. */
  static #NAV = [
    { action: 'previousRound', icon: 'fa-angles-left', label: 'COMBAT.RoundPrev' },
    { action: 'previousTurn', icon: 'fa-angle-left', label: 'COMBAT.TurnPrev', tooltip: 'ROLLCALL.Dock.PreviousTurnStack' },
    { action: 'nextTurn', icon: 'fa-angle-right', label: 'COMBAT.TurnNext', short: 'ROLLCALL.Dock.Tool.Next', tooltip: 'ROLLCALL.Dock.NextTurnStack', cta: true },
    { action: 'nextRound', icon: 'fa-angles-right', label: 'COMBAT.RoundNext' }
  ];

  /** @type {object[]} GM initiative roll buttons. */
  static #ROLLS = [
    { action: 'rollAll', icon: 'fa-users', label: 'COMBAT.RollAll' },
    { action: 'rollNPC', icon: 'fa-users-gear', label: 'COMBAT.RollNPC' }
  ];

  /** @type {object} GM start combat button. */
  static #START = { action: 'startCombat', icon: 'fa-play', label: 'ROLLCALL.Dock.Tool.Start', cta: true };

  /** @type {object} GM end combat button. */
  static #END = { action: 'endCombat', icon: 'fa-stop', label: 'COMBAT.End', danger: true };

  /** @type {object} GM add round event button. */
  static #ADD_EVENT = { action: 'addEvent', icon: 'fa-hourglass-half', label: 'ROLLCALL.RoundEvents.Add', short: 'ROLLCALL.Dock.Tool.AddEvent' };

  /** @type {object} GM button replaying the VS screen for everyone. */
  static #SHOW_VS = { action: 'showVs', icon: 'fa-swords', label: 'ROLLCALL.Vs.Show', short: 'ROLLCALL.Dock.Tool.ShowVs' };

  /** @type {object} GM button reopening the reroll dialog while the table rerolls initiative. */
  static #REROLL = { action: 'reroll', icon: 'fa-dice', label: 'ROLLCALL.Initiative.Reroll.Title', short: 'ROLLCALL.Dock.Tool.Reroll' };

  /** @type {boolean} Whether this GM brought hidden defeated combatants back into view; resets on reload. */
  static #showDefeated = false;

  /** @type {object} GM button asking unrolled player characters for initiative. */
  static #REQUEST_INIT = { action: 'requestInitiative', icon: 'fa-hand-holding-hand', label: 'ROLLCALL.Dock.RequestInitiative', short: 'ROLLCALL.Dock.Tool.Request', cssClass: 'rc-seg-pulse' };

  /** @type {object} GM settings shortcut button. */
  static #SETTINGS = { action: 'settings', icon: 'fa-gear', label: 'ROLLCALL.Settings.Panel.Title', short: 'ROLLCALL.Dock.Tool.Settings' };

  /** @type {string[]} Combat changes that can move, add or remove cards; any other change re-renders only the strip. */
  static #LAYOUT_KEYS = ['round', 'turn', 'combatants', 'active', 'scene'];

  /** @type {string[]} Token changes a card shows; movement and the like skip the render. */
  static #TOKEN_KEYS = ['name', 'texture', 'disposition', 'hidden', 'delta', 'actorId', 'actorLink', '_movementHistory', 'movementAction'];

  /** @type {string[]} Settings whose change only moves or scales the dock. */
  static #PLACEMENT_KEYS = [MODULE.SETTINGS.DOCK_CENTERED, MODULE.SETTINGS.DOCK_MAX_LENGTH, MODULE.SETTINGS.DOCK_PLACEMENT, MODULE.SETTINGS.DOCK_SCALE, MODULE.SETTINGS.DOCK_TEXT_SCALE];

  /** @type {string[]} Settings whose change re-evaluates the dock. */
  static #SETTING_KEYS = [
    MODULE.SETTINGS.CARD_ELEMENTS,
    MODULE.SETTINGS.DOCK_TOKEN_ART,
    MODULE.SETTINGS.DOCK_ENABLED,
    MODULE.SETTINGS.DOCK_FORCED_EDGE,
    MODULE.SETTINGS.DOCK_HIDDEN,
    MODULE.SETTINGS.DEFEATED_NPCS,
    MODULE.SETTINGS.ENCOUNTER_ENABLED,
    MODULE.SETTINGS.DOCK_LOCKED,
    MODULE.SETTINGS.DOCK_ORDER,
    MODULE.SETTINGS.DOCK_PLAYER_VISIBILITY,
    MODULE.SETTINGS.DOCK_STACKS,
    MODULE.SETTINGS.DOCK_TUCK,
    MODULE.SETTINGS.DOCK_VIEW,
    MODULE.SETTINGS.HEALTH_BUCKETS,
    MODULE.SETTINGS.INITIATIVE_REROLL,
    MODULE.SETTINGS.INITIATIVE_SETUP_ORDER,
    MODULE.SETTINGS.INITIATIVE_REVERSE,
    MODULE.SETTINGS.NAME_MASK,
    MODULE.SETTINGS.PRIVACY_RULES,
    MODULE.SETTINGS.TARGET_ICONS,
    MODULE.SETTINGS.TURN_DURATION,
    'core.combatTrackerConfig'
  ];

  /**
   * Create the dock and hook it into combat lifecycle events.
   */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.DOCK)) return;
    registerDefeatWatcher();
    this.#partials = foundry.applications.handlebars.loadTemplates({
      rcClocks: MODULE.TEMPLATES.DOCK.CLOCKS,
      rcEvent: MODULE.TEMPLATES.DOCK.EVENT,
      rcLegendary: MODULE.TEMPLATES.DOCK.LEGENDARY,
      rcMove: MODULE.TEMPLATES.DOCK.MOVE,
      rcSeg: MODULE.TEMPLATES.DOCK.SEG,
      rcStack: MODULE.TEMPLATES.DOCK.STACK
    });
    const dock = new this();
    const refresh = () => dock.#queueRefresh();
    for (const hook of [
      'ready',
      'canvasReady',
      'createCombat',
      'deleteCombat',
      'createCombatant',
      'deleteCombatant',
      'updateCombatantGroup',
      MODULE.HOOKS.INITIATIVE_SHOWN,
      MODULE.HOOKS.DEFEAT_CHANGE
    ])
      Hooks.on(hook, refresh);
    Hooks.on('renderCombatTracker', () => dock.#viewedId !== (dock.#viewedId = viewedCombat()?.id) && refresh());
    Hooks.on('deleteCombatant', this.#promptEnd);
    Hooks.on('updateCombat', dock.#onUpdateCombat.bind(dock));
    Hooks.on('updateCombatant', dock.#onUpdateCombatant.bind(dock));
    Hooks.on(MODULE.HOOKS.NAME_SHOWN, (shown) => dock.#renderCards((combatant) => combatant === shown));
    Hooks.on(
      'updateActor',
      (actor, changes) => ['name', 'img', 'system', 'ownership'].some((key) => key in changes) && dock.#renderCards((combatant) => combatant.actor === actor || combatant.token?.baseActor === actor)
    );
    onConditionChange((actor) => dock.#renderCards((combatant) => combatant.actor === actor));
    Hooks.on('updateToken', (token, changes) => this.#TOKEN_KEYS.some((key) => key in changes) && dock.#renderCards((combatant) => combatant.token === token || 'disposition' in changes));
    Hooks.on('targetToken', (_user, token) => dock.#renderCards((combatant) => combatant.token === token.document));
    Hooks.on('hoverToken', (token, hovered) => dock.#markHover(token, hovered));
    RollCallDock.#patchBorder();
    onSettingChange(this.#PLACEMENT_KEYS, () => dock.rendered && dock.#reposition());
    onSettingChange([MODULE.SETTINGS.DOCK_TEXT_SCALE], () => dock.rendered && dock.#fitNames());
    onSettingChange(this.#SETTING_KEYS, refresh);
    const reposition = foundry.utils.debounce(() => dock.rendered && dock.#reposition(), 250);
    RollCallDock.#watchLayout(reposition);
    Hooks.on('changeSidebarTab', reposition);
    Hooks.on('collapseSidebar', () => dock.rendered && dock.#followSidebar());
    for (const hook of ['renderHotbar', 'renderPlayers', 'renderSceneControls', 'renderSceneNavigation']) Hooks.on(hook, reposition);
    for (const app of ['SettingsConfig', RollCallSettings.name]) {
      Hooks.on(`render${app}`, (_app, html) => dock.#bindScalePreview(html));
      Hooks.on(`close${app}`, () => dock.rendered && dock.#reposition());
    }
    Hooks.on('3ds-atlas.themeChanged', ({ moduleId } = {}) => moduleId === MODULE.ID && dock.rendered && dock.render());
  }

  /**
   * Reposition the dock when the window, the left controls, the sidebar or a widget around it changes size.
   * @param {Function} reposition Debounced reposition of the dock.
   */
  static #watchLayout(reposition) {
    window.addEventListener('resize', reposition);
    const resizes = new ResizeObserver(reposition);
    for (const id of ['ui-left', 'ui-left-column-1']) resizes.observe(document.getElementById(id));
    const column = document.getElementById('ui-left-column-1');
    const observeColumn = () => {
      for (const el of column.children) resizes.observe(el);
    };
    observeColumn();
    new MutationObserver(() => {
      observeColumn();
      reposition();
    }).observe(column, { childList: true });
    const mutations = new MutationObserver(reposition);
    mutations.observe(document.getElementById('ui-left'), { childList: true, attributes: true, attributeFilter: ['style', 'class'] });
    mutations.observe(document.getElementById('interface'), { attributes: true, attributeFilter: ['style', 'class'] });
    mutations.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  /**
   * Ask the GM who removed an encounter's last combatant whether to end it, once per removal.
   * @param {Combatant} combatant The deleted combatant.
   * @param {object} _options Deletion options.
   * @param {string} userId The deleting user's id.
   */
  static async #promptEnd(combatant, _options, userId) {
    const combat = combatant.parent;
    if (userId !== game.user.id || !game.user.isGM || combat.combatants.size || RollCallDock.#ending.has(combat.id)) return;
    RollCallDock.#ending.add(combat.id);
    await combat.endCombat();
    RollCallDock.#ending.delete(combat.id);
  }

  /** Open, re-render or close the dock to match the viewed combat and this client's opt-out. */
  refresh() {
    if (this.#shouldShow()) this.render({ force: true });
    else if (this.rendered) this.close();
  }

  /**
   * Whether this client should see the dock right now.
   * @returns {boolean} Visibility.
   */
  #shouldShow() {
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_ENABLED)) return false;
    const combat = viewedCombat();
    if (!combat?.combatants.some((combatant) => combatant.visible)) return false;
    const optedOut = game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_HIDDEN);
    if (game.user.isGM) return !optedOut;
    if (!combat.started && game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_PLAYER_VISIBILITY) !== 'showEncounter') return false;
    return !optedOut;
  }

  /**
   * This user's dock placement, or the GM-forced edge for players; edge docks sit centered when the user asks.
   * @returns {{edge: string, offset: number, x: number, y: number, vertical: boolean}} Placement.
   */
  #placement() {
    const forced = game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_FORCED_EDGE);
    if (forced && !game.user.isGM) return { edge: forced, offset: 0.5, x: 0.5, y: 0.5 };
    const placement = game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_PLACEMENT);
    if (placement.edge === 'float' || !game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_CENTERED)) return placement;
    return { ...placement, offset: 0.5 };
  }

  /**
   * Position, scale and tuck the dock for this user's placement.
   * @param {boolean} [tuck] Re-evaluate tucking.
   */
  #reposition(tuck = true) {
    if (this.element.classList.contains('is-dragging')) return;
    const placement = this.#placement();
    const scale = game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_SCALE);
    const mode = tuck && game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_TUCK);
    const share = game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_MAX_LENGTH) / 100;
    const { classList } = this.element;
    this.element.style.setProperty('--roll-call-text-scale', game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_TEXT_SCALE));
    classList.add('rc-measuring');
    orient(this.element, placement);
    if (tuck) this.#unfade();
    if (mode === 'crowded') {
      classList.remove('rc-tucked');
      classList.toggle('rc-tucked', isCrowded(this.element, placement, scale));
    } else if (mode) classList.toggle('rc-tucked', mode === 'always');
    if (tuck) this.#fade(placement, scale, share);
    applyPlacement(this.element, placement, scale);
    classList.remove('rc-measuring');
  }

  /** Bring back every faded card and let go of the held length, so the dock measures at its full size. */
  #unfade() {
    for (const item of this.element.querySelectorAll('.rc-faded, .rc-fade-start, .rc-fade-end, .rc-fade-lead')) item.classList.remove('rc-faded', 'rc-fade-start', 'rc-fade-end', 'rc-fade-lead');
    Object.assign(this.element.style, { minHeight: '', minWidth: '' });
  }

  /**
   * Show only the cards that fit along the dock's edge.
   * A faded dock takes its full allowed length, so the controls hold still as it scrolls.
   * @param {object} placement Stored placement.
   * @param {number} scale Scale chosen by the user.
   * @param {number} share Share of the edge the dock may take.
   */
  #fade(placement, scale, share) {
    const items = [...this.element.querySelectorAll('.rc-card, .rc-event, .rc-divider, .rc-hidden-turn')];
    if (!items.length) return;
    const vertical = this.element.dataset.orientation === 'vertical';
    const start = (item) => (vertical ? item.offsetTop : item.offsetLeft);
    const end = (item) => start(item) + (vertical ? item.offsetHeight : item.offsetWidth);
    items.sort((a, b) => start(a) - start(b));
    const span = (from, to) => end(items[to]) - start(items[from]);
    const length = roomAlong(this.element, placement, scale, share);
    const room = length - ((vertical ? this.element.offsetHeight : this.element.offsetWidth) - span(0, items.length - 1));
    if (span(0, items.length - 1) <= room) return;
    const active = Math.max(
      0,
      items.findIndex((item) => item.classList.contains('is-active'))
    );
    let last = items.length - 1;
    while (last > 0 && span(last - 1, items.length - 1) <= room) last--;
    const lead = active > 0 && span(active - 1, Math.min(active + 1, items.length - 1)) <= room ? active - 1 : active;
    const anchor = Math.min(lead, last);
    const from = Math.clamp(anchor + this.#fadeShift, 0, last);
    this.#fadeShift = from - anchor;
    let to = from;
    while (to + 1 < items.length && span(from, to + 1) <= room) to++;
    items.forEach((item, index) => item.classList.toggle('rc-faded', index < from || index > to));
    items[from].classList.toggle('rc-fade-start', from > 0 && from !== active);
    items[from].classList.toggle('rc-fade-lead', from > 0);
    items[to].classList.toggle('rc-fade-end', to < items.length - 1 && to !== active);
    this.element.style[vertical ? 'minHeight' : 'minWidth'] = `${length}px`;
  }

  /**
   * Scroll a faded dock by one card per wheel step.
   * @param {WheelEvent} event The wheel event.
   */
  #onWheel(event) {
    if (!this.element.querySelector('.rc-faded')) return;
    event.preventDefault();
    this.#fadeShift += Math.sign(event.deltaY || event.deltaX);
    this.#reposition();
  }

  /**
   * Reposition every frame while the sidebar opens or closes.
   */
  #followSidebar() {
    const until = performance.now() + 600;
    const step = (now) => {
      if (!this.rendered) return;
      this.#reposition(now >= until);
      if (now < until) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /**
   * Whether this user may move the dock.
   * @returns {boolean} Whether dragging is allowed.
   */
  static #canMove() {
    return game.user.isGM || !game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_FORCED_EDGE);
  }

  /** Turn a floating dock between horizontal and vertical. */
  #rotateFloating() {
    const placement = this.#placement();
    if (placement.edge === 'float') game.settings.set(MODULE.ID, MODULE.SETTINGS.DOCK_PLACEMENT, { ...placement, vertical: !placement.vertical });
  }

  /**
   * Scale the dock live while the scale slider is dragged.
   * @param {HTMLElement} html The settings window element.
   */
  #bindScalePreview(html) {
    const picker = html.querySelector(`[name="${MODULE.ID}.${MODULE.SETTINGS.DOCK_SCALE}"], [name="${MODULE.SETTINGS.DOCK_SCALE}"]`);
    picker?.addEventListener('input', () => this.rendered && applyPlacement(this.element, this.#placement(), picker.valueAsNumber));
  }

  /**
   * Re-render the whole dock when a change can move, add or remove cards, otherwise only the strip.
   * @param {Combat} combat The updated combat.
   * @param {object} changes Changed data.
   */
  #onUpdateCombat(combat, changes) {
    const layout =
      RollCallDock.#LAYOUT_KEYS.some((key) => key in changes) ||
      Object.keys(foundry.utils.flattenObject(changes)).some((key) => [MODULE.FLAGS.REROLLING, MODULE.FLAGS.SLOT, MODULE.FLAGS.PICKER].some((flag) => key.endsWith(flag)));
    if (game.user.isGM && foundry.utils.hasProperty(changes, `flags.${MODULE.ID}.${MODULE.FLAGS.CLOCK}.turns`)) this.#renderCards((c) => c.id === combat.previous?.combatantId);
    if (layout || !this.rendered || combat !== viewedCombat()) this.refresh();
    else if (RollCallDock.#clockOnly(changes) && this.element.querySelector('[data-clock]')) this.#tick();
    else this.render({ parts: ['strip'] });
  }

  /**
   * Whether a combat update touched only Roll Call's turn clock, which the one-second tick already shows.
   * @param {object} changes Changed data.
   * @returns {boolean} Whether only the clock changed.
   */
  static #clockOnly(changes) {
    const keys = Object.keys(foundry.utils.flattenObject(changes)).filter((key) => key !== '_id' && !key.startsWith('_stats'));
    return keys.length > 0 && keys.every((key) => key.startsWith(`flags.${MODULE.ID}.${MODULE.FLAGS.CLOCK}`));
  }

  /**
   * Re-render one card, or the whole dock when order, membership or mask numbers may have changed.
   * @param {Combatant} combatant The updated combatant.
   * @param {object} changes Changed data.
   */
  #onUpdateCombatant(combatant, changes) {
    if (combatant.combat !== viewedCombat()) return;
    if (['initiative', 'hidden', 'defeated'].some((key) => key in changes) || foundry.utils.hasProperty(changes, `flags.${MODULE.ID}.${MODULE.FLAGS.NAMED}`)) this.#queueRefresh();
    else this.#renderCards((c) => c === combatant);
  }

  /**
   * Re-render the cards of matching combatants, and the strip.
   * @param {Function} predicate Receives each combatant, returns true to re-render its card.
   */
  #renderCards(predicate) {
    if (!this.rendered) return;
    for (const [id, members] of this.#stacks) if (members.some(predicate)) this.#pendingCards.add(`card-${id}`);
    if (viewedCombat()?.combatants.some(predicate)) this.#flushCards();
  }

  /** Render the queued cards in one pass. */
  #flushCards = foundry.utils.debounce(() => {
    const parts = [...this.#pendingCards];
    this.#pendingCards.clear();
    if (this.rendered && viewedCombat()) this.render({ parts: [...parts, 'strip'] });
  }, 20);

  /** @inheritdoc */
  _canRender(options) {
    const combat = viewedCombat();
    if (!combat || turnHeld(combat)) return false;
    return super._canRender(options);
  }

  /** @inheritdoc */
  _configureRenderParts(options) {
    const parts = { strip: { template: this.#view.templates.strip } };
    const combat = viewedCombat();
    const order = combat ? displayOrder(combat) : [];
    this.#indexes = new Map(order.map((combatant, index) => [combatant, index]));
    this.#groupLabels.clear();
    const stacks = buildStacks(order, { showDefeated: RollCallDock.#showDefeated, stacking: game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_STACKS) });
    const shape = (map) => [...map].map(([id, members]) => `${id}:${members.map((member) => member.id)}`).join('|');
    if (options.parts && shape(stacks) !== shape(this.#stacks)) options.parts = undefined;
    this.#stacks = stacks;
    for (const id of this.#stacks.keys()) parts[`card-${id}`] = { template: this.#view.templates.card };
    if (options.parts) options.parts = options.parts.filter((part) => part in parts);
    return parts;
  }

  /**
   * The round written as words, falling back to digits past ninety-nine.
   * @param {number} round The round number.
   * @returns {string} The round in words.
   */
  static #roundWord(round) {
    if (round < 1 || round > 99) return String(round);
    if (round < 20 || round % 10 === 0) return _loc(`ROLLCALL.Dock.Number.${round}`);
    return _loc('ROLLCALL.Dock.Number.Compound', { tens: _loc(`ROLLCALL.Dock.Number.${round - (round % 10)}`), ones: _loc(`ROLLCALL.Dock.Number.${round % 10}`) });
  }

  /**
   * The strip's tool buttons.
   * @param {Combat} combat The viewed combat.
   * @param {boolean} eventsOn Whether round events are on.
   * @returns {object[]} Button contexts for the `rcSeg` partial.
   */
  static #tools(combat, eventsOn) {
    if (!game.user.isGM) return [{ ...RollCallDock.#SETTINGS, cssClass: 'rc-seg-wide' }];
    const unrolled = combat.combatants.filter((combatant) => combatant.initiative == null);
    const [rollAll, rollNPC] = RollCallDock.#ROLLS;
    const shown = RollCallDock.#showDefeated;
    const tools = [];
    if (unrolled.length) tools.push(rollAll);
    if (unrolled.some((combatant) => !combatant.hasPlayerOwner)) tools.push(rollNPC);
    if (eventsOn) tools.push(RollCallDock.#ADD_EVENT);
    if (combat.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING)) tools.push(RollCallDock.#REROLL);
    if (Initiative.requestsAllowed(combat) && unrolled.some((combatant) => combatant.hasPlayerOwner)) tools.push(RollCallDock.#REQUEST_INIT);
    if (hidesDefeated()) {
      tools.push({
        action: 'toggleDefeated',
        icon: 'fa-skull',
        label: shown ? 'ROLLCALL.Dock.HideDefeated' : 'ROLLCALL.Dock.ShowDefeated',
        short: shown ? 'ROLLCALL.Dock.Tool.Hide' : 'ROLLCALL.Dock.Tool.Show'
      });
    }
    if (combat.started && suiteEnabled(MODULE.SUITES.ENCOUNTER) && game.settings.get(MODULE.ID, MODULE.SETTINGS.VS_SCREEN)) tools.push(RollCallDock.#SHOW_VS);
    tools.push(RollCallDock.#SETTINGS);
    if (tools.length % 2) tools.push({ ...tools.pop(), cssClass: 'rc-seg-wide' });
    return combat.started ? [...tools, RollCallDock.#END] : tools;
  }

  /** @inheritdoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const combat = viewedCombat();
    const turn = orderPivot(combat, this.#indexes);
    const count = combat.turns.length;
    context.isGM = game.user.isGM;
    context.started = combat.started;
    context.round = combat.round;
    if (this.#fadeTurn !== `${combat.round}.${turn}`) {
      this.#fadeTurn = `${combat.round}.${turn}`;
      this.#fadeShift = 0;
    }
    context.sides = sideCounts(combat);
    context.pickLabel = pickLabel(combat) ?? (combat.getFlag(MODULE.ID, MODULE.FLAGS.REROLLING) ? _loc('ROLLCALL.Initiative.Reroll.Label') : null);
    this.#targets = activeTargets(combat);
    context.clock =
      combat.started && combatClock(combat) ? { total: context.isGM, turn: suiteEnabled(MODULE.SUITES.REMINDERS) && game.settings.get(MODULE.ID, MODULE.SETTINGS.TURN_DURATION) > 0 } : null;
    context.roundWord = RollCallDock.#roundWord(combat.round);
    const fixed = this.#cardOrder === 'fixed';
    context.divider = !fixed && combat.started && turn > 0 ? { order: count - turn, label: _loc('ROLLCALL.Dock.RoundShort', { round: combat.round + 1 }) } : null;
    context.hiddenTurn = combat.started && combat.combatant && !combat.combatant.visible && !context.pickLabel ? { order: fixed ? turn : 0 } : null;
    const eventsOn = suiteEnabled(MODULE.SUITES.ROUND_EVENTS);
    context.events = eventsOn ? prepareEvents(combat, fixed) : [];
    context.tools = RollCallDock.#tools(combat, eventsOn);
    const nav = initiativeMode() === 'standard' ? RollCallDock.#NAV : [{ ...RollCallDock.#NAV[2], tooltip: null }];
    context.primary = context.isGM ? (combat.started ? nav : [RollCallDock.#START]) : [];
    return context;
  }

  /** @inheritdoc */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (!partId.startsWith('card-')) return context;
    const view = { indexes: this.#indexes, targets: this.#targets, groupLabels: this.#groupLabels, fixed: this.#cardOrder === 'fixed' };
    context.card = prepareCard(viewedCombat(), this.#stacks.get(partId.slice(5)) ?? [], view);
    return context;
  }

  /** @inheritdoc */
  _attachFrameListeners() {
    super._attachFrameListeners();
    this.element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest(RollCallDock.#NO_DRAG) || !RollCallDock.#canMove()) return;
      dragDock(event, this.element, (placement) => game.settings.set(MODULE.ID, MODULE.SETTINGS.DOCK_PLACEMENT, { ...placement, vertical: this.#placement().vertical }));
    });
    this.element.addEventListener('dragstart', (event) => {
      const card = event.target.closest?.('.rc-card[draggable="true"]');
      if (card) event.dataTransfer.setData('text/plain', card.dataset.combatantId);
    });
    this.element.addEventListener('dragover', (event) => event.target.closest('.rc-card') && event.preventDefault());
    this.element.addEventListener('drop', (event) => this.#onDropCard(event));
    this.element.addEventListener(
      'contextmenu',
      (event) => {
        const pips = event.target.closest('.rc-legendary');
        if (!pips) return;
        event.preventDefault();
        event.stopPropagation();
        getAdapter().spendLegendary(combatantFor(pips).actor, -1);
      },
      { capture: true }
    );
    this.element.addEventListener('dblclick', (event) => {
      if (event.target.closest('.rc-hilt-body, .rc-colophon-face') && !event.target.closest('button')) this.#rotateFloating();
      const card = event.target.closest('.rc-card-body');
      if (card && !event.target.closest('.rc-legendary')) activateCombatant(event, card);
    });
    const entries = rollCallContextOptions((combatant) => this.#stackOf(combatant));
    const ContextMenu = foundry.applications.ux.ContextMenu.implementation;
    new ContextMenu(this.element, '.rc-card', entries, { fixed: true, jQuery: false, classes: ['roll-call', 'rc-menu'] });
    new ContextMenu(this.element, '.rc-more', entries, { eventName: 'click', fixed: true, jQuery: false, classes: ['roll-call', 'rc-menu'] });
  }

  /**
   * The card a combatant is shown in.
   * @param {Combatant} combatant The combatant.
   * @returns {Combatant[]|undefined} The card's combatants.
   */
  #stackOf(combatant) {
    return [...this.#stacks.values()].find((stack) => stack.includes(combatant));
  }

  /** Shrink a card name that overflows, down to 70% of its size; a Blade name still too wide ends in an ellipsis. */
  #fitNames() {
    const range = document.createRange();
    const overflows = (name) =>
      name.closest('.rc-blade')
        ? name.scrollWidth > name.clientWidth || name.scrollHeight - name.clientHeight > parseFloat(getComputedStyle(name).fontSize) / 2
        : range.getBoundingClientRect().width > name.clientWidth;
    const names = [...this.element.querySelectorAll('.rc-codex .rc-name, .rc-blade .rc-name')];
    for (const name of names) {
      name.style.fontSize = '';
      name.classList.remove('is-clipped');
    }
    const oversized = names
      .filter((name) => {
        range.selectNodeContents(name);
        return overflows(name);
      })
      .map((name) => {
        const { fontFamily, fontSize } = getComputedStyle(name);
        return { name, size: parseFloat(fontSize), key: [this.#view.className, fontFamily, fontSize, name.clientWidth, name.clientHeight, name.textContent].join('|') };
      });
    for (const { name, size: full, key } of oversized) {
      let fit = this.#nameFits.get(key);
      if (!fit) {
        let size = full;
        range.selectNodeContents(name);
        while (overflows(name) && size > full * 0.7) name.style.fontSize = `${(size -= 0.5)}px`;
        fit = { size: name.style.fontSize, clipped: !!name.closest('.rc-blade') && name.scrollWidth > name.clientWidth };
        if (document.fonts.status === 'loaded') this.#nameFits.set(key, fit);
      }
      name.style.fontSize = fit.size;
      name.classList.toggle('is-clipped', fit.clipped);
    }
  }

  /** @inheritdoc */
  _onRender(context, options) {
    super._onRender(context, options);
    const modes = game.settings.get(MODULE.ID, MODULE.SETTINGS.CARD_ELEMENTS);
    for (const [element, mode] of Object.entries(modes)) this.element.dataset[element] = mode;
    for (const view of Object.values(RollCallDock.#VIEWS)) this.element.classList.toggle(view.className, view === this.#view);
    const current = new Set([...this.#stacks.keys()].map((id) => `card-${id}`));
    for (const part of this.#cardParts()) {
      if (!current.has(part.dataset.applicationPart)) part.remove();
    }
    this.#markLeads();
    this.#fitNames();
    this.#flipCards();
    this.#reposition();
    this.#tick();
    this.#slideCards();
  }

  /** @inheritdoc */
  async _preRender(context, options) {
    await super._preRender(context, options);
    await RollCallDock.#partials;
    const parts = this.rendered && options.parts.some((id) => id.startsWith('card-')) ? this.#cardParts() : [];
    this.#positions = new Map(parts.map((part) => [part.dataset.applicationPart, part.getBoundingClientRect()]));
    this.#faces = new Map(
      parts.filter((part) => options.parts.includes(part.dataset.applicationPart)).map((part) => [part.dataset.applicationPart, { face: part.dataset.combatantId, body: RollCallDock.#faceCopy(part) }])
    );
  }

  /**
   * An inert copy of a card's face for the flip.
   * @param {HTMLElement} part The card part.
   * @returns {HTMLElement|undefined} The copy.
   */
  static #faceCopy(part) {
    const copy = part.querySelector('.rc-card-body')?.cloneNode(true);
    copy?.classList.remove('rc-card-body');
    copy?.removeAttribute('data-action');
    copy?.removeAttribute('data-combatant-id');
    return copy;
  }

  /**
   * Card part elements currently in the dock.
   * @returns {HTMLElement[]} Card parts.
   */
  #cardParts() {
    return [...this.element.querySelectorAll(':scope > [data-application-part^="card-"]')];
  }

  /** Mark cards that follow a non-card in display order, so tucking never slides them under it. */
  #markLeads() {
    const orders = new Map([...this.element.querySelectorAll(':scope > .rc-card, .rc-strip > *')].map((item) => [item, Number(item.style.order)]));
    const items = [...orders.keys()].sort((a, b) => orders.get(a) - orders.get(b));
    items.forEach((item, index) => item.classList.toggle('is-first', item.matches('.rc-card') && !items[index - 1]?.matches('.rc-card')));
  }

  /** Flip a card whose shown combatant changed. */
  #flipCards() {
    if (reducedMotion()) return;
    const turn = (degrees) => ({ transform: `perspective(40rem) rotateY(${degrees}deg)` });
    const timing = { duration: 800, easing: 'ease-in-out' };
    const flips = this.#cardParts()
      .map((part) => ({ before: this.#faces.get(part.dataset.applicationPart), body: part.querySelector('.rc-card-body'), face: part.dataset.combatantId }))
      .filter(({ before, body, face }) => before?.body && body && before.face !== face)
      .map(({ before, body }) => ({ old: before.body, body, box: { left: body.offsetLeft, top: body.offsetTop, width: body.offsetWidth, height: body.offsetHeight } }));
    for (const { old, body, box } of flips) {
      Object.assign(old.style, {
        position: 'absolute',
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
        margin: '0',
        pointerEvents: 'none'
      });
      body.before(old);
      const away = old.animate([turn(0), { ...turn(90), offset: 0.5 }, turn(90)], timing);
      away.onfinish = away.oncancel = () => old.remove();
      body.animate([turn(-90), { ...turn(-90), offset: 0.5 }, turn(0)], timing);
    }
    this.#faces.clear();
  }

  /** Slide cards that moved since the last render. */
  #slideCards() {
    if (!this.#positions.size || reducedMotion()) return;
    const scale = this.element.getBoundingClientRect().width / this.element.offsetWidth || 1;
    for (const part of this.#cardParts()) {
      const before = this.#positions.get(part.dataset.applicationPart);
      if (!before) continue;
      const after = part.getBoundingClientRect();
      const dx = (before.left - after.left) / scale;
      const dy = (before.top - after.top) / scale;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      part.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 450, easing: 'cubic-bezier(0.16, 0.84, 0.24, 1)' });
    }
    this.#positions.clear();
  }

  /** @inheritdoc */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.#ticker = setInterval(() => this.#tick(), 1000);
    this.element.addEventListener('wheel', (event) => this.#onWheel(event), { passive: false });
    this.element.addEventListener('pointerover', (event) => this.#onCardHover(event, true), { passive: true });
    this.element.addEventListener('pointerout', (event) => this.#onCardHover(event, false), { passive: true });
  }

  /** @type {Token|null} The token a hovered card lights up. */
  static #highlighted = null;

  /**
   * Light up a card's token while the pointer is on the card, as the combat tab does for its rows.
   * @param {PointerEvent} event The pointer event.
   * @param {boolean} entering Whether the pointer entered.
   */
  #onCardHover(event, entering) {
    const card = event.target.closest('.rc-card');
    if (!card || card.contains(event.relatedTarget)) return;
    const highlighted = RollCallDock.#highlighted;
    RollCallDock.#highlighted = null;
    highlighted?._onHoverOut(event);
    if (!entering || !canvas.ready) return;
    const token = combatantFor(card)?.token?.object;
    if (!token?.visible || !token._canHover(game.user, event)) return;
    RollCallDock.#highlighted = token;
    token._onHoverIn(event, { hoverOutOthers: true });
  }

  /**
   * Lift the card of a token hovered on the scene.
   * @param {Token} token The token.
   * @param {boolean} hovered Whether it is hovered.
   */
  #markHover(token, hovered) {
    for (const card of this.element?.querySelectorAll('.rc-card.is-hovered') ?? []) card.classList.remove('is-hovered');
    if (!hovered || token === RollCallDock.#highlighted) return;
    const [id] = [...this.#stacks].find(([, members]) => members.includes(token.combatant)) ?? [];
    if (id) this.element?.querySelector(`:scope > [data-application-part="card-${id}"]`)?.classList.add('is-hovered');
  }

  /** Draw the border of a token lit from its dock card in the dock's accent. */
  static #patchBorder() {
    const proto = foundry.canvas.placeables.Token.prototype;
    const getBorderColor = proto._getBorderColor;
    proto._getBorderColor = function () {
      if (this !== RollCallDock.#highlighted) return getBorderColor.call(this);
      const accent = getComputedStyle(document.querySelector('.rc-dock, .roll-call') ?? document.body)
        .getPropertyValue('--roll-call-accent')
        .trim();
      return accent ? foundry.utils.Color.from(accent).valueOf() : getBorderColor.call(this);
    };
  }

  /** @inheritdoc */
  _onClose(options) {
    super._onClose(options);
    clearInterval(this.#ticker);
  }

  /** Update the clock readouts in place. */
  #tick() {
    const combat = viewedCombat();
    const clock = this.element && combat && combatClock(combat);
    if (!clock) return;
    for (const id of ['total', 'round']) for (const element of this.element.querySelectorAll(`[data-clock="${id}"]`)) element.textContent = formatClock(clock[id]);
    const remaining = game.settings.get(MODULE.ID, MODULE.SETTINGS.TURN_DURATION) * 1000 - clock.turn;
    for (const element of this.element.querySelectorAll('[data-clock="turn"]')) {
      element.textContent = formatClock(remaining);
      element.classList.toggle('is-overtime', remaining < 0);
    }
  }

  /**
   * Move a dragged card before the card it was dropped on by giving it an initiative between its new neighbours.
   * @param {DragEvent} event The drop event.
   */
  #onDropCard(event) {
    const combat = viewedCombat();
    const source = combat?.combatants.get(event.dataTransfer.getData('text/plain'));
    const target = combatantFor(event.target);
    if (!game.user.isGM || !source || !target || source === target || !Number.isNumeric(target.initiative)) return;
    event.preventDefault();
    const turns = combat.turns.filter((combatant) => combatant !== source);
    const before = turns[turns.indexOf(target) - 1];
    const step = game.settings.get(MODULE.ID, MODULE.SETTINGS.INITIATIVE_REVERSE) ? -1 : 1;
    const high = Number.isNumeric(before?.initiative) ? before.initiative : target.initiative + step * 2;
    source.update({ initiative: (high + target.initiative) / 2 });
  }

  /**
   * Run a core Combat method named by the button's action.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onCombatControl(_event, target) {
    viewedCombat()?.[target.dataset.action]();
  }

  /**
   * Return the card's token to where its turn began.
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   * @returns {Promise<TokenDocument>|undefined} The reverted token.
   */
  static #onResetMovement(_event, target) {
    return combatantFor(target)?.token?.revertRecordedMovement();
  }

  /**
   * End the active turn; with Shift, the whole stack's.
   * @this {RollCallDock}
   * @param {PointerEvent} event The click event.
   * @param {HTMLElement} target The button.
   * @returns {Promise<Combat>} The updated combat.
   */
  static #onEndTurn(event, target) {
    const combat = viewedCombat();
    const members = this.#stackOf(combatantFor(target)) ?? [];
    if (!event.shiftKey || members.length < 2 || initiativeMode() !== 'standard') return combat.nextTurn();
    return getAdapter().endTurnsThrough(combat, Math.max(...RollCallDock.#turnIndices(combat, members)));
  }

  /**
   * Step the turn; with Shift, by whole cards.
   * @this {RollCallDock}
   * @param {PointerEvent} event The click event.
   * @param {HTMLElement} target The button.
   * @returns {Promise<Combat>} The updated combat.
   */
  static #onTurnNav(event, target) {
    const combat = viewedCombat();
    const action = target.dataset.action;
    const cards = [...this.#stacks.values()];
    const active = cards.findIndex((members) => members.includes(combat.combatant));
    if (!event.shiftKey || active < 0 || initiativeMode() !== 'standard') return combat[action]();
    const adapter = getAdapter();
    if (action === 'nextTurn') return adapter.endTurnsThrough(combat, Math.max(...RollCallDock.#turnIndices(combat, cards[active])));
    const first = Math.min(...RollCallDock.#turnIndices(combat, cards[active]));
    if (combat.turn > first) return adapter.rewindTurnsTo(combat, first);
    return adapter.rewindTurnsTo(combat, active ? Math.min(...RollCallDock.#turnIndices(combat, cards[active - 1])) : -1);
  }

  /**
   * Turn indices of a card's members.
   * @param {Combat} combat The combat.
   * @param {Combatant[]} members The card's members.
   * @returns {number[]} Indices in the turn order.
   */
  static #turnIndices(combat, members) {
    return members.map((member) => combat.turns.indexOf(member));
  }

  /**
   * Pan to the card's token.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onPan(_event, target) {
    panToCombatant(combatantFor(target));
  }

  /**
   * Spend one of the card's legendary actions; right-click restores one.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The pips.
   */
  static #onSpendLegendary(_event, target) {
    getAdapter().spendLegendary(combatantFor(target).actor, 1);
  }

  /**
   * Nudge the players who own the card's combatant.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onNudge(_event, target) {
    nudge(combatantFor(target));
  }

  /**
   * Ping the card's token.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onPing(_event, target) {
    pingCombatant(combatantFor(target));
  }

  /**
   * Ask for a new round event on the viewed combat.
   * @this {RollCallDock}
   */
  static #onAddEvent() {
    promptRoundEvent(viewedCombat());
  }

  /**
   * Remove the clicked round event.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The remove button.
   */
  static #onRemoveEvent(_event, target) {
    removeRoundEvent(viewedCombat(), target.closest('[data-event-id]').dataset.eventId);
  }

  /**
   * Roll initiative for the card's combatant through the system adapter.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onRollInitiative(_event, target) {
    getAdapter().rollInitiative(combatantFor(target));
  }

  /**
   * Claim the open Zipper slot for a card's combatant.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onTakeTurn(_event, target) {
    InitiativeModes.takeTurn(combatantFor(target));
  }

  /**
   * Mark or unmark a card's combatants, its whole stack, as done with their side turn.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The button.
   */
  static #onToggleDone(_event, target) {
    const combatant = combatantFor(target);
    toggleDone(this.#stackOf(combatant) ?? [combatant]);
  }

  /**
   * Give a round event chip its turn.
   * @this {RollCallDock}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The chip button.
   */
  static #onTriggerEvent(_event, target) {
    RoundEvents.trigger(viewedCombat(), target.closest('[data-event-id]').dataset.eventId);
  }

  /**
   * Show or hide defeated combatants the setting leaves out, on this device only.
   * @this {RollCallDock}
   */
  static #onToggleDefeated() {
    RollCallDock.#showDefeated = !RollCallDock.#showDefeated;
    this.render();
  }

  /**
   * Reopen the reroll dialog.
   * @this {RollCallDock}
   */
  static #onReroll() {
    Initiative.openRerollDialog(viewedCombat());
  }

  /**
   * Replay the VS screen for everyone.
   * @this {RollCallDock}
   */
  static #onShowVs() {
    VsScreen.replay(viewedCombat());
  }

  /**
   * Open Roll Call's settings panel.
   * @this {RollCallDock}
   */
  static #onSettings() {
    new RollCallSettings().render({ force: true });
  }
}
