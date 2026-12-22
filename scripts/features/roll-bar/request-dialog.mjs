import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { partyTokens, Requests, statusName } from './requests.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Roll modes the request offers, in core's order. */
const ROLL_MODES = ['public', 'gm', 'blind', 'self'];

/** Recent requests kept for one-click reuse. */
const RECENT_LIMIT = 4;

/**
 * The token documents of tokens that have an actor.
 * @param {Token[]|Set<Token>} tokens Tokens.
 * @returns {TokenDocument[]} Documents.
 */
const actorTokens = (tokens) => [...tokens].map((token) => token.document).filter((token) => token.actor);

/** GM form for a group roll request: the request on the left, every roll on the right. */
export class RequestDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {TokenDocument[]} Tokens asked to roll. */
  #tokens;

  /** @type {object} Values of the form's fields, kept across renders. */
  #form;

  /** @type {object|undefined} Item card the request came from. */
  #origin;

  /** @type {Set<string>} Picked type ids. */
  #types;

  /** @type {string} `request` or `contest`. */
  #mode = 'request';

  /** @type {{A: TokenDocument[], B: TokenDocument[]}} Contest sides. */
  #sides;

  /** @type {{A: Set<string>, B: Set<string>}} Each contest side's rolls. */
  #sideTypes = { A: new Set(), B: new Set() };

  /** @type {string} Contest side the roll list fills. */
  #filling = 'A';

  /** @type {object|null} Picked common contest. */
  #contest = null;

  /** @type {number|null} Index of the roll group tab shown, or null for the one holding the picked roll. */
  #tab = null;

  /**
   * @param {TokenDocument[]} tokens Tokens asked to roll.
   * @param {object} [options] Application options.
   * @param {object} [options.preset] Request options the form starts with: types, dc, showDC, flavor.
   */
  constructor(tokens, { preset = {}, ...options } = {}) {
    super(options);
    const defaults = game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_DEFAULTS);
    this.#tokens = [...new Set(tokens)];
    this.#origin = preset.origin;
    this.#form = {
      dc: preset.dc ?? defaults.dc ?? null,
      flavor: preset.flavor ?? '',
      showDC: preset.showDC ?? defaults.showDC ?? false,
      rollNpcs: defaults.rollNpcs ?? false,
      group: null,
      rollMode: preset.rollMode ?? defaults.rollMode ?? 'public'
    };
    this.#types = new Set(preset.types ?? []);
    const targets = actorTokens(game.user.targets);
    this.#sides = { A: this.#tokens.filter((token) => !targets.includes(token)), B: targets };
  }

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-request`,
    classes: ['roll-call', 'rc-request-dialog'],
    tag: 'form',
    window: { title: 'ROLLCALL.Request.Title', icon: 'fa-solid fa-dice-d20', resizable: true },
    position: { width: 640 },
    form: { handler: RequestDialog.#onSubmit, closeOnSubmit: true },
    actions: {
      removeToken: RequestDialog.#onRemoveToken,
      addSelected: RequestDialog.#onAddSelected,
      addParty: RequestDialog.#onAddParty,
      addLast: RequestDialog.#onAddLast,
      clearTokens: RequestDialog.#onClearTokens,
      saveMacro: RequestDialog.#onSaveMacro,
      setDC: RequestDialog.#onSetDC,
      pickRecent: RequestDialog.#onPickRecent,
      setMode: RequestDialog.#onSetMode,
      pickContest: RequestDialog.#onPickContest,
      fillSide: RequestDialog.#onFillSide,
      addSide: RequestDialog.#onAddSide,
      removeSide: RequestDialog.#onRemoveSide
    }
  };

  /** @inheritdoc */
  static PARTS = { form: { template: MODULE.TEMPLATES.ROLL_BAR.DIALOG } };

  /**
   * Open the dialog for the controlled tokens, or the given ones when none are controlled.
   * @param {TokenDocument[]} fallback Tokens used when none are controlled.
   * @param {object} [preset] Request options the form starts with.
   * @returns {RequestDialog} The dialog.
   */
  static open(fallback, preset) {
    const controlled = actorTokens(canvas.tokens.controlled);
    return new this(controlled.length ? controlled : fallback, { preset }).render({ force: true });
  }

  /** @inheritdoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const defaults = game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_DEFAULTS);
    const adapter = getAdapter();
    const entry = (token) => ({ id: token.id, name: token.name, img: token.texture.src });
    context.tokens = this.#tokens.map(entry);
    context.contest = this.#mode === 'contest';
    const contestable = (id) => !context.contest || !/^(save:|death|recovery)/.test(id);
    context.groups = adapter
      .requestTypes()
      .map((group) => ({
        label: group.label,
        options: Object.entries(group.options)
          .filter(([id]) => contestable(id))
          .map(([id, label]) => ({ id, label, selected: this.#types.has(id) }))
      }))
      .filter((group) => group.options.length);
    if (game.combat && !context.contest) {
      const other = context.groups.find((group) => group.label === 'ROLLCALL.Request.Type.Other');
      const initiative = { id: Requests.INITIATIVE, label: 'ROLLCALL.Request.Type.Initiative', selected: this.#types.has(Requests.INITIATIVE) };
      if (other) other.options.push(initiative);
      else context.groups.unshift({ label: 'ROLLCALL.Request.Type.Other', options: [initiative] });
    }
    const holding = context.groups.findIndex((group) => group.options.some((option) => option.selected));
    context.tab = Math.clamp(this.#tab ?? Math.max(holding, 0), 0, Math.max(context.groups.length - 1, 0));
    if (context.contest) {
      context.contests = this.#contestPresets();
      context.sides = ['A', 'B'].map((key) => ({ key, tokens: this.#sides[key].map(entry), label: `ROLLCALL.Contest.Side${key}` }));
    }
    const picked = JSON.stringify([...this.#types]);
    const known = new Set([Requests.INITIATIVE, ...adapter.requestTypes().flatMap((group) => Object.keys(group.options))]);
    const usable = (type) => known.has(type) || type.startsWith('dice:');
    context.recent = (defaults.recent ?? [])
      .filter((types) => types.every(usable))
      .map((types) => ({ ids: JSON.stringify(types), label: types.map((type) => Requests.typeLabel(type)).join(' / '), picked: JSON.stringify(types) === picked }));
    const { dc, flavor, showDC, rollNpcs, group, rollMode } = this.#form;
    Object.assign(context, { dc, flavor, showDC, rollNpcs, group });
    context.presets = adapter.dcPresets(this.#tokens.map((token) => token.actor).filter(Boolean));
    context.customDC = context.presets.some((preset) => preset.dc === context.dc) ? null : context.dc;
    context.rollModes = ROLL_MODES.map((id) => ({ id, ...CONFIG.ChatMessage.modes[id], selected: id === rollMode }));
    return context;
  }

  /** @inheritdoc */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    if (this.position.width > window.innerWidth) this.setPosition({ width: window.innerWidth });
    this.element.addEventListener('input', (event) => {
      if (event.target.name === 'dc') this.#refresh();
    });
  }

  /** @inheritdoc */
  _onRender(context, options) {
    super._onRender(context, options);
    this.element.querySelector('.rc-request-list').addEventListener('click', (event) => this.#onPickType(event));
    const search = this.element.querySelector('.rc-request-search');
    search.addEventListener('input', () => this.#filter(search.value));
    this.element.querySelector('.rc-request-tabs').addEventListener('click', (event) => {
      const tab = event.target.closest('[data-tab]');
      if (!tab) return;
      this.#tab = Number(tab.dataset.tab);
      search.value = '';
      this.#filter('');
    });
    this.#filter('');
    const custom = this.element.querySelector('.rc-request-custom input');
    custom?.addEventListener('change', () => this.#pickFormula(custom));
    custom?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      this.#pickFormula(custom);
    });
    this.#refresh();
  }

  /**
   * Pick a roll; Ctrl-click adds or drops it so each player chooses.
   * @param {PointerEvent} event The click.
   */
  #onPickType(event) {
    const item = event.target.closest('.rc-request-item');
    if (!item) return;
    const type = item.dataset.type;
    const contest = this.#mode === 'contest';
    const picked = contest ? this.#sideTypes[this.#filling] : this.#types;
    if (event.ctrlKey || event.metaKey) {
      if (picked.has(type)) picked.delete(type);
      else picked.add(type);
    } else {
      picked.clear();
      picked.add(type);
    }
    if (contest) this.#contest = null;
    this.#refresh();
  }

  /**
   * Pick a custom dice formula when it parses; actor data such as `@abilities.str.mod` fills in per row.
   * @param {HTMLInputElement} input The formula field.
   */
  #pickFormula(input) {
    const formula = input.value.trim();
    const valid = !formula || Roll.validate(formula);
    input.classList.toggle('is-invalid', !valid);
    if (!formula || !valid) return;
    this.#types.clear();
    this.#types.add(`dice:${formula}`);
    this.#refresh();
  }

  /**
   * Common contests: the system's, plus Hide when it has Stealth against passive Perception.
   * @returns {object[]} Presets.
   */
  #contestPresets() {
    const adapter = getAdapter();
    const stealth = adapter.stealthRequest();
    const presets = adapter.contestPresets();
    if (stealth) presets.push({ id: 'hide', label: 'ROLLCALL.Contest.Preset.Hide', a: [stealth.type], b: [], outcome: null, stealth: true });
    return presets;
  }

  /**
   * Show the active tab's rolls, or every roll matching the search across all tabs.
   * @param {string} query Search text.
   */
  #filter(query) {
    const needle = query.trim().toLocaleLowerCase();
    const active = String(this.#tab ?? this.element.querySelector('.rc-request-tabs .is-on')?.dataset.tab ?? 0);
    for (const tab of this.element.querySelectorAll('.rc-request-tabs [data-tab]')) tab.classList.toggle('is-on', !needle && tab.dataset.tab === active);
    for (const group of this.element.querySelectorAll('.rc-request-group')) {
      group.classList.toggle('is-searching', !!needle);
      if (!needle) {
        group.hidden = group.dataset.tab !== active;
        for (const item of group.querySelectorAll('.rc-request-item')) item.hidden = false;
        continue;
      }
      let shown = 0;
      for (const item of group.querySelectorAll('.rc-request-item')) {
        const match = item.textContent.toLocaleLowerCase().includes(needle);
        item.hidden = !match;
        shown += match;
      }
      group.hidden = !shown;
    }
  }

  /** Sync picked rolls, DC presets, each token's bonus and chance, and the send label. */
  #refresh() {
    if (this.#mode === 'contest') {
      this.#refreshContest();
      return;
    }
    const element = this.element;
    const dc = this.#dc();
    for (const item of element.querySelectorAll('.rc-request-item')) {
      item.classList.toggle('is-picked', this.#types.has(item.dataset.type));
      item.setAttribute('aria-pressed', this.#types.has(item.dataset.type));
    }
    const dcs = element.querySelector('.rc-request-dcs');
    dcs.classList.toggle('is-off', this.#noDC());
    for (const control of dcs.querySelectorAll('button, input')) control.disabled = this.#noDC();
    if (!this.#noDC()) for (const button of element.querySelectorAll('[data-action="setDC"]')) button.classList.toggle('is-on', Number(button.dataset.dc) === dc);
    const picked = JSON.stringify([...this.#types]);
    for (const tag of element.querySelectorAll('[data-action="pickRecent"]')) tag.classList.toggle('is-on', tag.dataset.types === picked);
    const type = this.#types.size === 1 ? [...this.#types][0] : null;
    for (const row of element.querySelectorAll('.rc-request-tokens [data-token-id]')) {
      const actor = this.#tokens.find((token) => token.id === row.dataset.tokenId)?.actor;
      const bonus = type && actor ? getAdapter().requestBonus(actor, type) : null;
      const chance = bonus != null && dc != null ? getAdapter().passChance(bonus, dc) : null;
      row.querySelector('.rc-request-bonus').textContent = bonus == null ? '' : bonus.signedString();
      const odds = row.querySelector('.rc-request-chance');
      odds.textContent = chance == null ? '' : `${chance}%`;
      odds.dataset.tier = chance >= 60 ? 'ok' : chance >= 40 ? 'warn' : 'crit';
    }
    const label = [...this.#types].map((id) => Requests.typeLabel(id)).join(' / ');
    const send = element.querySelector('.rc-request-send');
    send.disabled = !this.#types.size;
    send.querySelector('span').textContent = label ? [label, dc != null ? _loc('ROLLCALL.Request.DCValue', { dc }) : null].filter(Boolean).join(' ') : _loc('ROLLCALL.Request.Send');
  }

  /** Sync each side's rolls, the picked contest, the outcome line and the send label. */
  #refreshContest() {
    const element = this.element;
    for (const item of element.querySelectorAll('.rc-request-item')) {
      item.classList.toggle('is-picked-a', this.#sideTypes.A.has(item.dataset.type));
      item.classList.toggle('is-picked-b', this.#sideTypes.B.has(item.dataset.type));
    }
    const dc = this.#contestDC();
    for (const side of element.querySelectorAll('.rc-contest-side')) {
      const key = side.dataset.side;
      side.classList.toggle('is-filling', key === this.#filling);
      let labels = [...this.#sideTypes[key]].map((type) => Requests.typeLabel(type));
      if (dc && key === this.#contest.dc.side) labels = [_loc('ROLLCALL.Request.DCValue', { dc: dc.value ?? '?' })];
      if (key === 'B' && this.#contest?.stealth) labels = [_loc(getAdapter().stealthRequest()?.observerLabel ?? '')];
      side.querySelector('.rc-contest-picks').replaceChildren(...labels.map((label) => Object.assign(document.createElement('span'), { className: 'rc-request-tag is-on', textContent: label })));
    }
    for (const fill of element.querySelectorAll('[data-action="fillSide"]')) fill.classList.toggle('is-on', fill.dataset.side === this.#filling);
    for (const tag of element.querySelectorAll('[data-action="pickContest"]')) tag.classList.toggle('is-on', tag.dataset.contest === this.#contest?.id);
    const outcome = element.querySelector('.rc-contest-outcome');
    const result = this.#contest?.outcome;
    const targets = result ? this.#sides[dc?.roller ?? result.target] : [];
    outcome.hidden = !targets.length;
    if (targets.length) {
      const status = statusName(result.status);
      const name = targets.map((token) => token.name).join(', ');
      outcome.querySelector('.rc-request-sec').textContent = _loc({ failed: 'ROLLCALL.Request.Failed', passed: 'ROLLCALL.Request.Passed' }[result.target] ?? 'ROLLCALL.Contest.Winner');
      outcome.querySelector('span:last-child').textContent = _loc(result.remove ? 'ROLLCALL.Contest.Outcome.Remove' : 'ROLLCALL.Contest.Outcome.Apply', { status, name });
    }
    const send = element.querySelector('.rc-request-send');
    send.disabled = !this.#contestReady();
    send.querySelector('span').textContent = _loc('ROLLCALL.Contest.Start', { name: this.#contest ? _loc(this.#contest.label) : _loc('ROLLCALL.Contest.Title') });
  }

  /**
   * A picked preset's sides and DC, or null for a contest.
   * @returns {{roller: string, value: number|null}|null} The DC.
   */
  #contestDC() {
    const dc = this.#contest?.dc;
    if (!dc) return null;
    const actor = this.#sides[dc.side][0]?.actor;
    return { roller: dc.side === 'A' ? 'B' : 'A', value: actor ? dc.value(actor) : null };
  }

  /**
   * Whether the contest can start: Hide needs hiders, any other contest a token and a roll on each side.
   * @returns {boolean} Whether it is ready.
   */
  #contestReady() {
    if (this.#contest?.stealth) return this.#sides.A.length > 0;
    const dc = this.#contestDC();
    if (dc) return dc.value != null && this.#sides[dc.roller].length > 0;
    return this.#sides.A.length > 0 && this.#sides.B.length > 0 && this.#sideTypes.A.size > 0 && this.#sideTypes.B.size > 0;
  }

  /**
   * Post the contest.
   * @param {object} options Shared request options from the form.
   * @returns {Promise|undefined} The posted request.
   */
  #sendContest(options) {
    if (!this.#contestReady()) return ui.notifications.warn('ROLLCALL.Contest.NeedTwo', { localize: true });
    const { flavor, rollMode } = options;
    if (this.#contest?.stealth) {
      const observers = this.#sides.B.map((token) => token.id);
      return Requests.requestRoll(this.#sides.A, { ...options, kind: 'stealth', types: this.#contest.a, observers: observers.length ? observers : undefined, group: null });
    }
    const dc = this.#contestDC();
    if (dc) {
      const types = [...this.#sideTypes[dc.roller]];
      return Requests.requestRoll(this.#sides[dc.roller], { ...options, types, dc: dc.value, title: _loc(this.#contest.label), outcome: this.#contest.outcome, group: null });
    }
    return Requests.contestedRoll(this.#sides.A, this.#sides.B, {
      typeA: [...this.#sideTypes.A],
      typeB: [...this.#sideTypes.B],
      outcome: this.#contest?.outcome,
      title: this.#contest ? _loc(this.#contest.label) : null,
      flavor,
      rollMode
    });
  }

  /**
   * Whether every picked roll sets its own target, so the DC row does not apply.
   * @returns {boolean} Whether it does not.
   */
  #noDC() {
    const free = new Set([Requests.INITIATIVE, ...getAdapter().noDCTypes]);
    return this.#types.size > 0 && [...this.#types].every((type) => free.has(type));
  }

  /**
   * The DC typed into the form, else the picked preset, or null when the picked rolls set their own.
   * @returns {number|null} DC.
   */
  #dc() {
    if (this.#noDC()) return null;
    const value = this.element.querySelector('[name="dc"]')?.value || this.element.querySelector('[data-action="setDC"].is-on')?.dataset.dc;
    return Number.isNumeric(value) ? Number(value) : null;
  }

  /**
   * Request options from the form.
   * @returns {object} Options for `requestRoll`.
   */
  #formOptions() {
    const data = new foundry.applications.ux.FormDataExtended(this.element).object;
    return {
      kind: 'request',
      types: [...this.#types],
      dc: this.#dc(),
      showDC: !!data.showDC,
      rollNpcs: !!data.rollNpcs,
      group: data.group || null,
      flavor: data.flavor ?? '',
      rollMode: data.rollMode
    };
  }

  /**
   * Post the request and remember the choices and the roll for next time.
   * @this {RequestDialog}
   * @returns {Promise<void>} Resolves once the request is posted.
   */
  static async #onSubmit() {
    const options = this.#formOptions();
    if (this.#mode === 'contest') {
      this.#sendContest(options);
      return;
    }
    if (!options.types.length) return ui.notifications.warn('ROLLCALL.Request.NoType', { localize: true });
    const defaults = game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_DEFAULTS);
    const key = JSON.stringify(options.types);
    const recent = [options.types, ...(defaults.recent ?? []).filter((types) => JSON.stringify(types) !== key)].slice(0, RECENT_LIMIT);
    await game.settings.set(MODULE.ID, MODULE.SETTINGS.REQUEST_DEFAULTS, {
      showDC: options.showDC,
      rollNpcs: options.rollNpcs,
      rollMode: options.rollMode,
      dc: options.dc,
      recent,
      lastTokens: this.#tokens.map((token) => token.id)
    });
    Requests.requestRoll(this.#tokens, { ...options, origin: this.#origin });
  }

  /**
   * Set the DC from a difficulty preset, or clear it when that preset is already picked.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The preset.
   */
  static #onSetDC(_event, target) {
    const on = !target.classList.contains('is-on');
    this.element.querySelector('[name="dc"]').value = '';
    for (const button of this.element.querySelectorAll('[data-action="setDC"]')) button.classList.toggle('is-on', on && button === target);
    this.#refresh();
  }

  /**
   * Pick a recent request's rolls.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The tag.
   */
  static #onPickRecent(_event, target) {
    this.#types = new Set(JSON.parse(target.dataset.types));
    this.#refresh();
  }

  /**
   * Drop a token from the request.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onRemoveToken(_event, target) {
    this.#tokens = this.#tokens.filter((token) => token.id !== target.closest('[data-token-id]').dataset.tokenId);
    this.#rerender();
  }

  /**
   * Add the controlled tokens, NPCs included.
   * @this {RequestDialog}
   */
  static #onAddSelected() {
    this.#addTokens(actorTokens(canvas.tokens.controlled));
  }

  /**
   * Add the party's tokens on this scene, as the roll bar lists them.
   * @this {RequestDialog}
   */
  static #onAddParty() {
    this.#addTokens(partyTokens());
  }

  /**
   * Add the tokens of the last request that are still on this scene.
   * @this {RequestDialog}
   */
  static #onAddLast() {
    const ids = game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_DEFAULTS).lastTokens ?? [];
    this.#addTokens(ids.map((id) => canvas.scene?.tokens.get(id)).filter((token) => token?.actor));
  }

  /**
   * Remove every token from the request.
   * @this {RequestDialog}
   */
  static #onClearTokens() {
    this.#tokens = [];
    this.#rerender();
  }

  /**
   * Switch between a request and a contest, carrying the tokens across.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The switch.
   */
  static #onSetMode(_event, target) {
    const mode = target.dataset.mode;
    if (mode === this.#mode) return;
    if (mode === 'contest') this.#sides.A = this.#tokens.filter((token) => !this.#sides.B.includes(token));
    else this.#tokens = [...new Set([...this.#sides.A, ...this.#sides.B])];
    this.#mode = mode;
    this.#rerender();
  }

  /**
   * Fill both sides' rolls from a common contest.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The tag.
   */
  static #onPickContest(_event, target) {
    this.#contest = this.#contestPresets().find((preset) => preset.id === target.dataset.contest) ?? null;
    if (!this.#contest) return;
    this.#sideTypes = { A: new Set(this.#contest.a), B: new Set(this.#contest.b) };
    this.#refresh();
  }

  /**
   * Choose the side the roll list fills.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The side.
   */
  static #onFillSide(_event, target) {
    this.#filling = target.dataset.side;
    this.#refresh();
  }

  /**
   * Add the controlled tokens to side A, or the targeted ones to side B.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onAddSide(_event, target) {
    const key = target.dataset.side;
    const picked = actorTokens(key === 'A' ? canvas.tokens.controlled : game.user.targets);
    const other = this.#sides[key === 'A' ? 'B' : 'A'];
    this.#sides[key] = [...new Set([...this.#sides[key], ...picked.filter((token) => !other.includes(token))])];
    this.#rerender();
  }

  /**
   * Drop a token from a contest side.
   * @this {RequestDialog}
   * @param {PointerEvent} _event The click.
   * @param {HTMLElement} target The button.
   */
  static #onRemoveSide(_event, target) {
    const key = target.closest('[data-side]').dataset.side;
    this.#sides[key] = this.#sides[key].filter((token) => token.id !== target.closest('[data-token-id]').dataset.tokenId);
    this.#rerender();
  }

  /**
   * Add tokens to the request and re-render.
   * @param {TokenDocument[]} tokens Tokens to add.
   */
  #addTokens(tokens) {
    this.#tokens = [...new Set([...this.#tokens, ...tokens])];
    this.#rerender();
  }

  /** Re-render without losing what was typed. */
  #rerender() {
    const { flavor, dc, showDC, rollNpcs, group, rollMode } = this.#formOptions();
    const request = rollMode ? { dc: this.#noDC() ? this.#form.dc : dc, showDC, rollNpcs, group, rollMode } : {};
    this.#form = { ...this.#form, flavor, ...request };
    this.render();
  }

  /**
   * Script of a macro that posts this request.
   * @returns {string} Macro command.
   */
  #macroCommand() {
    const ids = JSON.stringify(this.#tokens.map((token) => token.id));
    const body = `await game.modules.get('${MODULE.ID}').api.requestRoll(${ids}, ${JSON.stringify(this.#formOptions())});`;
    return `(async () => {\n  ${body}\n})();`;
  }

  /**
   * Save a macro that posts this request to the first free hotbar slot.
   * @this {RequestDialog}
   * @returns {Promise<void>} Resolves once the macro is saved.
   */
  static async #onSaveMacro() {
    if (!this.#types.size) return ui.notifications.warn('ROLLCALL.Request.NoType', { localize: true });
    const name = [...this.#types].map((id) => Requests.typeLabel(id)).join(' / ');
    const macro = await Macro.implementation.create({ name, type: 'script', img: 'icons/svg/d20-grey.svg', command: this.#macroCommand() });
    await game.user.assignHotbarMacro(macro);
    ui.notifications.info('ROLLCALL.Request.Saved', { format: { name } });
  }
}
