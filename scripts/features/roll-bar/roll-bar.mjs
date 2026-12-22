import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { healthBar } from '../../utils/card-data.mjs';
import { initiativeMode, onConditionChange } from '../../utils/combat.mjs';
import { sidebarLeft } from '../../utils/placement.mjs';
import { addTokenField, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { RollCallSettings } from '../settings/settings-panel.mjs';
import { RequestCard } from './request-card.mjs';
import { RequestDialog } from './request-dialog.mjs';
import { RequestLinks } from './request-links.mjs';
import { BAR_GROUPS, barGroup, barMembers, partyTokens, Requests } from './requests.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** GM bar of the party's tokens on the viewed scene, with the roll request tools. */
export class RollBar extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {Function|null} Removes the drag listeners of a drag in progress. */
  #endDrag = null;

  /** @type {number|null} Pending shrink after the pointer leaves. */
  #minimizeTimer = null;

  /** @type {{x: number, y: number}} Last pointer position, so the bar stays out while the pointer is near it. */
  #pointer = { x: -1, y: -1 };

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-roll-bar`,
    classes: ['roll-call', 'rc-roll-bar'],
    window: { frame: false, positioned: false },
    actions: {
      requestRoll: RollBar.#onRequestRoll,
      settings: RollBar.#onSettings
    }
  };

  /** @inheritdoc */
  static PARTS = { bar: { template: MODULE.TEMPLATES.ROLL_BAR.BAR } };

  /**
   * Register request cards for everyone, and the bar for GMs.
   * @param {object} atlas The module's ATLAS relay.
   */
  static register(atlas) {
    const suite = suiteEnabled(MODULE.SUITES.ROLL_BAR);
    if (!suite && initiativeMode() === 'standard') return;
    Requests.register(atlas);
    RequestCard.register();
    if (!suite) return;
    RequestLinks.register();
    Hooks.once('ready', () => game.user.isGM && RollBar.#create());
    const options = [
      { value: '', label: 'ROLLCALL.RollBar.Include.Default' },
      { value: 'include', label: 'ROLLCALL.RollBar.Include.Include' },
      { value: 'exclude', label: 'ROLLCALL.RollBar.Include.Exclude' }
    ];
    addTokenField('.tab[data-tab="identity"]', MODULE.FLAGS.BAR_INCLUDE, 'ROLLCALL.RollBar.Include.Name', ({ name, value }) =>
      foundry.applications.fields.createSelectInput({ name, value: value ?? '', options, localize: true })
    );
  }

  /** @type {Map<string, Promise<string>>} Downscaled portraits keyed by source and pixel size. */
  static #thumbs = new Map();

  /** @type {string[]} Token changes that can alter the bar; movement cannot. */
  static #TOKEN_KEYS = ['name', 'texture', 'flags', 'delta', 'actorId', 'actorLink', 'disposition'];

  /** Create the GM's bar and keep it current with the scene, its tokens and its settings. */
  static #create() {
    const bar = new this();
    const refresh = foundry.utils.debounce(() => canvas.ready && bar.render({ force: true }), 100);
    const onScene = (token) => token.parent === canvas.scene && refresh();
    for (const hook of ['createToken', 'deleteToken']) Hooks.on(hook, onScene);
    Hooks.on('canvasReady', refresh);
    Hooks.on('updateToken', (token, changes) => RollBar.#TOKEN_KEYS.some((key) => key in changes) && onScene(token));
    Hooks.on('updateActor', (actor, changes) => ('ownership' in changes || barMembers().some((token) => token.actor === actor)) && refresh());
    onConditionChange((actor) => barMembers().some((token) => token.actor === actor) && refresh());
    Hooks.on('controlToken', () => bar.#markSelected());
    for (const hook of ['combatStart', 'updateCombat', 'deleteCombat']) Hooks.on(hook, () => bar.#onCombatChange());
    onSettingChange([MODULE.SETTINGS.ROLL_BAR_MINIMIZE], () => bar.#onCombatChange());
    Hooks.on('collapseSidebar', (sidebar) => sidebar.element.addEventListener('transitionend', refresh, { once: true }));
    onSettingChange(
      [MODULE.SETTINGS.ROLL_BAR_DISPOSITIONS, MODULE.SETTINGS.ROLL_BAR_STATS, MODULE.SETTINGS.ROLL_BAR_VERTICAL, MODULE.SETTINGS.ROLL_BAR_SCALE, MODULE.SETTINGS.ROLL_BAR_SHOW_STATS],
      refresh
    );
    refresh();
  }

  /** @inheritdoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const adapter = getAdapter();
    const list = game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_STATS).stats;
    const selected = new Set(canvas.tokens?.controlled.map((token) => token.id));
    context.scale = game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_SCALE);
    const pixels = Math.ceil(2.75 * context.scale * parseFloat(getComputedStyle(document.documentElement).fontSize) * window.devicePixelRatio);
    const members = barMembers();
    context.showStats = game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_SHOW_STATS) === 'always' && list.length > 0 && members.length > 0;
    const images = await Promise.all(members.map((token) => RollBar.#thumb(token.texture.src, pixels)));
    context.entries = members.map((token, index) => {
      const actor = token.actor;
      const bar = healthBar(adapter.healthFraction(actor));
      const values = adapter.healthValues(actor);
      const downed = adapter.downedLabel(actor);
      const entry = {
        id: token.id,
        name: token.name,
        img: images[index],
        selected: selected.has(token.id),
        health: bar?.percent ?? null,
        tier: bar?.tier ?? null,
        hp: downed ?? (values ? `${values.value}/${values.max}` : null),
        down: !!downed,
        stats: context.showStats ? [] : RollBar.#stats(actor, list),
        effects: actor.temporaryEffects.filter((effect) => effect.img).map((effect) => ({ img: effect.img, name: effect.name }))
      };
      const group = barGroup(token);
      const groupStart = index > 0 && group !== barGroup(members[index - 1]);
      const groupColor = groupStart && group !== 'party' ? foundry.utils.Color.from(CONFIG.Canvas.dispositionColors[group]).css : null;
      const cells = list.map((stat) => ({ value: RollBar.#statValue(actor, stat.path) ?? '' }));
      return { ...entry, group, groupStart, groupColor, tooltip: RollBar.#tooltip(entry), cells };
    });
    context.labels = list.map((stat) => ({ icon: stat.icon, label: _loc(stat.label) }));
    for (const group of BAR_GROUPS)
      RollBar.#markLowest(
        context.entries.filter((entry) => entry.group === group),
        list.length
      );
    return context;
  }

  /**
   * A token image shrunk to the portrait's pixel size, falling back to the original when it cannot load.
   * @param {string} src Image or video path.
   * @param {number} pixels Width and height in device pixels.
   * @returns {Promise<string>} Image URL.
   */
  static #thumb(src, pixels) {
    const key = `${src}|${pixels}`;
    if (!RollBar.#thumbs.has(key)) {
      const thumb = foundry.helpers.media.ImageHelper.createThumbnail(src, { width: pixels, height: pixels })
        .then((result) => result?.thumb ?? src)
        .catch(() => src);
      RollBar.#thumbs.set(key, thumb);
    }
    return RollBar.#thumbs.get(key);
  }

  /**
   * An actor's values for the configured stats, skipping paths it lacks.
   * @param {Actor} actor The actor.
   * @param {{label: string, icon: string, path: string}[]} list Configured stats.
   * @returns {{label: string, icon: string, value: *}[]} Stats.
   */
  static #stats(actor, list) {
    return list.map((stat) => ({ label: _loc(stat.label), icon: stat.icon, value: RollBar.#statValue(actor, stat.path) })).filter((stat) => stat.value != null);
  }

  /**
   * A stat's value on an actor, or null when the path is missing or not a plain value.
   * @param {Actor} actor The actor.
   * @param {string} path Data path from the actor.
   * @returns {string|number|null} Value.
   */
  static #statValue(actor, path) {
    const value = foundry.utils.getProperty(actor, path);
    return value == null || value === '' || typeof value === 'object' ? null : value;
  }

  /**
   * Flag the lowest number in each stat row, unless the whole row is level.
   * @param {object[]} entries Bar entries with their cells.
   * @param {number} count Number of stat rows.
   */
  static #markLowest(entries, count) {
    for (let index = 0; index < count; index++) {
      const cells = entries.map((entry) => entry.cells[index]).filter((cell) => typeof cell.value === 'number');
      const values = cells.map((cell) => cell.value);
      const lowest = Math.min(...values);
      if (values.some((value) => value !== lowest)) for (const cell of cells) cell.low = cell.value === lowest;
    }
  }

  /**
   * Tooltip of a bar entry: name, hit points, stats the bar does not already show, and effects.
   * @param {object} entry The entry.
   * @returns {string} HTML.
   */
  static #tooltip(entry) {
    const { name, hp, down, stats, effects } = entry;
    const escape = foundry.utils.escapeHTML;
    const row = (icon, label, value, css = '') => `<span class="rc-bar-tip-row ${css}">${icon}<span>${escape(label)}</span>${value == null ? '' : `<b>${escape(String(value))}</b>`}</span>`;
    return [
      `<div class="rc-bar-tip"><b class="rc-bar-tip-name">${escape(name)}</b>`,
      hp ? row('<i class="fa-solid fa-heart"></i>', _loc('ROLLCALL.RollBar.HitPoints'), hp, down ? 'is-down' : '') : '',
      ...stats.map((stat) => row(`<i class="${escape(stat.icon)}"></i>`, stat.label, stat.value)),
      ...effects.map((effect) => row(`<img src="${escape(effect.img)}" alt="">`, effect.name)),
      '</div>'
    ].join('');
  }

  /** @inheritdoc */
  _onRender(context, options) {
    super._onRender(context, options);
    const element = this.element;
    element.classList.toggle('is-vertical', game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_VERTICAL));
    element.style.setProperty('--rc-bar-scale', context.scale);
    if (!element.parentElement || element.parentElement === document.body) document.getElementById('interface')?.append(element);
    this.#place(game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_POSITION));
    element.querySelector('.rc-bar-handle')?.addEventListener('pointerdown', this.#onDragStart.bind(this));
    for (const entry of element.querySelectorAll('.rc-bar-entry')) {
      entry.addEventListener('click', (event) => RollBar.#focus(entry.dataset.tokenId, event.shiftKey));
      entry.addEventListener('dblclick', () => canvas.scene.tokens.get(entry.dataset.tokenId)?.actor?.sheet.render(true));
    }
    if (!element.matches(':hover')) this.#scheduleMinimize();
  }

  /** @inheritdoc */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    window.addEventListener('pointermove', (event) => (this.#pointer = { x: event.clientX, y: event.clientY }), { passive: true });
    this.element.addEventListener('pointerenter', () => this.#scheduleExpand());
    this.element.addEventListener('pointerleave', () => this.#scheduleMinimize());
    this._createContextMenu(() => RollBar.#menu(), '.rc-bar-entry', { fixed: true, hookName: 'getRollBarEntryContext', parentClassHooks: false, classes: ['roll-call', 'rc-menu'] });
  }

  /** Mark the selected tokens' portraits without a render. */
  #markSelected() {
    if (!this.rendered) return;
    const selected = new Set(canvas.tokens.controlled.map((token) => token.id));
    for (const entry of this.element.querySelectorAll('.rc-bar-entry')) entry.classList.toggle('is-selected', selected.has(entry.dataset.tokenId));
  }

  /** Point the entry tooltips toward the screen's open side of the bar. */
  #orient() {
    const rect = this.element.getBoundingClientRect();
    const vertical = this.element.classList.contains('is-vertical');
    const direction = vertical ? (rect.left + rect.width / 2 > window.innerWidth / 2 ? 'LEFT' : 'RIGHT') : rect.top + rect.height / 2 > window.innerHeight / 2 ? 'UP' : 'DOWN';
    for (const entry of this.element.querySelectorAll('.rc-bar-entry')) entry.dataset.tooltipDirection = direction;
  }

  /**
   * Whether the bar stays open instead of shrinking, by the minimize setting and combat state.
   * @returns {boolean} True to keep it open.
   */
  #keepOpen() {
    const mode = game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_MINIMIZE);
    return mode === 'never' || (mode === 'outOfCombat' && !!game.combat?.started);
  }

  /** Open the bar when it should stay open, otherwise let it shrink again. */
  #onCombatChange() {
    if (!this.rendered) return;
    if (this.#keepOpen()) this.#expand();
    else if (!this.element.matches(':hover')) this.#scheduleMinimize();
  }

  /** Shrink the bar shortly after the pointer leaves, when it is docked to a screen edge. */
  #scheduleMinimize() {
    clearTimeout(this.#minimizeTimer);
    if (this.#endDrag || this.#keepOpen() || !this.element.dataset.edge || this.element.classList.contains('is-min')) return;
    this.#minimizeTimer = setTimeout(() => this.#minimize(), 1500);
  }

  /**
   * The screen edge a box touches, or the nearest one within a distance.
   * @param {DOMRect} rect The box.
   * @param {number} [within] Largest gap that still counts.
   * @returns {string|null} `left`, `right`, `top`, `bottom` or null.
   */
  static #edge(rect, within = 1) {
    const right = sidebarLeft();
    const gaps = { left: rect.left, right: right - rect.right, top: rect.top, bottom: window.innerHeight - rect.bottom };
    const edge = Object.keys(gaps).reduce((a, b) => (gaps[b] < gaps[a] ? b : a));
    return gaps[edge] <= within ? edge : null;
  }

  /** Shrink the docked bar to its request button, unless a menu is open or the pointer is still near the bar. */
  #minimize() {
    const rect = this.element.querySelector('.rc-bar').getBoundingClientRect();
    const reach = 3 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const { x, y } = this.#pointer;
    const near = x > rect.left - reach && x < rect.right + reach && y > rect.top - reach && y < rect.bottom + reach;
    if (document.querySelector('#context-menu') || near) this.#scheduleMinimize();
    else this.element.classList.add('is-min');
  }

  /** Bring the shrunk bar back after a pause, so its request button stays still long enough to click. */
  #scheduleExpand() {
    clearTimeout(this.#minimizeTimer);
    const delay = game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_EXPAND_DELAY);
    if (this.element.classList.contains('is-min')) this.#minimizeTimer = setTimeout(() => this.#expand(), delay);
  }

  /** Bring the whole bar back. */
  #expand() {
    clearTimeout(this.#minimizeTimer);
    this.element.classList.remove('is-min');
  }

  /**
   * Move the bar to a saved position, kept on screen and flush to the edge it is docked to.
   * @param {{left: number, top: number, edge: (string|null)}|null} position Saved position.
   */
  #place(position) {
    const style = this.element.style;
    const edge = position?.edge ?? '';
    this.element.dataset.edge = edge;
    if (!position) {
      this.#orient();
      return;
    }
    const { width, height } = this.element.getBoundingClientRect();
    const right = sidebarLeft();
    style.left = `${Math.clamp(edge === 'left' ? 0 : position.left, 0, Math.max(window.innerWidth - width, 0))}px`;
    style.top = `${Math.clamp(edge === 'top' ? 0 : position.top, 0, Math.max(window.innerHeight - height, 0))}px`;
    style.right = style.bottom = '';
    if (edge === 'right') {
      style.left = 'auto';
      style.right = `${window.innerWidth - right}px`;
    }
    if (edge === 'bottom') {
      style.top = 'auto';
      style.bottom = '0px';
    }
    this.#orient();
  }

  /** Dock the bar flush to a screen edge it was dropped near. */
  #snap() {
    const rect = this.element.querySelector('.rc-bar').getBoundingClientRect();
    const edge = RollBar.#edge(rect, Math.min(window.innerWidth, window.innerHeight) * 0.18);
    if (!edge) return;
    const { left, top } = this.element.getBoundingClientRect();
    this.#place({ left, top, edge });
  }

  /**
   * Drag the bar by its handle, dock it to an edge it lands near and save where it ends up.
   * @param {PointerEvent} event The pointer down.
   */
  #onDragStart(event) {
    event.preventDefault();
    const start = this.element.getBoundingClientRect();
    const offset = { x: event.clientX - start.left, y: event.clientY - start.top };
    const move = (moveEvent) => this.#place({ left: moveEvent.clientX - offset.x, top: moveEvent.clientY - offset.y });
    const up = () => {
      this.#endDrag();
      this.#endDrag = null;
      this.#snap();
      const { left, top } = this.element.getBoundingClientRect();
      game.settings.set(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_POSITION, { left, top, edge: this.element.dataset.edge || null });
      if (!this.element.matches(':hover')) this.#scheduleMinimize();
    };
    this.#endDrag = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /**
   * Select a token and pan to it.
   * @param {string} tokenId Token id.
   * @param {boolean} additive Keep the other selected tokens.
   */
  static #focus(tokenId, additive) {
    const token = canvas.tokens.get(tokenId);
    if (!token) return;
    token.control({ releaseOthers: !additive });
    canvas.animatePan(token.center);
  }

  /**
   * Context menu entries of a bar entry.
   * @returns {object[]} Menu entries.
   */
  static #menu() {
    const token = (target) => canvas.scene.tokens.get(target.dataset.tokenId);
    return [
      { label: 'ROLLCALL.RollBar.RequestRoll', icon: '<i class="fa-solid fa-dice-d20"></i>', onClick: (_event, target) => new RequestDialog([token(target)]).render({ force: true }) },
      { label: 'ROLLCALL.RollBar.Target', icon: '<i class="fa-solid fa-bullseye"></i>', onClick: (_event, target) => token(target)?.object?.setTarget(true, { releaseOthers: false }) }
    ];
  }

  /**
   * Open the request dialog for the selected bar tokens, or all of them.
   * @this {RollBar}
   */
  static #onRequestRoll() {
    RequestDialog.open(partyTokens());
  }

  /**
   * Open the settings panel on the Roll Bar tab.
   * @this {RollBar}
   */
  static #onSettings() {
    const panel = new RollCallSettings();
    panel.tabGroups.primary = 'rollbar';
    panel.render({ force: true });
  }
}
