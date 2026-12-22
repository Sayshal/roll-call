import { MODULE } from '../constants.mjs';
import { onSettingChange, suiteEnabled } from '../utils/settings.mjs';

const { DialogV2, DocumentSheetV2 } = foundry.applications.api;
const { createCheckboxInput, createFontAwesomeIcon, createFormGroup } = foundry.applications.fields;

/** Core interface areas the picker always offers, by selector and label. */
const CORE_AREAS = [
  ['#scene-navigation', 'ROLLCALL.FocusMode.Area.SceneNavigation'],
  ['#players', 'ROLLCALL.FocusMode.Area.Players'],
  ['#hotbar', 'ROLLCALL.FocusMode.Area.Hotbar'],
  ['#camera-views', 'ROLLCALL.FocusMode.Area.CameraViews'],
  ['#chat-notifications', 'ROLLCALL.FocusMode.Area.ChatNotifications']
];

/** Ids of core elements that are never offered as module areas. */
const CORE_IDS = new Set([
  'scene-controls',
  'players',
  'scene-navigation',
  'hotbar',
  'camera-views',
  'chat-notifications',
  'sidebar',
  'loading',
  'notifications',
  'interface',
  'hud',
  'board',
  'pause',
  'tooltip',
  'context-menu'
]);

/** Hides GM-chosen interface areas for players while a started combat runs on the scene they are viewing. */
export class FocusMode {
  /** @type {boolean} Whether focus is applied on this client. */
  static #active = false;

  /** @type {HTMLStyleElement|null} Style element hiding the chosen areas. */
  static #style = null;

  /** @type {boolean} Whether the next entry into focus comes from combat starting. */
  static #starting = false;

  /** @type {string[]} Settings whose change re-applies focus. */
  static #SETTING_KEYS = [MODULE.SETTINGS.FOCUS_ENABLED, MODULE.SETTINGS.FOCUS_AREAS, MODULE.SETTINGS.FOCUS_OPT_OUT, MODULE.SETTINGS.FOCUS_SELECTORS];

  /** Re-evaluate focus on scene and combat changes when the feature is enabled. */
  static register() {
    Hooks.once('ready', FocusMode.#migrate);
    if (!suiteEnabled(MODULE.SUITES.FOCUS)) return;
    const update = foundry.utils.debounce(() => FocusMode.#update(), 50);
    for (const hook of ['canvasReady', 'createCombat', 'updateCombat', 'deleteCombat'])
      Hooks.on(hook, () => {
        FocusMode.#starting = true;
        update();
      });
    onSettingChange(FocusMode.#SETTING_KEYS, () => {
      FocusMode.#exit();
      update();
    });
  }

  /**
   * Once per world, move settings saved before the area picker into picked areas.
   */
  static async #migrate() {
    const { FOCUS_AREAS, FOCUS_CHAT_TAB, FOCUS_CLOSE_SHEETS, FOCUS_ENABLED, FOCUS_OPT_OUT, FOCUS_SELECTORS, HIDE_COMBAT_TAB } = MODULE.SETTINGS;
    const get = (key) => game.settings.get(MODULE.ID, key);
    const set = (key, value) => game.settings.set(MODULE.ID, key, value);
    const optedOut = `${MODULE.ID}.focusOnDevice`;
    if (localStorage.getItem(optedOut) === 'false') await set(FOCUS_OPT_OUT, true);
    localStorage.removeItem(optedOut);
    const world = game.settings.storage.get('world');
    if (!ATLAS.isPrimaryGM || world.getSetting(`${MODULE.ID}.${FOCUS_AREAS}`)) return;
    const old = world.getSetting(`${MODULE.ID}.focusElements`);
    const wasOn = get(FOCUS_ENABLED);
    if (!wasOn && get(HIDE_COMBAT_TAB)) {
      await set(FOCUS_AREAS, []);
      await set(FOCUS_SELECTORS, '');
      await set(FOCUS_ENABLED, true);
      return;
    }
    if (!wasOn && !old) {
      await set(FOCUS_AREAS, []);
      return;
    }
    const elements = old ? (JSON.parse(old._source.value) ?? {}) : { sceneNavigation: true, players: true, sceneControls: true, chatTab: true, sidebarTabs: true, closeSheets: true };
    const areas = [];
    for (const [key, selector] of [
      ['sceneNavigation', '#scene-navigation'],
      ['players', '#players'],
      ['hotbar', '#hotbar'],
      ['cameraViews', '#camera-views']
    ])
      if (elements[key]) areas.push(selector);
    if (elements.sceneControls) for (const control of Object.keys(ui.controls.controls).filter((name) => name !== 'tokens')) areas.push(`#scene-controls-layers li:has([data-control="${control}"])`);
    if (elements.sidebarTabs) for (const tab of Object.keys(ui.sidebar.constructor.TABS).filter((name) => !['chat', 'combat'].includes(name))) areas.push(`#sidebar-tabs li:has([data-tab="${tab}"])`);
    await set(FOCUS_AREAS, areas);
    await set(FOCUS_CHAT_TAB, !!elements.chatTab);
    await set(FOCUS_CLOSE_SHEETS, !!elements.closeSheets);
    const selectors = get(FOCUS_SELECTORS);
    if (!selectors.includes('\n'))
      await set(
        FOCUS_SELECTORS,
        selectors
          .split(',')
          .map((selector) => selector.trim())
          .filter(Boolean)
          .join('\n')
      );
    await old?.delete();
  }

  /**
   * Whether focus mode applies on this client.
   * @returns {boolean} Whether to focus.
   */
  static #shouldFocus() {
    if (game.user.isGM || !game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_ENABLED) || game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_OPT_OUT)) return false;
    return !!game.combats.active?.started;
  }

  /** Enter or leave focus to match the current combat. */
  static #update() {
    const starting = FocusMode.#starting;
    FocusMode.#starting = false;
    const focus = FocusMode.#shouldFocus();
    if (focus === FocusMode.#active) return;
    if (focus) FocusMode.#enter(starting);
    else FocusMode.#exit();
  }

  /**
   * Every selector focus hides: the picked areas, then the GM's extra selectors.
   * @returns {string[]} Selectors.
   */
  static #selectors() {
    const extra = game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_SELECTORS).split('\n');
    return [...game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_AREAS), ...extra].map((selector) => selector.trim()).filter(Boolean);
  }

  /**
   * Hide the chosen areas, and when combat is starting switch the sidebar to chat and offer to close open sheets.
   * @param {boolean} starting Whether combat is starting.
   */
  static #enter(starting) {
    FocusMode.#active = true;
    const selectors = FocusMode.#selectors();
    FocusMode.#style = document.head.appendChild(document.createElement('style'));
    FocusMode.#style.textContent = selectors.map((selector) => `body ${selector} { display: none !important; }`).join('\n');
    if (canvas.ready && selectors.some((selector) => selector.startsWith('#scene-controls-layers'))) canvas.tokens.activate();
    const tab = ui.sidebar.tabGroups.primary;
    const tabHidden = document.querySelector(`#sidebar-tabs [data-tab="${tab}"]`)?.checkVisibility() === false;
    if (tabHidden || (starting && game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_CHAT_TAB))) ui.sidebar.changeTab('chat', 'primary');
    if (starting && game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_CLOSE_SHEETS)) FocusMode.#promptCloseSheets();
  }

  /** Restore everything focus hid. */
  static #exit() {
    FocusMode.#active = false;
    FocusMode.#style?.remove();
    FocusMode.#style = null;
  }

  /**
   * Interface areas on screen the GM can pick.
   * @returns {Array<{selector: string, label: string, element: HTMLElement}>} Areas.
   */
  static #areas() {
    const areas = CORE_AREAS.map(([selector, label]) => ({ selector, label: _loc(label), element: document.querySelector(selector) }));
    for (const button of document.querySelectorAll('#scene-controls-layers [data-control]:not([data-control="tokens"])'))
      areas.push({ selector: `#scene-controls-layers li:has([data-control="${button.dataset.control}"])`, label: button.ariaLabel, element: button });
    for (const button of document.querySelectorAll('#sidebar-tabs [data-tab]:not([data-tab="chat"])'))
      areas.push({ selector: `#sidebar-tabs li:has([data-tab="${button.dataset.tab}"])`, label: button.ariaLabel, element: button });
    const columns = '#interface, #ui-left-column-1, #ui-left-column-2, #ui-top, #ui-bottom, #ui-right-column-1';
    const added = [...document.querySelectorAll(columns)].flatMap((column) => [...column.children]).concat([...document.body.children]);
    for (const element of added) {
      if (!element.id || CORE_IDS.has(element.id) || element.id.startsWith('ui-') || element.matches('.application, .rc-focus-picker')) continue;
      areas.push({ selector: `#${CSS.escape(element.id)}`, label: element.id.replace(/[-_]+/g, ' '), element });
    }
    return areas.filter(({ element }) => {
      if (!element?.checkVisibility()) return false;
      const { width, height } = FocusMode.#bounds(element);
      return width && height;
    });
  }

  /**
   * Screen box around what an element shows, so stretched containers paint only their content.
   * @param {HTMLElement} element The area's element.
   * @returns {DOMRect} Box.
   */
  static #bounds(element) {
    const parts = [...element.querySelectorAll('li, section, button, a, input, img, prose-mirror')]
      .filter((part) => part.checkVisibility({ visibilityProperty: true }))
      .map((part) => part.getBoundingClientRect())
      .filter((rect) => rect.width && rect.height);
    if (!parts.length) return element.getBoundingClientRect();
    const left = Math.min(...parts.map((rect) => rect.left));
    const top = Math.min(...parts.map((rect) => rect.top));
    return new DOMRect(left, top, Math.max(...parts.map((rect) => rect.right)) - left, Math.max(...parts.map((rect) => rect.bottom)) - top);
  }

  /**
   * Let the GM drag a box out of the way of the areas under it.
   * @param {HTMLElement} box The box.
   */
  static #draggable(box) {
    box.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button')) return;
      const { left, top } = box.getBoundingClientRect();
      const [dx, dy] = [event.clientX - left, event.clientY - top];
      const move = (moved) => Object.assign(box.style, { left: `${moved.clientX - dx}px`, top: `${moved.clientY - dy}px`, translate: 'none' });
      box.setPointerCapture(event.pointerId);
      box.addEventListener('pointermove', move);
      box.addEventListener('pointerup', () => box.removeEventListener('pointermove', move), { once: true });
    });
  }

  /**
   * A clickable box over one interface area, pressed while the area is picked.
   * @param {{selector: string, label: string, element: HTMLElement}} area The area.
   * @param {Set<string>} hidden Picked selectors, changed on click.
   * @returns {HTMLButtonElement} The box.
   */
  static #areaButton({ selector, label, element }, hidden) {
    const { left, top, width, height } = FocusMode.#bounds(element);
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'rc-focus-area', ariaLabel: label });
    Object.assign(button.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    button.dataset.tooltip = label;
    button.append(Object.assign(document.createElement('span'), { textContent: label }));
    const show = () => {
      button.classList.toggle('is-hidden', hidden.has(selector));
      button.ariaPressed = String(hidden.has(selector));
    };
    button.addEventListener('click', () => {
      if (!hidden.delete(selector)) hidden.add(selector);
      show();
    });
    show();
    return button;
  }

  /**
   * Paint each pickable interface area, and let the GM click areas to hide or show them during combat. Saves on Done.
   * @returns {Promise<boolean>} Whether the GM saved.
   */
  static pick() {
    const hidden = new Set(game.settings.get(MODULE.ID, MODULE.SETTINGS.FOCUS_AREAS));
    const overlay = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'roll-call rc-focus-picker' }));
    overlay.append(...FocusMode.#areas().map((area) => FocusMode.#areaButton(area, hidden)));
    const bar = Object.assign(document.createElement('div'), { className: 'rc-focus-bar rc-panel' });
    const done = Object.assign(document.createElement('button'), { type: 'button', className: 'rc-btn-primary' });
    done.append(createFontAwesomeIcon('check'), _loc('ATLAS.Common.Confirm'));
    const cancel = Object.assign(document.createElement('button'), { type: 'button', className: 'rc-btn' });
    cancel.append(createFontAwesomeIcon('xmark'), _loc('ATLAS.Common.Cancel'));
    const actions = Object.assign(document.createElement('div'), { className: 'rc-focus-actions rc-footer' });
    actions.append(cancel, done);
    bar.append(
      Object.assign(document.createElement('h3'), { textContent: _loc('ROLLCALL.Settings.FocusAreas.Name') }),
      Object.assign(document.createElement('p'), { textContent: _loc('ROLLCALL.FocusMode.Picker.Hint') }),
      actions
    );
    FocusMode.#draggable(bar);
    overlay.append(bar);
    return new Promise((resolve) => {
      const finish = async (save) => {
        overlay.remove();
        if (save) await game.settings.set(MODULE.ID, MODULE.SETTINGS.FOCUS_AREAS, [...hidden]);
        resolve(save);
      };
      done.addEventListener('click', () => finish(true));
      cancel.addEventListener('click', () => finish(false));
    });
  }

  /** Ask the player which open sheets to close. */
  static async #promptCloseSheets() {
    const sheets = [...foundry.applications.instances.values(), ...Object.values(ui.windows)].filter(
      (app) => (app instanceof DocumentSheetV2 || app instanceof foundry.appv1.api.DocumentSheet) && app.rendered
    );
    if (!sheets.length) return;
    const groups = sheets.map((sheet) => {
      const input = createCheckboxInput({ name: sheet.id, value: false });
      return createFormGroup({ label: sheet.title, input }).outerHTML;
    });
    const keep = await DialogV2.wait({
      window: { title: 'ROLLCALL.FocusMode.CloseSheets.Title', icon: 'fa-solid fa-book' },
      classes: ['roll-call', 'rc-close-sheets'],
      content: `<p class="hint">${_loc('ROLLCALL.FocusMode.CloseSheets.Hint')}</p>${groups.join('')}`,
      buttons: [
        { action: 'cancel', label: 'ATLAS.Common.Cancel', icon: 'fa-solid fa-xmark', class: 'rc-btn' },
        {
          action: 'closeSheets',
          label: 'ROLLCALL.FocusMode.CloseSheets.Close',
          icon: 'fa-solid fa-check',
          class: 'rc-btn-primary',
          default: true,
          callback: (_event, button) => new foundry.applications.ux.FormDataExtended(button.form).object
        }
      ],
      rejectClose: false
    });
    if (!keep || keep === 'cancel') return;
    for (const sheet of sheets) if (!keep[sheet.id]) sheet.close();
  }
}
