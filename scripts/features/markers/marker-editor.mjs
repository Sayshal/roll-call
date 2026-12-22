import { MODULE } from '../../constants.mjs';
import { dispositionColor } from '../../utils/theme.mjs';
import { artThumb } from './marker-art.mjs';

const { createFontAwesomeIcon } = foundry.applications.fields;
const { BooleanField } = foundry.data.fields;

/** @type {Object<string, string>} Icon standing in for each kind of combatant on the preview map. */
const ICONS = { player: 'user', friendly: 'handshake', neutral: 'scale-balanced', hostile: 'skull', boss: 'crown', next: 'hourglass-half' };

/** @type {string} Filter bending the preview of a Ripple marker. */
const RIPPLE = `
  <svg width="0" height="0" aria-hidden="true">
    <filter id="rc-marker-ripple" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.03" seed="2"><animate attributeName="baseFrequency" values="0.025;0.04;0.025" dur="5s" repeatCount="indefinite"/></feTurbulence>
      <feDisplacementMap in="SourceGraphic" scale="12" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </svg>`;

/** Editor for turn markers per kind of combatant. */
export class MarkerEditor {
  /** @type {string} Kind being edited, kept across renders. */
  static #kind = 'player';

  /** @type {HTMLElement} The editor. */
  #element = document.createElement('div');

  /** @type {foundry.data.fields.SchemaField} The setting's field. */
  #field;

  /** @type {object} The setting's stored value. */
  #stored;

  /** @type {Object<string, object>} Each player's own marker by user id. */
  #players;

  /**
   * Keep the settings to edit.
   * @param {foundry.data.fields.SchemaField} field The setting's field.
   * @param {object} stored Its stored value.
   * @param {Object<string, object>} players Each player's own marker by user id.
   */
  constructor(field, stored, players) {
    this.#field = field;
    this.#stored = stored;
    this.#players = players;
  }

  /**
   * Players with a character, who can each have their own marker.
   * @returns {User[]} Users.
   */
  static #users() {
    return game.users.filter((user) => !user.isGM && user.character);
  }

  /**
   * Form name of one option of a kind; a player's own kind is `user-` and their id.
   * @param {string} kind Kind.
   * @param {string} key Option.
   * @returns {string} Input name.
   */
  static #name(kind, key) {
    return kind.startsWith('user-') ? `${MODULE.SETTINGS.MARKER_PLAYERS}.${kind.slice(5)}.${key}` : `${MODULE.SETTINGS.MARKER_FRAMES}.${kind}.${key}`;
  }

  /**
   * Build the editor.
   * The previews wait a frame, since the pickers only know their values once they are on the page.
   * @returns {HTMLElement} The editor.
   */
  render() {
    const kinds = Object.entries(this.#field.fields);
    const users = MarkerEditor.#users();
    this.#element.className = 'rc-marker-editor';
    const map = document.createElement('div');
    map.className = 'rc-marker-map';
    map.append(
      ...kinds.flatMap(([id, field]) => [this.#token(id, field.label), ...(id === 'player' ? users.map((user) => this.#token(`user-${user.id}`, user.character.name, user.character.img)) : [])])
    );
    this.#element.append(map, ...kinds.map(([id, field]) => this.#panel(id, field)), ...users.map((user) => this.#userPanel(user)));
    this.#element.insertAdjacentHTML('beforeend', RIPPLE);
    this.#element.addEventListener('change', (event) => {
      if (event.target.name?.endsWith('.src') && !event.target.value) {
        const [setting, kind] = event.target.name.split('.');
        const { initial } = this.#field.getField(`${setting === MODULE.SETTINGS.MARKER_PLAYERS ? 'player' : kind}.src`);
        if (initial) event.target.value = initial;
      }
      this.#refresh();
    });
    requestAnimationFrame(() => this.#refresh());
    return this.#element;
  }

  /**
   * A token on the map, opening its options when clicked.
   * @param {string} id Kind.
   * @param {string} label Its label.
   * @param {string} [portrait] Character image, in place of the kind's icon.
   * @returns {HTMLButtonElement} Button.
   */
  #token(id, label, portrait) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = id;
    const token = Object.assign(document.createElement('span'), { className: 'rc-marker-token' });
    const mark = Object.assign(document.createElement('span'), { className: 'rc-marker-mark' });
    const face = Object.assign(document.createElement('span'), { className: 'rc-marker-face' });
    face.append(portrait ? Object.assign(document.createElement('img'), { src: portrait, alt: '' }) : createFontAwesomeIcon(ICONS[id]));
    token.append(mark, face);
    button.append(token, Object.assign(document.createElement('span'), { textContent: _loc(label) }));
    button.addEventListener('click', () => {
      MarkerEditor.#kind = id;
      this.#refresh();
    });
    return button;
  }

  /**
   * A player's options: whether they have their own marker, then the player marker's fields.
   * @param {User} user The player.
   * @returns {HTMLElement} Panel.
   */
  #userPanel(user) {
    const panel = Object.assign(document.createElement('div'), { className: 'rc-marker-panel' });
    panel.dataset.panel = `user-${user.id}`;
    const path = `${MODULE.SETTINGS.MARKER_PLAYERS}.${user.id}`;
    const stored = this.#players[user.id] ?? {};
    const config = () => ({ localize: true, rootId: 'rc-marker' });
    const useDefault = new BooleanField({ label: 'ROLLCALL.Markers.UseDefault', hint: 'ROLLCALL.Markers.UseDefaultHint' }).toFormGroup(config(), {
      name: `${path}.useDefault`,
      value: stored.useDefault ?? true
    });
    const body = Object.assign(document.createElement('div'), { className: 'rc-marker-own' });
    body.append(
      MarkerEditor.#strip(panel, path),
      ...Object.entries(this.#field.fields.player.fields).map(([key, child]) => child.toFormGroup(config(), { name: `${path}.${key}`, value: stored[key] ?? this.#stored.player[key], localize: true }))
    );
    panel.append(Object.assign(document.createElement('h4'), { className: 'rc-group-header', textContent: user.character.name }), useDefault, body);
    return panel;
  }

  /**
   * A kind's options: Roll Call's art in a row, then a field for everything stored.
   * @param {string} id Kind.
   * @param {foundry.data.fields.SchemaField} field Its field.
   * @returns {HTMLElement} Panel.
   */
  #panel(id, field) {
    const panel = Object.assign(document.createElement('div'), { className: 'rc-marker-panel' });
    panel.dataset.panel = id;
    const path = `${MODULE.SETTINGS.MARKER_FRAMES}.${id}`;
    const groups = Object.entries(field.fields).map(([key, child]) =>
      child.toFormGroup({ localize: true, rootId: 'rc-marker' }, { name: `${path}.${key}`, value: this.#stored[id][key], localize: true })
    );
    panel.append(Object.assign(document.createElement('h4'), { className: 'rc-group-header', textContent: _loc(field.label) }));
    if (id !== 'next') panel.append(MarkerEditor.#strip(panel, path));
    panel.append(...groups);
    return panel;
  }

  /**
   * Roll Call's art in a row, each picture filling the image field when clicked.
   * @param {HTMLElement} panel The kind's panel.
   * @param {string} path Form name of its options.
   * @returns {HTMLElement} Row.
   */
  static #strip(panel, path) {
    const strip = Object.assign(document.createElement('div'), { className: 'rc-marker-strip' });
    strip.append(
      ...MODULE.MARKER_ART.map((art) => {
        const file = `${MODULE.ASSETS}/markers/${art}.svg`;
        const button = Object.assign(document.createElement('button'), { type: 'button', ariaLabel: _loc(`ROLLCALL.Markers.Art.${art}`) });
        Object.assign(button.dataset, { tooltip: '', src: file });
        button.append(Object.assign(document.createElement('img'), { src: file, alt: '' }));
        button.addEventListener('click', () => (panel.querySelector(`[name="${path}.src"]`).value = file));
        return button;
      })
    );
    return strip;
  }

  /**
   * Whether a player's kind follows the Players marker.
   * @param {string} kind Kind.
   * @returns {boolean} True for a player's kind with Use Default ticked.
   */
  #usesDefault(kind) {
    return kind.startsWith('user-') && this.#element.querySelector(`[name="${MarkerEditor.#name(kind, 'useDefault')}"]`).checked;
  }

  /**
   * An input's current value.
   * @param {string} kind Kind.
   * @param {string} key Option.
   * @returns {*} Value.
   */
  #value(kind, key) {
    if (this.#usesDefault(kind)) kind = 'player';
    const input = this.#element.querySelector(`[name="${MarkerEditor.#name(kind, key)}"]`);
    return input?.type === 'checkbox' ? input.checked : input?.value;
  }

  /** Draw every token's marker from the inputs, and show the chosen kind's options. */
  #refresh() {
    const chosen = MarkerEditor.#kind;
    for (const panel of this.#element.querySelectorAll('[data-panel]')) {
      const id = panel.dataset.panel;
      panel.hidden = id !== chosen;
      const body = panel.querySelector('.rc-marker-own');
      if (body) body.hidden = this.#usesDefault(id);
      const src = this.#value(id, 'src');
      for (const button of panel.querySelectorAll('[data-src]')) button.ariaPressed = src === button.dataset.src;
    }
    for (const button of this.#element.querySelectorAll('[data-kind]')) {
      const id = button.dataset.kind;
      const user = id.startsWith('user-') ? game.users.get(id.slice(5)) : null;
      button.ariaPressed = id === chosen;
      if (user) button.classList.toggle('is-default', this.#usesDefault(id));
      const color = user ? user.color.css : id === 'player' ? game.user.color.css : this.#value(id, 'color') || dispositionColor(id);
      if (id === 'next') {
        this.#refreshNext(button, color);
        continue;
      }
      const ring = this.#value(id, 'ring') ?? 'none';
      const layers = [MarkerEditor.#layer(this.#value(id, 'src'), this.#value(id, 'tint') && color)];
      if (ring !== 'none') layers.push(MarkerEditor.#layer(`${MODULE.ASSETS}/markers/boss-${ring}.svg`, color, 'rc-marker-ring'));
      const mark = button.querySelector('.rc-marker-mark');
      MarkerEditor.#animate(mark, this.#value(id, 'animation'));
      mark.replaceChildren(...layers);
    }
  }

  /**
   * Draw the Up Next token: its glow or image, and its badge. Both are missing while it is off.
   * @param {HTMLElement} button The token on the map.
   * @param {string} color Its colour.
   */
  #refreshNext(button, color) {
    const on = this.#value('next', 'enabled');
    const src = this.#value('next', 'src');
    const mark = button.querySelector('.rc-marker-mark');
    const glow = Object.assign(document.createElement('span'), { className: 'rc-marker-glow' });
    glow.style.color = color;
    mark.style.scale = this.#value('next', 'scale');
    mark.replaceChildren(...(on ? [src ? MarkerEditor.#layer(src, this.#value('next', 'tint') && color) : glow] : []));
    button.querySelector('.rc-marker-badge')?.remove();
    if (on && this.#value('next', 'badge')) button.firstElementChild.append(Object.assign(document.createElement('span'), { className: 'rc-marker-badge', textContent: _loc('ROLLCALL.Dock.OnDeck') }));
    this.#element.querySelector('[data-panel="next"] .form-group:has([name$=".tint"])').hidden = !src;
  }

  /**
   * One picture of a marker, recoloured when it has a tint.
   * @param {string} src Image or video path.
   * @param {string|false} color Tint.
   * @param {string} [css] Extra class.
   * @returns {HTMLElement} Layer.
   */
  static #layer(src, color, css = '') {
    const layer = Object.assign(document.createElement('span'), { className: `rc-marker-layer ${css}` });
    if (!src) return layer;
    const thumb = artThumb(src);
    const video = foundry.helpers.media.VideoHelper.hasVideoExtension(thumb);
    const image = Object.assign(document.createElement(video ? 'video' : 'img'), { src: thumb });
    if (video) Object.assign(image, { muted: true, autoplay: true, loop: true });
    else image.alt = '';
    layer.append(image);
    if (video) return layer;
    layer.style.maskImage = `url("${thumb}")`;
    if (color) {
      const tint = Object.assign(document.createElement('span'), { className: src.startsWith(MODULE.ASSETS) ? 'rc-marker-tint' : 'rc-marker-tint is-recolor' });
      tint.style.backgroundColor = color;
      layer.append(tint);
    }
    layer.append(Object.assign(document.createElement('span'), { className: 'rc-marker-effect' }));
    return layer;
  }

  /**
   * Move a preview as an animation does on the canvas. The stylesheet draws the effects, by animation id.
   * @param {HTMLElement} mark The preview.
   * @param {string} animation Animation id; blank for Foundry's own choice.
   */
  static #animate(mark, animation) {
    const { settings } = CONFIG.Combat;
    const { spin = 0, pulse } = settings.getTurnMarkerAnimation(animation || settings.turnMarker.animation)?.config ?? {};
    const duration = (perMinute) => (perMinute ? `${60 / Math.abs(perMinute)}s` : '0s');
    mark.dataset.effect = animation || settings.turnMarker.animation;
    mark.style.animationDuration = `${duration(spin)}, ${duration((pulse?.speed ?? 0) * 2)}`;
    mark.style.animationDirection = `${spin < 0 ? 'reverse' : 'normal'}, alternate`;
    mark.style.setProperty('--roll-call-pulse-min', pulse?.min ?? 1);
    mark.style.setProperty('--roll-call-pulse-max', pulse?.max ?? 1);
  }
}
