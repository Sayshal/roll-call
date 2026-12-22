import { MODULE } from '../../constants.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { createFontAwesomeIcon } = foundry.applications.fields;

/** @type {Object<string, string[]>} JB2A marker art by library folder. */
const JB2A = {
  'Token_Border|400x400': [
    ...Array.fromRange(13, 1).map((i) => `TokenBorderCircle_${String(i).padStart(2, '0')}_Regular`),
    ...Array.fromRange(13, 1).map((i) => `TokenBorderCircleSpin_${String(i).padStart(2, '0')}_Regular`)
  ],
  'Marker|400x400': ['MarkerCircleOfStars_Regular', 'MarkerSmokeRingLoop01_Regular', 'MarkerRunes03_01_Regular', 'MarkerLight_01_Regular', 'MarkerBubbleLoop_02_01_Regular'],
  'Marker|600x600': ['EnergyStrands_01_Regular'],
  'Magic_Signs|800x800': ['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation'].map((school) => `${school}CircleLoop_02_Regular`)
};

/** @type {object[]} JB2A modules, the larger library first, with the colours their markers come in. */
const LIBRARIES = [
  { id: 'jb2a_patreon', label: 'ROLLCALL.Markers.Picker.Patreon', colors: ['Blue', 'Green', 'Orange', 'Purple', 'Red', 'Yellow', 'Pink', 'White', 'BluePurple', 'GreenOrange', 'OrangePurple'] },
  { id: 'JB2A_DnD5e', label: 'ROLLCALL.Markers.Picker.Free', colors: ['Blue', 'Green', 'Orange', 'Purple', 'Red', 'Yellow', 'Pink', 'BluePurple'] }
];

/**
 * A still picture of marker art: JB2A's thumbnail for its videos, or the art itself.
 * @param {string} src Path of the art.
 * @returns {string} Path of the picture.
 */
export function artThumb(src) {
  return /jb2a_/i.test(src) ? src.replace(/_\d+x\d+\.webm$/, '_Thumb.webp') : src;
}

/** Window of turn marker art: Roll Call's own, and JB2A's while one of its modules is active. */
export class MarkerArt extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-marker-art`,
    classes: ['roll-call', 'rc-marker-art'],
    window: { title: 'ROLLCALL.Markers.Picker.Title', icon: 'fa-solid fa-circle-notch', resizable: true },
    position: { width: 620, height: 640 },
    actions: { choose: MarkerArt.#onChoose }
  };

  /** @inheritdoc */
  static PARTS = { grid: { template: MODULE.TEMPLATES.MARKER_ART, scrollable: [''] } };

  /** @type {AbortController|null} Ends the field's wait for a path copied in Sequencer's viewer. */
  static #picking = null;

  /** Offer the art on core's turn marker image in Token Config. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.MARKERS)) return;
    for (const hook of ['renderTokenConfig', 'renderPrototypeTokenConfig']) Hooks.on(hook, (_app, html) => MarkerArt.addButton(html.querySelector('file-picker[name="turnMarker.src"]')));
  }

  /**
   * Add art and Sequencer gallery buttons to an image field.
   * @param {HTMLElement|null} field The `file-picker` element.
   */
  static addButton(field) {
    if (!field || field.querySelector('.rc-art-button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon rc-art-button';
    button.dataset.tooltip = '';
    button.ariaLabel = _loc('ROLLCALL.Markers.Picker.Title');
    button.addEventListener('click', () => new MarkerArt({ field }).render({ force: true }));
    MarkerArt.#showArt(button, field.value);
    field.addEventListener('change', () => MarkerArt.#showArt(button, field.value));
    if (globalThis.Sequencer?.DatabaseViewer) field.append(MarkerArt.#sequencerButton(field));
    field.append(button);
  }

  /**
   * Button opening Sequencer's database viewer, whose copy buttons then fill the field until the viewer closes.
   * @param {HTMLElement} field The `file-picker` element.
   * @returns {HTMLButtonElement} Button.
   */
  static #sequencerButton(field) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon';
    button.dataset.tooltip = '';
    button.ariaLabel = _loc('ROLLCALL.Markers.Picker.Sequencer');
    button.append(createFontAwesomeIcon('database', { fixedWidth: true }));
    button.addEventListener('click', () => {
      MarkerArt.#picking?.abort();
      const picking = (MarkerArt.#picking = new AbortController());
      document.addEventListener('copy', () => (field.isConnected ? MarkerArt.#takeCopy(field) : picking.abort()), { capture: true, signal: picking.signal });
      Hooks.once('closeDatabaseViewerApp', () => picking.abort());
      globalThis.Sequencer.DatabaseViewer.show();
    });
    return button;
  }

  /**
   * Put the path Sequencer is copying in a field.
   * @param {HTMLElement} field The `file-picker` element.
   */
  static #takeCopy(field) {
    const copied = document.activeElement?.value?.replace(/^"|"$/g, '').trim();
    if (!copied) return;
    const entry = copied.includes('/') ? copied : [globalThis.Sequencer.Database.getEntry(copied, { softFail: true })].flat()[0];
    const file = entry?.getAllFiles?.()[0] ?? entry;
    const { ImageHelper, VideoHelper } = foundry.helpers.media;
    if (typeof file === 'string' && (ImageHelper.hasImageExtension(file) || VideoHelper.hasVideoExtension(file))) field.value = file;
  }

  /**
   * Show the chosen art on its gallery button, or an icon while there is none to draw.
   * @param {HTMLButtonElement} button The gallery button.
   * @param {string|null} src Path of the art.
   */
  static #showArt(button, src) {
    const thumb = src && artThumb(src);
    const image = thumb && foundry.helpers.media.ImageHelper.hasImageExtension(thumb) && Object.assign(document.createElement('img'), { src: thumb, alt: '' });
    const icon = createFontAwesomeIcon('images', { fixedWidth: true });
    if (image) image.addEventListener('error', () => image.replaceWith(icon));
    button.replaceChildren(image || icon);
  }

  /** @inheritdoc */
  async _prepareContext(_options) {
    const own = MODULE.MARKER_ART.map((id) => {
      const src = `${MODULE.ASSETS}/markers/${id}.svg`;
      return { src, thumb: src, name: _loc(`ROLLCALL.Markers.Art.${id}`) };
    });
    const groups = [{ label: 'ROLLCALL.Markers.Picker.Own', items: own }];
    const library = LIBRARIES.find(({ id }) => game.modules.get(id)?.active);
    if (library) groups.push({ label: library.label, items: MarkerArt.#libraryItems(library) });
    const current = this.options.field.value;
    for (const { items } of groups) for (const item of items) item.active = item.src === current;
    return { groups };
  }

  /**
   * Every marker a JB2A library may hold. Ones it lacks leave the window when their thumbnail fails to load.
   * @param {{id: string, colors: string[]}} library The library.
   * @returns {object[]} Items.
   */
  static #libraryItems({ id, colors }) {
    return Object.entries(JB2A).flatMap(([key, names]) => {
      const [folder, size] = key.split('|');
      return names.flatMap((name) =>
        colors.map((color) => {
          const path = `modules/${id}/Library/Generic/${folder}/${name}_${color}`;
          return { src: `${path}_${size}.webm`, thumb: `${path}_Thumb.webp`, name: `${name.replace(/_Regular$/, '').replaceAll('_', ' ')}, ${color}` };
        })
      );
    });
  }

  /** @inheritdoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    for (const image of this.element.querySelectorAll('.rc-art-grid img')) image.addEventListener('error', () => image.parentElement.remove());
  }

  /**
   * Put the clicked art in the field and close.
   * @this {MarkerArt}
   * @param {PointerEvent} _event The click event.
   * @param {HTMLElement} target The clicked picture.
   */
  static #onChoose(_event, target) {
    this.options.field.value = target.dataset.src;
    this.close();
  }
}
