import { MODULE } from '../../constants.mjs';
import { dispositionColor, tierColor } from '../../utils/theme.mjs';
import { FocusMode } from '../focus-mode.mjs';
import { MarkerArt } from '../markers/marker-art.mjs';
import { MarkerEditor } from '../markers/marker-editor.mjs';
import { iconButton, keepKeys, settingFormGroup, settingValue } from './setting-form.mjs';

const { ApplicationV2 } = foundry.applications.api;
const { createFontAwesomeIcon, createFormGroup } = foundry.applications.fields;
const { SchemaField } = foundry.data.fields;

/**
 * All of Roll Call's settings in one tabbed window.
 */
export class RollCallSettings extends ApplicationV2 {
  /**
   * Tabs in order. Each shows the suites assigned to it in `MODULE.SUITES`.
   * @type {object[]}
   */
  static #TABS = [
    { id: 'privacy', icon: 'user-secret' },
    { id: 'dock', icon: 'swords' },
    { id: 'combatTab', icon: 'list-ol' },
    { id: 'initiative', icon: 'dice-d20' },
    { id: 'turns', icon: 'hourglass-half' },
    { id: 'encounter', icon: 'dungeon' },
    { id: 'rollbar', icon: 'users' },
    { id: 'canvas', icon: 'map' },
    { id: 'markers', icon: 'circle-notch' },
    { id: 'cover', icon: 'shield-halved' },
    { id: 'focus', icon: 'eye-low-vision' }
  ];

  /**
   * Settings shown in a sub-panel opened from their parent setting's gear button, keyed by the parent.
   * @type {Object<string, string[]>}
   */
  static #SUBSETTINGS = {
    [MODULE.SETTINGS.BLOOD_COLOR]: [MODULE.SETTINGS.BLOOD_TYPE_COLORS]
  };

  /**
   * Settings shown only while another setting gives them an effect, each with its test.
   * @type {Object<string, function(function(string): *): boolean>}
   */
  static #SHOWN_WHEN = (() => {
    const K = MODULE.SETTINGS;
    const mode = (get) => (get(K.INITIATIVE_ENABLED) ? get(K.INITIATIVE_MODE) : 'standard');
    const standard = (get) => mode(get) === 'standard';
    const notStandard = (get) => !standard(get);
    const notSide = (get) => mode(get) !== 'side';
    const bigMoments = (get) => get(K.BIG_MOMENTS_WHO) !== 'none';
    const autoDefeat = (get) => get(K.AUTO_DEFEAT);
    const stats = (get) => get(K.ENCOUNTER_STATS);
    const healthCanvas = (get) => get(K.HEALTH_CANVAS) !== 'never';
    return {
      [K.FACE_OFF_ROLL]: notStandard,
      [K.FACE_OFF_ROLLER]: notStandard,
      [K.HIDDEN_PICK_CHANCE]: (get) => ['zipper', 'popcorn'].includes(mode(get)),
      [K.INITIATIVE_AUTO_ROLL]: standard,
      [K.INITIATIVE_CONFIRM]: standard,
      [K.INITIATIVE_REVERSE]: (get) => standard(get) || (get(K.ENCOUNTER_ENABLED) && get(K.ROUND_EVENTS_ENABLED)),
      [K.REMINDER_ON_DECK]: standard,
      [K.REMINDER_PAN]: notSide,
      [K.SOUND_NEXT_UP]: standard,
      [K.TURN_EXPIRY]: (get) => get(K.TURN_DURATION) > 0,
      [K.LEGENDARY_PROMPT]: (get) => get(K.DOCK_ENABLED),
      [K.BIG_MOMENTS_ROLLS]: bigMoments,
      [K.BIG_MOMENTS_ON_DEVICE]: bigMoments,
      [K.SOUND_NAT20]: bigMoments,
      [K.SOUND_NAT1]: bigMoments,
      [K.BOSS_PICKER]: (get) => get(K.VS_SCREEN),
      [K.AUTO_DEFEAT_THRESHOLD]: autoDefeat,
      [K.AUTO_DEFEAT_NPC_ONLY]: autoDefeat,
      [K.SOUND_VICTORY]: (get) => get(K.VICTORY_SCREEN),
      [K.RECAP_CHAT_AWARDS]: stats,
      [K.RECAP_SPOTLIGHTS]: stats,
      [K.AWARD_XP]: stats,
      [K.ROLL_BAR_EXPAND_DELAY]: (get) => get(K.ROLL_BAR_MINIMIZE) !== 'never',
      [K.ROLL_BAR_SHOW_STATS]: (get) => get(K.ROLL_BAR_STATS).stats.length > 0,
      [K.INITIATIVE_REQUEST_AUTO]: standard,
      [K.TARGET_LINES_GM]: (get) => get(K.TARGET_LINES) !== 'never',
      [K.HEALTH_TARGETS]: healthCanvas,
      [K.HEALTH_SCALE]: healthCanvas
    };
  })();

  /** @type {Set<string>} Setting keys that do not apply to this world's system, filled at registration. */
  static hidden = new Set();

  /** @type {Map<string, *>} Values of reload settings before this window changed them. */
  #beforeReload = new Map();

  /** @type {Set<string>} Parent settings whose sub-panel is open, kept across re-renders. */
  #open = new Set();

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-settings`,
    classes: ['roll-call', 'rc-settings'],
    tag: 'form',
    window: { title: 'ROLLCALL.Settings.Panel.Title', icon: 'fa-solid fa-swords', contentClasses: ['standard-form'], resizable: true },
    position: { width: 880, height: 720 },
    form: { handler: RollCallSettings.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { addRow: RollCallSettings.#onAddRow, removeRow: RollCallSettings.#onRemoveRow, toggleSub: RollCallSettings.#onToggleSub, pickFocus: RollCallSettings.#onPickFocus }
  };

  /**
   * The registered config of one of Roll Call's settings.
   * @param {string} key Setting key.
   * @returns {object} Setting config.
   */
  static #setting(key) {
    return game.settings.settings.get(`${MODULE.ID}.${key}`);
  }

  /**
   * Whether this user can change a setting here.
   * @param {string} key Setting key.
   * @returns {boolean} Whether it is shown.
   */
  static #editable(key) {
    if (key === MODULE.SETTINGS.DOCK_HIDDEN && !game.user.isGM && game.settings.get(MODULE.ID, MODULE.SETTINGS.DOCK_LOCKED)) return false;
    if (key === MODULE.SETTINGS.FOCUS_OPT_OUT && game.user.isGM) return false;
    if (!game.user.isGM && [MODULE.SETTINGS.COVER_DEBUG, ...MODULE.SUITES.ROLL_BAR.keys].includes(key)) return false;
    return !RollCallSettings.hidden.has(key) && (game.user.isGM || RollCallSettings.#setting(key).scope !== 'world');
  }

  /**
   * Tabs this user sees, each holding only the settings they can change.
   * @returns {{id: string, icon: string, off: boolean, toggle: string|null, groups: object[]}[]} Visible tabs.
   */
  #tabs() {
    return RollCallSettings.#TABS.flatMap((tab) => {
      const suite = Object.values(MODULE.SUITES).find((entry) => entry.tab === tab.id && !entry.master);
      const on = game.settings.get(MODULE.ID, suite.toggle);
      const editable = RollCallSettings.#editable(suite.toggle);
      if (!editable && !on) return [];
      const groups = RollCallSettings.#groups(suite)
        .map(({ header, keys }) => ({ header, keys: keys.filter(RollCallSettings.#editable) }))
        .filter(({ keys }) => keys.length);
      if (!editable && !groups.length) return [];
      return [{ ...tab, off: !on, toggle: editable ? suite.toggle : null, groups }];
    });
  }

  /**
   * A tab's setting groups, with minor suites under their headers.
   * @param {object} suite The tab's master suite.
   * @returns {{header: string|null, keys: string[]}[]} Groups.
   */
  static #groups(suite) {
    const groups = suite.groups.map(({ header, keys }) => ({ header, keys: [...keys] }));
    for (const minor of Object.values(MODULE.SUITES).filter((entry) => entry.master === suite)) {
      if (!game.user.isGM && !game.settings.get(MODULE.ID, minor.toggle)) continue;
      const keys = [minor.toggle, ...minor.keys];
      const group = groups.find(({ header }) => header === minor.header);
      if (group) group.keys.push(...keys);
      else groups.push({ header: minor.header, keys });
    }
    return groups;
  }

  /** @inheritdoc */
  async _renderHTML(_context, _options) {
    const tabs = this.#tabs();
    if (!tabs.length) return [Object.assign(document.createElement('p'), { className: 'hint rc-empty', textContent: _loc('ROLLCALL.Settings.Panel.Empty') })];
    if (!tabs.some((tab) => tab.id === this.tabGroups.primary)) this.tabGroups.primary = tabs[0].id;
    const nav = document.createElement('nav');
    nav.className = 'sheet-tabs tabs vertical rc-scroll';
    nav.append(RollCallSettings.#searchBox(), ...tabs.map((tab) => this.#navItem(tab)));
    const sections = tabs.map((tab) => this.#section(tab));
    return [nav, ...sections, Object.assign(document.createElement('div'), { className: 'rc-search-results', hidden: true })];
  }

  /** @inheritdoc */
  _replaceHTML(result, content, _options) {
    content.replaceChildren(...result);
  }

  /** @inheritdoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.#wireSearch();
    this.#showDependents();
    for (const picker of this.element.querySelectorAll('file-picker[name^="marker"]')) MarkerArt.addButton(picker);
    for (const picker of this.element.querySelectorAll('color-picker')) {
      const threshold = picker.closest('.rc-row')?.querySelector('input[type="number"]')?.value;
      const disposition = picker.name.startsWith(`${MODULE.SETTINGS.MARKER_FRAMES}.`) && picker.name.split('.')[1];
      const fallback = disposition ? dispositionColor(disposition) : threshold != null ? tierColor(Number(threshold)) : null;
      if (!fallback) continue;
      picker.setAttribute('placeholder', fallback);
      picker.querySelector('input[type="text"]').placeholder = fallback;
      if (!picker.value) picker.querySelector('input[type="color"]').value = fallback;
      picker.append(RollCallSettings.#resetButton(picker));
    }
  }

  /**
   * The search field above the tabs.
   * @returns {HTMLElement} Search box.
   */
  static #searchBox() {
    const box = Object.assign(document.createElement('div'), { className: 'rc-search' });
    const input = Object.assign(document.createElement('input'), { type: 'search', placeholder: _loc('ATLAS.Common.Search'), ariaLabel: _loc('ROLLCALL.Settings.Panel.Search') });
    box.append(input, createFontAwesomeIcon('magnifying-glass'));
    return box;
  }

  /**
   * Settings this user sees, by tab, with the text a search matches.
   * @returns {{key: string, tab: string, label: string, tabLabel: string, text: string}[]} Entries.
   */
  #searchIndex() {
    return this.#tabs().flatMap((tab) => {
      const tabLabel = _loc(`ROLLCALL.Settings.Tab.${tab.id}`);
      const keys = [tab.toggle, ...tab.groups.flatMap(({ keys }) => keys)].filter(Boolean);
      return keys.flatMap((key) => {
        const { name, hint } = RollCallSettings.#setting(key);
        if (!name) return [];
        const label = _loc(name);
        return [{ key, tab: tab.id, label, tabLabel, text: `${label} ${hint ? _loc(hint) : ''} ${tabLabel}`.toLowerCase() }];
      });
    });
  }

  /** List matching settings as the GM types, and jump to the one picked. */
  #wireSearch() {
    const input = this.element.querySelector('.rc-search input');
    const list = this.element.querySelector('.rc-search-results');
    const index = this.#searchIndex();
    const close = () => {
      list.hidden = true;
      list.replaceChildren();
    };
    input.addEventListener('input', () => {
      const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (words.join('').length < 2) return close();
      const hits = index.filter((entry) => words.every((word) => entry.text.includes(word))).slice(0, 10);
      list.replaceChildren(
        ...(hits.length
          ? hits.map((hit) => {
              const button = Object.assign(document.createElement('button'), { type: 'button', className: 'rc-search-hit' });
              button.append(Object.assign(document.createElement('span'), { textContent: hit.label }), Object.assign(document.createElement('small'), { textContent: hit.tabLabel }));
              button.addEventListener('click', () => {
                input.value = '';
                close();
                this.#reveal(hit);
              });
              return button;
            })
          : [Object.assign(document.createElement('p'), { className: 'hint', textContent: _loc('ROLLCALL.Settings.Panel.NoResults') })])
      );
      const content = this.element.querySelector('.window-content').getBoundingClientRect();
      const field = input.getBoundingClientRect();
      Object.assign(list.style, { top: `${field.bottom - content.top + 4}px`, left: `${field.left - content.left}px` });
      list.hidden = false;
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        list.querySelector('.rc-search-hit')?.click();
      } else if (event.key === 'Escape' && input.value) {
        event.stopPropagation();
        input.value = '';
        close();
      }
    });
    input.addEventListener('blur', () => setTimeout(() => !list.contains(document.activeElement) && close(), 150));
  }

  /**
   * Open a setting's tab, scroll to it and flash it.
   * @param {{key: string, tab: string}} hit The setting picked.
   */
  #reveal({ key, tab }) {
    this.changeTab(tab, 'primary');
    const section = this.element.querySelector(`section[data-tab="${tab}"]`);
    const target = section?.querySelector(`[data-setting="${key}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.remove('rc-search-flash');
    requestAnimationFrame(() => target.classList.add('rc-search-flash'));
  }

  /**
   * Button clearing a colour field back to its theme default, disabled while the field is already empty.
   * @param {HTMLElement} picker The colour picker.
   * @returns {HTMLButtonElement} Reset button.
   */
  static #resetButton(picker) {
    const reset = iconButton('rotate-left', 'ATLAS.Common.ResetToDefault');
    reset.className = 'icon rc-color-reset';
    reset.disabled = !picker.value;
    reset.addEventListener('click', () => {
      picker.value = null;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    picker.addEventListener('change', () => (reset.disabled = !picker.value));
    return reset;
  }

  /**
   * Navigation item for a tab.
   * @param {{id: string, icon: string}} tab Tab definition.
   * @returns {HTMLAnchorElement} Nav item.
   */
  #navItem(tab) {
    const item = document.createElement('a');
    item.className = tab.id === this.tabGroups.primary ? 'item active' : 'item';
    item.classList.toggle('is-off', tab.off);
    Object.assign(item.dataset, { action: 'tab', group: 'primary', tab: tab.id });
    const label = Object.assign(document.createElement('span'), { textContent: _loc(`ROLLCALL.Settings.Tab.${tab.id}`) });
    item.append(label, createFontAwesomeIcon(tab.icon));
    return item;
  }

  /**
   * Section holding a tab's settings.
   * @param {object} tab Visible tab.
   * @returns {HTMLElement} Tab section.
   */
  #section(tab) {
    const section = document.createElement('section');
    section.className = tab.id === this.tabGroups.primary ? 'tab active' : 'tab';
    Object.assign(section.dataset, { group: 'primary', tab: tab.id });
    section.append(...this.#feature(tab));
    return section;
  }

  /**
   * A section's settings under their group headers.
   * @param {{toggle: string|null, groups: object[]}} tab Visible tab.
   * @returns {HTMLElement[]} Section markup.
   */
  #feature({ toggle, groups: grouped }) {
    const nested = new Set(Object.values(RollCallSettings.#SUBSETTINGS).flat());
    const groups = grouped.flatMap(({ header, keys }) => {
      const shown = keys.filter((key) => !nested.has(key));
      if (!shown.length) return [];
      const rows = this.#rows(shown);
      if (!header) return rows;
      const heading = document.createElement('h4');
      heading.className = 'rc-group-header';
      heading.textContent = _loc(`ROLLCALL.Settings.Group.${header}`);
      return [heading, ...rows];
    });
    if (!toggle) return groups;
    const feature = document.createElement('div');
    feature.className = 'rc-feature';
    const callout = this.#group(toggle);
    callout.classList.add('rc-feature-toggle');
    const body = RollCallSettings.#body(toggle);
    body.append(...groups);
    feature.append(callout, body);
    return [feature];
  }

  /**
   * A group's settings, with each minor suite's own settings in a block that is inert while that suite is off.
   * @param {string[]} keys Setting keys.
   * @returns {HTMLElement[]} Form markup.
   */
  #rows(keys) {
    const rows = [];
    for (const key of keys) {
      const row = this.#withSub(key);
      const minor = Object.values(MODULE.SUITES).find((suite) => suite.master && suite.keys.includes(key));
      if (!minor) rows.push(row);
      else {
        if (rows.at(-1)?.dataset.suite !== minor.toggle) rows.push(RollCallSettings.#body(minor.toggle));
        rows.at(-1).append(row);
      }
    }
    return rows;
  }

  /**
   * Container for the settings beneath a suite's toggle, inert while the suite is off.
   * @param {string} toggle The suite's toggle setting key.
   * @returns {HTMLElement} Empty container.
   */
  static #body(toggle) {
    const body = document.createElement('div');
    body.className = 'rc-feature-body';
    body.dataset.suite = toggle;
    body.inert = !game.settings.get(MODULE.ID, toggle);
    return body;
  }

  /**
   * A setting's form group, with a gear button and its sub-panel when it has sub-settings.
   * @param {string} key Setting key.
   * @returns {HTMLElement} Form markup.
   */
  #withSub(key) {
    const group = this.#group(key);
    const children = (RollCallSettings.#SUBSETTINGS[key] ?? []).filter(RollCallSettings.#editable);
    if (!children.length) return group;
    const open = this.#open.has(key);
    const button = iconButton('gear', 'ROLLCALL.Settings.MoreOptions', { action: 'toggleSub', key });
    button.className = 'rc-sub-toggle rc-btn rc-btn-icon';
    button.ariaExpanded = String(open);
    group.querySelector('.form-fields').append(button);
    const panel = document.createElement('div');
    panel.className = 'rc-sub-panel';
    panel.hidden = !open;
    panel.append(...children.map((child) => this.#group(child)));
    const wrap = document.createElement('div');
    wrap.className = 'rc-sub';
    wrap.append(group, panel);
    return wrap;
  }

  /**
   * A setting's stored value in source form, with colours as CSS strings rather than `Color` objects.
   * @param {string} key Setting key.
   * @returns {*} Value.
   */
  static #stored(key) {
    return RollCallSettings.#setting(key).type.clean(game.settings.get(MODULE.ID, key));
  }

  /**
   * Form markup for one setting.
   * @param {string} key Setting key.
   * @returns {HTMLElement} Form group or fieldset.
   */
  #group(key) {
    const group = this.#control(key);
    group.dataset.setting = key;
    return group;
  }

  /**
   * The inputs of one setting, by its type.
   * @param {string} key Setting key.
   * @returns {HTMLElement} Form group or fieldset.
   */
  #control(key) {
    const setting = RollCallSettings.#setting(key);
    if (key === MODULE.SETTINGS.FOCUS_AREAS) return this.#focusGroup(setting);
    if (key === MODULE.SETTINGS.MARKER_FRAMES) return new MarkerEditor(setting.type, RollCallSettings.#stored(key), RollCallSettings.#stored(MODULE.SETTINGS.MARKER_PLAYERS)).render();
    const value = RollCallSettings.#stored(key);
    if (setting.type instanceof SchemaField) {
      const fieldset = settingFormGroup(setting.type, key, value, this.id);
      if (fieldset.classList.contains('rc-grid')) return fieldset;
      fieldset.classList.toggle('rc-plain', !!fieldset.querySelector(':scope > .rc-rows'));
      const legend = Object.assign(document.createElement('legend'), { textContent: _loc(setting.name) });
      fieldset.prepend(legend, Object.assign(document.createElement('p'), { className: 'hint', textContent: _loc(setting.hint) }));
      return fieldset;
    }
    const stacked = setting.elementType === 'textarea';
    const placeholder = setting.placeholder instanceof Function ? setting.placeholder() : setting.placeholder && _loc(setting.placeholder);
    const group = setting.type.toFormGroup(
      { label: setting.name, hint: setting.hint, rootId: this.id, localize: true, stacked },
      { name: key, value, localize: true, elementType: setting.elementType, placeholder }
    );
    if (stacked) group.querySelector('label').after(group.querySelector('.hint'));
    return group;
  }

  /**
   * Button opening the Focus Mode picker.
   * @param {object} setting The Focus Mode areas setting.
   * @returns {HTMLElement} Form group.
   */
  #focusGroup(setting) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rc-btn';
    button.dataset.action = 'pickFocus';
    button.id = `${this.id}-pickFocus`;
    button.append(createFontAwesomeIcon('eye-slash'), _loc('ROLLCALL.FocusMode.Picker.Button'));
    const group = createFormGroup({ label: setting.name, hint: setting.hint, input: button, localize: true });
    group.querySelector('label').htmlFor = button.id;
    return group;
  }

  /**
   * Values in the form, keyed by setting key.
   * @returns {object} Setting values.
   */
  #readForm() {
    const data = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(this.element).object);
    for (const [key, value] of Object.entries(data)) {
      const { type } = RollCallSettings.#setting(key);
      if (type instanceof SchemaField) data[key] = keepKeys(settingValue(type, value), RollCallSettings.#stored(key));
    }
    return data;
  }

  /**
   * Change the rows of the array a row button edits, save the setting and re-render.
   * @param {HTMLElement} target The row button.
   * @param {Function} change Receives the rows and the array's field.
   */
  async #editRows(target, change) {
    const [key, ...rest] = target.dataset.name.split('.');
    const path = rest.join('.');
    const value = this.#readForm()[key];
    change(foundry.utils.getProperty(value, path), RollCallSettings.#setting(key).type.getField(path));
    await this.#save({ [key]: value });
    this.render();
  }

  /**
   * Append a row with default values to the clicked array.
   * @this {RollCallSettings}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The add button.
   */
  static #onAddRow(_event, target) {
    this.#editRows(target, (rows, field) => rows.push(field.element.getInitialValue()));
  }

  /**
   * Remove the clicked row.
   * @this {RollCallSettings}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The remove button.
   */
  static #onRemoveRow(_event, target) {
    this.#editRows(target, (rows) => rows.splice(Number(target.dataset.index), 1));
  }

  /**
   * Show or hide a setting's sub-panel.
   * @this {RollCallSettings}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The gear button.
   */
  static #onToggleSub(_event, target) {
    const panel = target.closest('.rc-sub').querySelector('.rc-sub-panel');
    panel.hidden = !panel.hidden;
    target.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) this.#open.delete(target.dataset.key);
    else this.#open.add(target.dataset.key);
  }

  /**
   * Minimise the window while the GM picks the areas Focus Mode hides.
   * @this {RollCallSettings}
   */
  static async #onPickFocus() {
    await this.minimize();
    this.element.hidden = true;
    await FocusMode.pick();
    this.element.hidden = false;
    await this.maximize();
    this.render();
  }

  /**
   * Whether a setting this window changed needs a reload to take effect.
   * @returns {boolean} Whether to warn on close.
   */
  #needsReload() {
    return [...this.#beforeReload].some(([key, value]) => JSON.stringify(RollCallSettings.#stored(key)) !== JSON.stringify(value));
  }

  /**
   * Save the given settings that differ from their stored values, noting the first value of any that need a reload.
   * @param {object} values Setting values keyed by setting key.
   * @returns {Promise<string[]>} Keys that changed.
   */
  async #save(values) {
    const changed = Object.entries(values)
      .map(([key, value]) => ({ key, setting: RollCallSettings.#setting(key), value: RollCallSettings.#setting(key).type.clean(value) }))
      .filter(({ key, value }) => JSON.stringify(RollCallSettings.#stored(key)) !== JSON.stringify(value));
    for (const { key, setting } of changed) if (setting.requiresReload && !this.#beforeReload.has(key)) this.#beforeReload.set(key, RollCallSettings.#stored(key));
    await Promise.all(changed.map(({ key, value }) => game.settings.set(MODULE.ID, key, value)));
    return changed.map(({ key }) => key);
  }

  /**
   * Save a setting as soon as its field changes, keeping focus where it is.
   * @this {RollCallSettings}
   */
  static async #onChange() {
    const changed = await this.#save(this.#readForm());
    if (!changed.length) return;
    for (const tab of this.#tabs()) this.element.querySelector(`nav [data-tab="${tab.id}"]`)?.classList.toggle('is-off', tab.off);
    for (const body of this.element.querySelectorAll('.rc-feature-body')) body.inert = !game.settings.get(MODULE.ID, body.dataset.suite);
    this.#showDependents();
  }

  /** Hide each setting that has no effect under the current value of the setting it depends on. */
  #showDependents() {
    const get = (key) => game.settings.get(MODULE.ID, key);
    for (const [key, shown] of Object.entries(RollCallSettings.#SHOWN_WHEN)) {
      const hidden = !shown(get);
      for (const group of this.element.querySelectorAll(`[data-setting="${key}"]`)) (group.closest('.rc-sub') ?? group).hidden = hidden;
    }
  }

  /** @inheritdoc */
  _onClose(options) {
    super._onClose(options);
    if (this.#needsReload()) ui.notifications.warn('ROLLCALL.Settings.Panel.Reload', { localize: true });
  }
}
