import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { stackGroupKey } from '../../utils/card-data.mjs';
import { combatantFor, initiativeMode, onConditionChange, registerDefeatWatcher } from '../../utils/combat.mjs';
import { panToUnowned, rollCallContextOptions } from '../../utils/core-actions.mjs';
import { logEntries } from '../../utils/damage-log.mjs';
import { turnHeld } from '../../utils/dice.mjs';
import { canSee, displayName } from '../../utils/privacy.mjs';
import { promptRoundEvent, removeRoundEvent } from '../../utils/round-events.mjs';
import { onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { sideActive, toggleDone } from '../../utils/sides.mjs';
import { InitiativeModes } from '../initiative/initiative-modes.mjs';
import { RequestDialog } from '../roll-bar/request-dialog.mjs';
import { RoundEvents } from '../turns/round-events.mjs';
import { buildRows, combatantRow, logSections, typeOf } from './rows.mjs';

const CombatTracker = foundry.applications.sidebar.tabs.CombatTracker;
const { renderTemplate } = foundry.applications.handlebars;

/** @type {Set<string>} English filler words a shortened name never starts or ends on. */
const FILLER_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'the', 'to', 'with']);

/**
 * Shorten a name until it fits on one line, keeping whole words and any mask number.
 * @param {string} name Full name.
 * @param {Function} fits Returns whether a candidate string fits.
 * @returns {string} The name, or the longest shortened form that fits.
 */
function shortenName(name, fits) {
  if (fits(name)) return name;
  const [, base, number = ''] = name.match(/^(.*?)((?:\s\d+)?)$/);
  const words = base.split(/\s+/).filter(Boolean);
  const isFiller = (word) => FILLER_WORDS.has(word.toLowerCase());
  for (let count = words.length; count > 0; count--) {
    const kept = words.slice(0, count);
    while (kept.length > 1 && isFiller(kept.at(-1))) kept.pop();
    const content = [...kept];
    while (content.length > 1 && isFiller(content[0])) content.shift();
    if (isFiller(content[0])) continue;
    for (const candidate of new Set([kept.join(' ') + number, content.join(' ') + number])) if (fits(candidate)) return candidate;
  }
  const first = words.find((word) => !isFiller(word)) ?? words[0];
  for (let length = first.length - 1; length > 0; length--) {
    const candidate = `${first.slice(0, length)}\u2026${number}`;
    if (fits(candidate)) return candidate;
  }
  return `${first[0]}\u2026${number}`;
}

/** Roll Call's sidebar combat tracker. */
export class RollCallTracker extends CombatTracker {
  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    classes: ['roll-call', 'rc-tab'],
    actions: {
      switchView: RollCallTracker.#onSwitchView,
      toggleDetail: RollCallTracker.#onToggleDetail,
      toggleGroup: RollCallTracker.#onToggleGroup,
      rowRoll: RollCallTracker.#onRowRoll,
      takeTurn: RollCallTracker.#onTakeTurn,
      toggleDone: RollCallTracker.#onToggleDone,
      addEvent: RollCallTracker.#onAddEvent,
      triggerEvent: RollCallTracker.#onTriggerEvent,
      removeEvent: RollCallTracker.#onRemoveEvent,
      requestRoll: RollCallTracker.#onRequestRoll,
      applyHealth: RollCallTracker.#onApplyHealth,
      removePill: RollCallTracker.#onRemovePill,
      clearFilters: RollCallTracker.#onClearFilters,
      pickOption: RollCallTracker.#onPickOption,
      sideDone: RollCallTracker.#onSideDone
    }
  };

  /** @type {Object<string, string>} Gauge icon for each difficulty tier. */
  static #DIFFICULTY_ICONS = { trivial: 'fa-gauge-min', low: 'fa-gauge-low', moderate: 'fa-gauge', high: 'fa-gauge-high', severe: 'fa-gauge-high', extreme: 'fa-gauge-max' };

  /** @inheritdoc */
  static PARTS = {
    header: { template: MODULE.TEMPLATES.TAB.HEADER },
    toolbar: { template: MODULE.TEMPLATES.TAB.TOOLBAR },
    tracker: { template: MODULE.TEMPLATES.TAB.TRACKER, scrollable: [''] },
    footer: { template: MODULE.TEMPLATES.TAB.FOOTER }
  };

  /** @type {'tracker'|'log'} The open view. */
  #view = 'tracker';

  /** @type {{sides: Set<string>, include: Set<string>, types: Set<string>, names: Set<string>, text: string}} Search and filter state. */
  #filters = { sides: new Set(), include: new Set(), types: new Set(), names: new Set(), text: '' };

  /** @type {Set<string>} Combatant ids whose drawer is open. */
  #open = new Set();

  /** @type {Set<string>} Keys of collapsed groups. */
  #folded = new Set();

  /** @type {Map<string, Combatant[]>} Stacks of the last list render. */
  #stacks = new Map();

  /** @type {boolean} Whether the Log view was scrolled to its end before the last render. */
  #logAtEnd = true;

  /** @type {Set<Actor>} Actors whose rows wait for the batched patch. */
  #pendingActors = new Set();

  /** @type {string|null} Whether the search menu is open, and the text it was built for. */
  #menuFor = null;

  /** @type {{list: HTMLElement, rows: Element[], scrollTop: number, focused: Element|null}|null} The list as last drawn. */
  #drawn = null;

  /**
   * Whether the damage log has a view.
   * @returns {boolean} Whether it does.
   */
  static get #logEnabled() {
    return suiteEnabled(MODULE.SUITES.COMBAT_TAB) && game.settings.get(MODULE.ID, MODULE.SETTINGS.DAMAGE_LOG);
  }

  /** @inheritdoc */
  _initializeApplicationOptions(options) {
    const applicationOptions = super._initializeApplicationOptions(options);
    if (applicationOptions.window.frame) {
      applicationOptions.window.resizable = true;
      applicationOptions.position = { width: 360, height: 640, ...applicationOptions.position };
    }
    return applicationOptions;
  }

  /** @inheritdoc */
  _canRender(options) {
    if (this.rendered && turnHeld(this.viewed)) return false;
    return super._canRender(options);
  }

  /**
   * Render the head, including parts only the system's tracker has.
   * @inheritdoc
   */
  _configureRenderOptions(options) {
    if (options.parts) options.parts = [...new Set(options.parts.map((part) => (part in RollCallTracker.PARTS ? part : 'header')))];
    if (this.rendered && !options.parts && options.renderContext === 'updateCombat' && Array.isArray(options.renderData)) this.#narrowParts(options);
    super._configureRenderOptions(options);
  }

  /**
   * Render only the parts a combat update touches.
   * @param {object} options Render options.
   */
  #narrowParts(options) {
    const changes = options.renderData.map(({ _id, _stats, ...rest }) => rest);
    const keys = new Set(changes.flatMap((data) => Object.keys(data)));
    const moduleFlags = changes.flatMap((data) => Object.keys(data.flags?.[MODULE.ID] ?? {}));
    if ([...keys].every((key) => ['turn', 'round'].includes(key))) options.parts = keys.has('round') ? ['header', 'tracker', 'footer'] : ['tracker', 'footer'];
    else if ([...keys].every((key) => key === 'flags') && changes.every((data) => Object.keys(data.flags).every((scope) => scope === MODULE.ID))) {
      options.parts = moduleFlags.every((flag) => flag === MODULE.FLAGS.CLOCK) ? [] : ['tracker'];
    }
  }

  /** dnd5e calls this on every tracker it finds; the groups here come from the template. */
  renderGroups() {}

  /** pf2e and sf2e call this on every target change to mark their own tracker's rows. */
  refreshTargetDisplay() {}

  /** @inheritdoc */
  async _prepareTrackerContext() {}

  /** @inheritdoc */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    const combat = this.viewed;
    context.isGM = game.user.isGM;
    context.view = this.#view;
    switch (partId) {
      case 'header':
        this.#prepareHeader(context, combat);
        break;
      case 'toolbar':
        context.pills = this.#pills();
        context.text = this.#filters.text;
        context.hidden = this.#view !== 'tracker' || !combat;
        break;
      case 'tracker':
        if (!combat) break;
        if (this.#view === 'log') context.sections = logSections(logEntries(combat));
        else {
          const { rows, stacks } = buildRows(combat, this.#filters, this.#open, this.#folded);
          this.#stacks = stacks;
          context.rows = rows;
          context.filtered = this.#hasFilters();
        }
        break;
      case 'footer':
        this.#prepareFooter(context, combat);
        break;
    }
    return context;
  }

  /**
   * Head: name, encounter switcher, round, rolls and view tabs.
   * @param {object} context Part context, already holding core's combat context.
   * @param {Combat|null} combat The viewed combat.
   */
  #prepareHeader(context, combat) {
    context.name = combat ? combat.name || _loc('ROLLCALL.Tab.Encounter', { index: context.currentIndex }) : null;
    context.round = combat?.started ? combat.round : null;
    context.logEnabled = RollCallTracker.#logEnabled;
    const difficulty = context.isGM && combat ? getAdapter().encounterDifficulty(combat) : null;
    context.difficulty = difficulty && { ...difficulty, icon: RollCallTracker.#DIFFICULTY_ICONS[difficulty.id] ?? 'fa-gauge' };
    context.canAddEvent = context.isGM && suiteEnabled(MODULE.SUITES.ROUND_EVENTS);
  }

  /**
   * Footer: core's turn controls, with the variant modes' End Turn reading Done.
   * @param {object} context Part context, already holding core's combat context.
   * @param {Combat|null} combat The viewed combat.
   */
  #prepareFooter(context, combat) {
    const mode = initiativeMode();
    context.variant = mode !== 'standard';
    if (combat?.started && !context.isGM && mode === 'side') {
      const own = combat.combatants.find((combatant) => combatant.isOwner && sideActive(combatant));
      if (own) context.sideDone = { id: own.id, done: !!own.getFlag(MODULE.ID, MODULE.FLAGS.DONE) };
      context.control = false;
    }
    if (mode === 'zipper' && combat?.getFlag(MODULE.ID, MODULE.FLAGS.SLOT)) context.control = false;
  }

  /**
   * Applied filters as pills.
   * @returns {{kind: string, value: string, label: string, css: string}[]} Pills.
   */
  #pills() {
    const { sides, include, types, names } = this.#filters;
    return [
      ...[...sides].map((value) => ({ kind: 'sides', value, label: _loc(`ROLLCALL.Tab.Filter.${value.capitalize()}`), css: 'is-filter' })),
      ...[...include].map((value) => ({ kind: 'include', value, label: _loc(`ROLLCALL.Tab.Filter.${value.capitalize()}`), css: 'is-filter' })),
      ...[...types].map((value) => ({ kind: 'types', value, label: _loc('ROLLCALL.Tab.Filter.TypePill', { type: value }), css: 'is-accent' })),
      ...[...names].map((value) => ({ kind: 'names', value, label: _loc('ROLLCALL.Tab.Filter.NamePill', { name: value }), css: 'is-accent' }))
    ];
  }

  /**
   * Whether any filter or typed text applies.
   * @returns {boolean} Whether the list is filtered.
   */
  #hasFilters() {
    const { sides, include, types, names, text } = this.#filters;
    return !!(sides.size || include.size || types.size || names.size || text);
  }

  /** @inheritdoc */
  _onCombatCycle(event, target) {
    const combat = game.combats.get(target.dataset.combatId);
    if (combat?.active) return ui.combat.render({ combat });
    return super._onCombatCycle(event, target);
  }

  /** @inheritdoc */
  _getCombatContextOptions() {
    return [
      { label: 'COMBAT.Create', icon: 'fa-solid fa-plus', visible: () => game.user.isGM, onClick: (event) => this._onCombatCreate(event) },
      { label: 'COMBAT.Settings', icon: 'fa-solid fa-gear', visible: () => game.user.isGM, onClick: () => new foundry.applications.apps.CombatTrackerConfig().render({ force: true }) },
      ...super._getCombatContextOptions().map((entry) => ({ ...entry, visible: () => !!this.viewed && entry.visible() }))
    ];
  }

  /** @inheritdoc */
  _createContextMenu(handler, selector, options) {
    options = { ...options, classes: ['roll-call', 'rc-menu'] };
    if (selector !== '.combatant') return super._createContextMenu(handler, selector, options);
    const entries = () => rollCallContextOptions((combatant) => [...this.#stacks.values()].find((stack) => stack.includes(combatant)));
    return super._createContextMenu(entries, '.rc-tab-row[data-combatant-id]', { ...options, hookName: 'getRollCallTabEntryContext', parentClassHooks: false });
  }

  /** @type {ResizeObserver} Shortens Log view names to one line whenever the list is laid out or resized. */
  #nameFit = new ResizeObserver(([{ target }]) => {
    if (!target.clientWidth) return;
    for (const name of target.querySelectorAll('[data-fit]')) {
      const box = name.closest('[data-fit-box]') ?? name;
      name.textContent = shortenName(name.dataset.fit, (text) => {
        name.textContent = text;
        return box.scrollWidth <= box.clientWidth;
      });
    }
  });

  /** @inheritdoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    if (options.parts.includes('tracker') && this.#view === 'log') {
      const list = this.element.querySelector('.rc-tab-list');
      if (this.#logAtEnd) list.scrollTop = list.scrollHeight;
      list.addEventListener('scroll', () => (this.#logAtEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 4), { passive: true });
      this.#nameFit.disconnect();
      this.#nameFit.observe(list);
    }
    if (options.parts.includes('toolbar')) this.#bindSearch();
    const list = this.element.querySelector('.rc-tab-list');
    const { activeElement } = this.element.ownerDocument;
    this.#drawn = list && { list, rows: [...list.children], scrollTop: list.scrollTop, focused: list.contains(activeElement) ? activeElement : null };
  }

  /**
   * Put the rows back in the order they were drawn in, after Dice So Nice moves them.
   * @inheritdoc
   */
  async _postRender(context, options) {
    await super._postRender(context, options);
    if (!this.#drawn) return;
    const { list, rows, scrollTop, focused } = this.#drawn;
    const present = rows.filter((row) => row.parentElement === list);
    const order = [...list.children].filter((child) => present.includes(child));
    if (order.every((child, index) => child === present[index])) return;
    list.prepend(...present);
    list.scrollTop = scrollTop;
    focused?.focus({ preventScroll: true });
  }

  /** Search field listeners: typing filters live and opens the menu, Enter adds a name pill, Escape closes the menu. */
  #bindSearch() {
    const input = this.element.querySelector('.rc-tab-search input');
    if (!input) return;
    const refresh = foundry.utils.debounce(() => {
      if (!input.isConnected) return;
      this.#filters.text = input.value.trim();
      this.render({ parts: ['tracker'] });
      if (this.#filters.text || this.#menuFor !== null) this.#showMenu(input);
    }, 150);
    input.addEventListener('input', refresh);
    input.addEventListener('focus', () => this.#showMenu(input));
    input.addEventListener('blur', () => setTimeout(() => input.isConnected && this.#closeMenu(), 150));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') return this.#closeMenu();
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const term = input.value.trim().toLowerCase();
      if (!term) return;
      this.#filters.names.add(term);
      this.#filters.text = '';
      this.#rerenderFiltered(true);
    });
  }

  /**
   * Fill and open the search menu for the field's text.
   * @param {HTMLInputElement} input The search field.
   */
  async #showMenu(input) {
    const menu = this.element.querySelector('.rc-tab-menu');
    if (!menu) return;
    const text = input.value.trim();
    this.#menuFor = text;
    const html = await renderTemplate(MODULE.TEMPLATES.TAB.MENU, this.#menuContext(text));
    if (this.#menuFor !== text) return;
    menu.innerHTML = html;
    menu.hidden = false;
  }

  /** Close the search menu. */
  #closeMenu() {
    const menu = this.element?.querySelector('.rc-tab-menu');
    if (menu) menu.hidden = true;
    this.#menuFor = null;
  }

  /**
   * Search menu content. Suggestions only come from rows this user can see, by the names they see.
   * @param {string} text Typed text.
   * @returns {object} Menu context.
   */
  #menuContext(text) {
    const { sides, include, types } = this.#filters;
    if (!text) {
      const tick = (kind, value, set) => ({ kind, value, label: _loc(`ROLLCALL.Tab.Filter.${value.capitalize()}`), on: set.has(value) });
      return {
        empty: true,
        sides: ['players', 'allies', 'enemies'].map((value) => tick('sides', value, sides)),
        include: [tick('include', 'defeated', include), ...(game.user.isGM ? [{ ...tick('include', 'hidden', include), gm: true }] : [])]
      };
    }
    const term = text.toLowerCase();
    const visible = (this.viewed?.combatants.contents ?? []).filter((combatant) => combatant.visible);
    const typeCounts = new Map();
    for (const combatant of visible) {
      const type = typeOf(combatant);
      if (type?.toLowerCase().includes(term)) typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    }
    const adapter = getAdapter();
    const groups = [...this.#stacks.values()]
      .filter((members) => stackGroupKey(members) && canSee(game.user, members[0], 'name'))
      .map((members) => ({ id: members[0].id, label: adapter.groupLabel(members[0]) ?? displayName(game.user, members[0], { numbered: false }), group: true }));
    const combatants = [...groups, ...visible.map((combatant) => ({ id: combatant.id, label: displayName(game.user, combatant) }))]
      .filter((entry) => entry.label.toLowerCase().includes(term))
      .slice(0, 8);
    return {
      text,
      types: [...typeCounts].map(([value, count]) => ({ kind: 'types', value, label: value, count, on: types.has(value) })),
      combatants
    };
  }

  /**
   * Re-render after a filter change: toolbar and list, keeping focus in the search field.
   * @param {boolean} [focus] Put focus back in the field.
   */
  async #rerenderFiltered(focus = false) {
    await this.render({ parts: ['toolbar', 'tracker'] });
    if (focus) this.element.querySelector('.rc-tab-search input')?.focus();
  }

  /** @inheritdoc */
  _attachFrameListeners() {
    super._attachFrameListeners();
    this.element.addEventListener('pointerdown', (event) => {
      if (event.target.closest('.rc-tab-menu')) event.preventDefault();
    });
    this.element.addEventListener('dblclick', (event) => {
      const badge = event.target.closest('[data-edit-initiative]');
      if (badge) this.#editInitiative(badge);
    });
  }

  /**
   * Patch the rows of an actor whose health or statuses changed.
   * @param {Actor} actor The changed actor.
   */
  patchActor(actor) {
    if (!this.rendered || this.#view !== 'tracker' || !this.viewed?.combatants.some((combatant) => combatant.actor === actor)) return;
    this.#pendingActors.add(actor);
    this.#flushPatches();
  }

  /** Patch every waiting actor's rows in one pass. */
  #flushPatches = foundry.utils.debounce(async () => {
    const actors = [...this.#pendingActors];
    this.#pendingActors.clear();
    const combat = this.viewed;
    if (!combat || !this.rendered) return;
    const grouped = [...this.#stacks.values()].some((members) => stackGroupKey(members) && members.some((member) => actors.includes(member.actor)));
    if (grouped) return this.render({ parts: ['tracker'] });
    const detailLines = game.settings.get(MODULE.ID, MODULE.SETTINGS.COMBAT_TAB_DETAIL);
    for (const combatant of combat.combatants.filter((entry) => actors.includes(entry.actor))) {
      const element = this.element.querySelector(`.rc-tab-row[data-combatant-id="${combatant.id}"]`);
      if (!element) continue;
      const row = combatantRow(combat, combatant, { open: this.#open, detailLines });
      const html = await renderTemplate(MODULE.TEMPLATES.TAB.ROW, { row, isGM: game.user.isGM });
      element.replaceWith(foundry.utils.parseHTML(html));
    }
  }, 50);

  /**
   * Switch between the Tracker and Log views.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The tab.
   */
  static #onSwitchView(_event, target) {
    this.#view = target.dataset.view;
    this.#logAtEnd = true;
    this.render({ parts: ['header', 'toolbar', 'tracker'] });
  }

  /**
   * Open or close a row's GM drawer.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onToggleDetail(_event, target) {
    const id = combatantFor(target, this.viewed)?.id;
    if (!id) return;
    if (this.#open.has(id)) this.#open.delete(id);
    else this.#open.add(id);
    this.render({ parts: ['tracker'] });
  }

  /**
   * Collapse or expand a group's member rows.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onToggleGroup(_event, target) {
    const key = target.dataset.groupKey;
    if (this.#folded.has(key)) this.#folded.delete(key);
    else this.#folded.add(key);
    this.render({ parts: ['tracker'] });
  }

  /**
   * Swap an initiative badge for a text field; `+n` and `-n` change the value.
   * A group row sets every member.
   * @param {HTMLElement} target The badge.
   */
  #editInitiative(target) {
    if (!game.user.isGM) return;
    const row = target.closest('[data-combatant-id], [data-member-ids]');
    const ids = row.dataset.memberIds?.split(',') ?? [row.dataset.combatantId];
    const combatant = this.viewed.combatants.get(ids[0]);
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.className = 'rc-tab-init-input';
    input.value = combatant.initiative ?? '';
    input.ariaLabel = _loc('ROLLCALL.Tab.InitiativeEdit');
    target.replaceWith(input);
    input.focus();
    input.select();
    input.addEventListener('keydown', (keyEvent) => {
      if (!['Escape', 'Enter'].includes(keyEvent.key)) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      if (keyEvent.key === 'Escape') input.value = String(combatant.initiative ?? '');
      input.blur();
    });
    input.addEventListener('blur', async () => {
      const raw = input.value.trim();
      if (raw !== String(combatant.initiative ?? '')) {
        const delta = /^[+-]/.test(raw);
        const value = (base) => (raw ? (delta ? (base ?? 0) + Number(raw) : Number(raw.replace(/^=/, ''))) : null);
        if (raw === '' || Number.isFinite(value(0)))
          await this.viewed.updateEmbeddedDocuments(
            'Combatant',
            ids.map((_id) => ({ _id, initiative: value(this.viewed.combatants.get(_id).initiative) }))
          );
      }
      this.render({ parts: ['tracker'] });
    });
  }

  /**
   * Roll initiative for a row's combatant, or for a group row's first member, whose roll the group shares.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onRowRoll(_event, target) {
    const [faceId] = target.closest('[data-member-ids]')?.dataset.memberIds.split(',') ?? [];
    getAdapter().rollInitiative(faceId ? this.viewed.combatants.get(faceId) : combatantFor(target, this.viewed));
  }

  /**
   * Claim the open Zipper or Popcorn slot for a row's combatant.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onTakeTurn(_event, target) {
    InitiativeModes.takeTurn(combatantFor(target, this.viewed));
  }

  /**
   * Mark a row's combatant, or every member of a group row, done with its side turn, or undo it.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onToggleDone(_event, target) {
    const ids = target.closest('[data-member-ids]')?.dataset.memberIds.split(',');
    toggleDone(ids ? ids.map((id) => this.viewed.combatants.get(id)) : [combatantFor(target, this.viewed)]);
  }

  /**
   * Footer Done for a player in Side mode.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onSideDone(_event, target) {
    toggleDone([this.viewed.combatants.get(target.dataset.doneId)]);
  }

  /**
   * Open the dialog that schedules a round event.
   * @this {RollCallTracker}
   */
  static #onAddEvent() {
    promptRoundEvent(this.viewed);
  }

  /**
   * Give a round event its turn.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onTriggerEvent(_event, target) {
    RoundEvents.trigger(this.viewed, target.closest('[data-event-id]').dataset.eventId);
  }

  /**
   * Remove a round event.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onRemoveEvent(_event, target) {
    removeRoundEvent(this.viewed, target.closest('[data-event-id]').dataset.eventId);
  }

  /**
   * Open the roll bar's request dialog for a row's token, or every token in a group row.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onRequestRoll(_event, target) {
    const memberIds = target.closest('[data-member-ids]')?.dataset.memberIds.split(',');
    const combatants = memberIds ? memberIds.map((id) => this.viewed?.combatants.get(id)) : [combatantFor(target, this.viewed)];
    const tokens = combatants.map((combatant) => combatant?.token).filter(Boolean);
    if (tokens.length) new RequestDialog(tokens).render({ force: true });
  }

  /**
   * Apply the drawer's amount as damage or healing through the system.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The Damage or Heal button.
   */
  static async #onApplyHealth(_event, target) {
    const combatant = combatantFor(target, this.viewed);
    const input = target.closest('.rc-tab-drawer').querySelector('input[name="amount"]');
    const amount = Math.abs(Number(input.value));
    if (!combatant?.actor || !amount) return;
    try {
      await getAdapter().applyHealthChange(combatant.actor, target.dataset.mode === 'heal' ? -amount : amount, combatant.token);
    } catch (err) {
      ATLAS.log(1, 'Apply health failed:', err);
    }
  }

  /**
   * Remove one filter pill.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The pill's remove button.
   */
  static #onRemovePill(_event, target) {
    this.#filters[target.dataset.kind]?.delete(target.dataset.value);
    this.#rerenderFiltered();
  }

  /**
   * Clear every pill and the typed text.
   * @this {RollCallTracker}
   */
  static #onClearFilters() {
    for (const kind of ['sides', 'include', 'types', 'names']) this.#filters[kind].clear();
    this.#filters.text = '';
    this.#rerenderFiltered(true);
  }

  /**
   * Pick a search menu option: tick a filter, add the typed name, or jump to a combatant.
   * @this {RollCallTracker}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The option.
   */
  static #onPickOption(_event, target) {
    const { kind, value } = target.dataset;
    if (kind === 'combatant') {
      this.#jumpTo(value);
      return;
    }
    if (kind === 'names') {
      this.#filters.names.add(value.toLowerCase());
      this.#filters.text = '';
    } else {
      const set = this.#filters[kind];
      if (set.has(value)) set.delete(value);
      else set.add(value);
      if (kind === 'types') this.#filters.text = '';
    }
    this.#rerenderFiltered(true);
  }

  /**
   * Scroll to a combatant's row, flash it and pan to its token.
   * @param {string} id Combatant id.
   */
  async #jumpTo(id) {
    const combatant = this.viewed.combatants.get(id);
    if (combatant) this.#folded.delete(getAdapter().groupKey(combatant));
    this.#filters.text = '';
    await this.#rerenderFiltered();
    const eventId = combatant?.getFlag(MODULE.ID, MODULE.FLAGS.EVENT) ?? id;
    const row = this.element.querySelector(`.rc-tab-row:is([data-combatant-id="${id}"], [data-event-id="${eventId}"])`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.classList.add('is-flash');
    if (combatant?.token?.object?.visible) this._onPanToCombatant(combatant);
  }

  /** @inheritdoc */
  _onCombatantMouseDown(event, target) {
    if (event.target.closest('.rc-tab-drawer, .rc-tab-init') || panToUnowned(event, combatantFor(target, this.viewed))) return;
    return super._onCombatantMouseDown(event, target);
  }
}

/** The Roll Call combat tab: replaces the sidebar's combat tracker when its suite is on. */
export class CombatTab {
  /** Swap the sidebar tracker class and bind the row patch hooks. Runs at init, after the system set its own class. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.COMBAT_TAB)) return;
    registerDefeatWatcher();
    RollCallTracker.getGroupName ??= CONFIG.ui.combat.getGroupName;
    CONFIG.ui.combat = RollCallTracker;
    foundry.applications.handlebars.loadTemplates({ rcTabRow: MODULE.TEMPLATES.TAB.ROW });
    const patch = (actor) => {
      for (const tracker of [ui.combat, ui.combat?.popout]) tracker?.patchActor?.(actor);
    };
    Hooks.on('updateActor', patch);
    onConditionChange(patch);
    Hooks.on(MODULE.HOOKS.DEFEAT_CHANGE, () => ui.combat?.render({ parts: ['tracker'] }));
    Hooks.on('updateToken', (_token, changes) => {
      if ('disposition' in changes || 'name' in changes) ui.combat?.render({ parts: ['tracker'] });
    });
    const { COMBAT_TAB_DETAIL, DOCK_TOKEN_ART, HEALTH_BUCKETS, DEFEATED_NPCS, INITIATIVE_SETUP_ORDER } = MODULE.SETTINGS;
    onSettingChange([COMBAT_TAB_DETAIL, DOCK_TOKEN_ART, HEALTH_BUCKETS, DEFEATED_NPCS, INITIATIVE_SETUP_ORDER], () => ui.combat?.render({ parts: ['tracker'] }));
  }
}
