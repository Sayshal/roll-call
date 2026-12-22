import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { isBoss, registerBossEntries } from '../../utils/boss.mjs';
import { canSee } from '../../utils/privacy.mjs';
import { MARKER_EMBER, MARKER_PRISM, MARKER_RIPPLE, MARKER_SHIMMER, markerFragment } from '../../utils/shaders.mjs';
import { addTokenField, cachedSetting, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { dispositionColor } from '../../utils/theme.mjs';

/** @type {Object<number, string>} Marker kind of each token disposition; secret tokens pass for neutral. */
const KINDS = { [-1]: 'hostile', 0: 'neutral', 1: 'friendly' };

/** @type {number} Size of a boss ring's canvas against the marker's. */
const RING_SCALE = 1.25;

/** Extra turn marker animations, and markers per kind of combatant. */
export class TurnMarkers {
  /** @type {Set<Function>} Shader classes this feature defines, to tell its animations from other modules'. */
  static #shaders = new Set();

  /** @type {WeakMap<object, {scale: number, opacity: number, under: boolean, x: number, y: number}>} Look of each drawn marker. */
  static #looks = new WeakMap();

  /** @type {WeakMap<object, foundry.canvas.containers.SpriteMesh>} Boss ring of each marker that has one. */
  static #rings = new WeakMap();

  /** Add the animations once core initialises its combat configuration, and patch the marker so their shaders apply. */
  static register() {
    Hooks.once('initializeCombatConfiguration', (settings) => {
      for (const [id, config] of Object.entries(TurnMarkers.#animations())) settings.addTurnMarkerAnimation(id, { id, label: `ROLLCALL.TurnMarkers.${id.slice(2)}`, config });
    });
    TurnMarkers.#patchDraw();
    if (suiteEnabled(MODULE.SUITES.MARKERS)) TurnMarkers.#registerSuite();
  }

  /** Restyle markers by the suite's settings and the token's own, and redraw them when either changes. */
  static #registerSuite() {
    TurnMarkers.#patchStyle();
    const redraw = () => canvas.tokens?.turnMarkers.forEach((token) => token.renderFlags.set({ refreshTurnMarker: true }));
    onSettingChange([...MODULE.SUITES.MARKERS.groups.flatMap((group) => group.keys), MODULE.SETTINGS.MARKER_PLAYERS, MODULE.SETTINGS.PRIVACY_ENABLED, MODULE.SETTINGS.PRIVACY_RULES], redraw);
    registerBossEntries();
    const hasFlag = (changes) => foundry.utils.hasProperty(changes, `flags.${MODULE.ID}`);
    Hooks.on('updateCombatant', (_combatant, changes) => hasFlag(changes) && redraw());
    Hooks.on(MODULE.HOOKS.NAME_SHOWN, () => redraw());
    Hooks.on('updateToken', (_token, changes) => hasFlag(changes) && redraw());
    const fieldset = '.tab[data-tab="resources"] fieldset:has([name="turnMarker.mode"])';
    const { createNumberInput, createSelectInput } = foundry.applications.fields;
    const number = (limits) => (config) => createNumberInput({ ...config, ...limits });
    const flag = (key) => `${MODULE.FLAGS.MARKER}.${key}`;
    addTokenField(fieldset, flag('scale'), 'ROLLCALL.Settings.MarkerScale.Name', number({ min: 0.25, max: 3, step: 0.05 }));
    addTokenField(fieldset, flag('opacity'), 'ROLLCALL.Settings.MarkerOpacity.Name', number({ min: 0.1, max: 1, step: 0.05 }));
    addTokenField(fieldset, flag('speed'), 'ROLLCALL.Settings.MarkerSpeed.Name', number({ min: 0, max: 5, step: 0.1 }));
    addTokenField(fieldset, flag('x'), 'ROLLCALL.Markers.OffsetX', number({ min: -2, max: 2, step: 0.05 }));
    addTokenField(fieldset, flag('y'), 'ROLLCALL.Markers.OffsetY', number({ min: -2, max: 2, step: 0.05 }));
    const layers = [{ value: '', label: 'ATLAS.Common.Default' }, ...['over', 'under'].map((value) => ({ value, label: `ROLLCALL.Settings.MarkerLayer.Choices.${value}` }))];
    addTokenField(fieldset, flag('layer'), 'ROLLCALL.Settings.MarkerLayer.Name', ({ name, value }) => createSelectInput({ name, value: value ?? '', options: layers, localize: true }));
  }

  /**
   * The marker a token wears, by whose it is. A boss whose name the user can't see wears its disposition's marker.
   * @param {Token} token The token.
   * @returns {{src: (string|undefined), animation: (string|undefined), color: (PIXI.Color|number|string|null), ring: ({src: string, color: (PIXI.Color|number|string)}|null)}} The marker, with the boss ring around it.
   */
  static #frame(token) {
    const { combatant } = token;
    const boss = isBoss(combatant) && canSee(game.user, combatant, 'name');
    const kind = combatant?.hasPlayerOwner ? 'player' : boss ? 'boss' : (KINDS[token.document.disposition] ?? 'neutral');
    const user = kind === 'player' ? TurnMarkers.#player(token) : null;
    const own = user && cachedSetting(MODULE.SETTINGS.MARKER_PLAYERS)[user.id];
    const base = cachedSetting(MODULE.SETTINGS.MARKER_FRAMES)[kind];
    const frame = own?.useDefault === false ? { ...base, ...own } : base;
    const color = kind === 'player' ? (user?.color ?? token.getDispositionColor()) : frame.color?.valid ? frame.color : dispositionColor(kind);
    return {
      src: frame.src || undefined,
      animation: frame.animation || undefined,
      color: frame.tint ? color : null,
      ring: kind === 'boss' && frame.ring !== 'none' ? { src: `${MODULE.ASSETS}/markers/boss-${frame.ring}.svg`, color } : null
    };
  }

  /**
   * The player behind a token: the user whose character it is, or its first owner.
   * @param {Token} token The token.
   * @returns {User|undefined} The player.
   */
  static #player(token) {
    const { players } = token.combatant;
    return players.find((user) => user.character === token.actor) ?? players[0];
  }

  /**
   * Whether the hide rules leave a token's marker showing.
   * @param {Token} token The token.
   * @returns {boolean} Whether it shows.
   */
  static #shows(token) {
    if (cachedSetting(MODULE.SETTINGS.MARKER_HIDE_AFTER_MOVE) && token.document.movementHistory.length) return false;
    if (cachedSetting(MODULE.SETTINGS.MARKER_HIDE_MOVING) && token.animationContexts.has(token.movementAnimationName)) return false;
    return !cachedSetting(MODULE.SETTINGS.MARKER_HIDE_DEFEATED) || !token.combatant || !getAdapter().isDefeated(token.combatant);
  }

  /**
   * Patch core's marker to draw the chosen art, and to keep its size, place and visibility every frame.
   * Core reads its settings before it first waits, so they are swapped only for that call.
   */
  static #patchStyle() {
    const proto = foundry.canvas.placeables.tokens.TokenTurnMarker.prototype;
    const { draw, animate } = proto;
    proto.draw = async function () {
      const { token } = this;
      const custom = token.document.turnMarker.mode === CONST.TOKEN_TURN_MARKER_MODES.CUSTOM;
      const base = CONFIG.Combat.settings.turnMarker;
      const frame = custom ? null : TurnMarkers.#frame(token);
      const value = custom ? base : { ...base, src: frame.src ?? base.src, animation: frame.animation ?? base.animation, disposition: frame.color != null };
      const own = (custom && token.document.getFlag(MODULE.ID, MODULE.FLAGS.MARKER)) || {};
      const offset = cachedSetting(MODULE.SETTINGS.MARKER_OFFSET);
      const speed = (own.speed ?? cachedSetting(MODULE.SETTINGS.MARKER_SPEED)) * (cachedSetting(MODULE.SETTINGS.MARKER_REVERSE) ? -1 : 1);
      TurnMarkers.#looks.set(this, {
        scale: own.scale ?? cachedSetting(MODULE.SETTINGS.MARKER_SCALE),
        opacity: own.opacity ?? cachedSetting(MODULE.SETTINGS.MARKER_OPACITY),
        under: (own.layer || cachedSetting(MODULE.SETTINGS.MARKER_LAYER)) === 'under',
        x: own.x ?? offset.x,
        y: own.y ?? offset.y
      });
      Object.defineProperty(CONFIG.Combat.settings, 'turnMarker', { configurable: true, value });
      let drawing;
      try {
        drawing = draw.call(this);
      } finally {
        delete CONFIG.Combat.settings.turnMarker;
      }
      await drawing;
      if (!this.mesh || this.mesh.destroyed || this.destroyed) return;
      this.animation.spin *= speed;
      this.animation.pulse.speed *= speed;
      this.mesh.rollCallSpeed = speed;
      await TurnMarkers.#drawRing(this, frame?.ring);
      if (!this.mesh || this.mesh.destroyed || this.destroyed) return;
      const { uniforms } = this.mesh.shader;
      const animated = 'tinted' in uniforms;
      if (animated ? !uniforms.tinted : !uniforms.tintLinear) return;
      TurnMarkers.recolorMesh(this.mesh, frame?.color ?? token.getDispositionColor(), (custom ? token.document.turnMarker.src : value.src) ?? '');
    };
    proto.animate = function (deltaTime) {
      animate.call(this, deltaTime);
      const look = TurnMarkers.#looks.get(this);
      if (!look || !this.mesh || this.mesh.destroyed) return;
      const { token, mesh } = this;
      mesh.visible = TurnMarkers.#shows(token);
      mesh.alpha = look.opacity;
      mesh.width = mesh.height = token.externalRadius * 3 * look.scale * TurnMarkers.#ringScale(token);
      const ring = TurnMarkers.#rings.get(this);
      if (ring) {
        ring.visible = mesh.visible;
        ring.alpha = mesh.alpha;
        ring.width = ring.height = mesh.width * RING_SCALE;
      }
      const { x, y } = token.center;
      const { size } = canvas.grid;
      this.position.set(x - token.x + look.x * size, y - token.y + look.y * size);
      TurnMarkers.#layer(this, look.under);
    };
  }

  /**
   * How far a token's dynamic ring is scaled past its grid space, so the marker follows the ring.
   * @param {Token} token The token.
   * @returns {number} Scale; 1 without a dynamic ring.
   */
  static #ringScale(token) {
    if (!token.hasDynamicRing) return 1;
    const { scaleX, scaleY } = token.document.texture;
    return Math.max(Math.abs(scaleX), Math.abs(scaleY));
  }

  /**
   * Draw a boss's ring around its marker, in place of the ring drawn before.
   * @param {object} marker Core's marker.
   * @param {{src: string, color: (PIXI.Color|number|string)}|null|undefined} ring The ring, or nothing.
   */
  static async #drawRing(marker, ring) {
    const texture = ring && (await foundry.canvas.loadTexture(ring.src));
    TurnMarkers.#rings.get(marker)?.destroy();
    TurnMarkers.#rings.delete(marker);
    if (!texture || marker.destroyed) return;
    const mesh = new foundry.canvas.containers.SpriteMesh(texture);
    mesh.anchor.set(0.5, 0.5);
    if (TurnMarkers.#shaders.has(marker.animation.shader)) mesh.setShaderClass(marker.animation.shader);
    mesh.rollCallSpeed = marker.mesh.rollCallSpeed;
    TurnMarkers.recolorMesh(mesh, ring.color, ring.src);
    TurnMarkers.#rings.set(marker, marker.addChild(mesh));
  }

  /**
   * Swap the colour of marker art, keeping its brightness.
   * @param {foundry.canvas.containers.SpriteMesh} mesh The art's mesh.
   * @param {PIXI.Color|number|string} color The colour.
   * @param {string} src Path of the art, which tells white art from coloured.
   */
  static recolorMesh(mesh, color, src) {
    if (!('tinted' in mesh.shader.uniforms)) mesh.setShaderClass(TurnMarkers.#recolor);
    const { uniforms } = mesh.shader;
    uniforms.tinted = true;
    uniforms.white = src.startsWith(MODULE.ASSETS) || src.includes('_White_');
    foundry.utils.Color.from(color).applyRGB(uniforms.tint);
  }

  /**
   * Keep a marker under its token's art, where core puts it, or right above it.
   * Core erases whatever lies beneath the art when it reaches the void mesh, so drawing after it means drawing over.
   * @param {object} marker Core's marker.
   * @param {boolean} under Whether it goes under.
   */
  static #layer(marker, under) {
    const zIndex = under ? -Infinity : 0;
    if (marker.zIndex === zIndex) return;
    const { token } = marker;
    token.addChildAt(marker, under ? 0 : Math.min(token.getChildIndex(token.voidMesh) + 1, token.children.length - 1));
    marker.zIndex = zIndex;
  }

  /**
   * Animation configs by id.
   * @returns {Object<string, object>} Animation configs.
   */
  static #animations() {
    const still = { speed: 0, min: 1, max: 1 };
    return {
      rcSlowSpin: { spin: -1.5, pulse: still },
      rcFastSpin: { spin: -10, pulse: still },
      rcReverseSpin: { spin: 4, pulse: still },
      rcHeartbeat: { spin: 0, pulse: { speed: 50, min: 0.96, max: 1.1 }, beat: true },
      rcBreathe: { spin: 0, pulse: { speed: 12, min: 0.86, max: 1.1 } },
      rcSpinBreathe: { spin: -3, pulse: { speed: 12, min: 0.9, max: 1.08 } },
      rcEmber: { spin: -2, pulse: still, shader: TurnMarkers.#shaderClass(MARKER_EMBER) },
      rcRipple: { spin: 0, pulse: still, shader: TurnMarkers.#shaderClass('', MARKER_RIPPLE) },
      rcShimmer: { spin: -1, pulse: still, shader: TurnMarkers.#shaderClass(MARKER_SHIMMER) },
      rcPrism: { spin: -3, pulse: still, shader: TurnMarkers.#shaderClass(MARKER_PRISM) }
    };
  }

  /**
   * A marker shader running one effect snippet.
   * @param {string} effect GLSL snippet changing the tinted colour.
   * @param {string} [distort] GLSL snippet moving the point the art is read from.
   * @returns {Function} Shader class.
   */
  static #shaderClass(effect, distort = '') {
    const { BaseSamplerShader } = foundry.canvas.rendering.shaders;
    const shaderClass = class extends BaseSamplerShader {
      /** @inheritdoc */
      static classPluginName = null;

      /** @inheritdoc */
      static _createFragmentShader() {
        return markerFragment(effect, distort);
      }

      /** @inheritdoc */
      static get defaultUniforms() {
        return { sampler: null, tintAlpha: [1, 1, 1, 1], time: 0, tint: [1, 1, 1], tinted: false, white: false };
      }

      /** @inheritdoc */
      _preRender(mesh, renderer) {
        super._preRender(mesh, renderer);
        this.uniforms.time = (canvas.app.ticker.lastTime / 1000) * (mesh.rollCallSpeed ?? 1);
      }
    };
    TurnMarkers.#shaders.add(shaderClass);
    return shaderClass;
  }

  /** @type {Function} Shader that only recolours, for markers whose animation has none. */
  static #recolor = TurnMarkers.#shaderClass('');

  /**
   * Apply our shader after core draws a marker, and animate the heartbeat.
   * The settings are read before waiting, since the suite swaps core's only until the first wait.
   */
  static #patchDraw() {
    const proto = foundry.canvas.placeables.tokens.TokenTurnMarker.prototype;
    const { draw, animate } = proto;
    proto.animate = function (deltaTime) {
      animate.call(this, deltaTime);
      if (!this.animation?.beat || !this.mesh || this.mesh.destroyed) return;
      const { speed, min, max } = this.animation.pulse;
      const phase = ((canvas.app.ticker.lastTime * Math.abs(speed)) / 60000) % 1;
      const thump = (at) => Math.exp(-(((phase - at) / 0.07) ** 2));
      this.scale.set(min + (max - min) * (thump(0.2) + 0.6 * thump(0.45)));
    };
    proto.draw = async function (...args) {
      const { turnMarker } = this.token.document;
      const { disposition, src } = turnMarker.mode === CONST.TOKEN_TURN_MARKER_MODES.CUSTOM ? turnMarker : CONFIG.Combat.settings.turnMarker;
      await draw.apply(this, args);
      const shaderClass = this.animation?.shader;
      if (!this.mesh || !TurnMarkers.#shaders.has(shaderClass)) return;
      this.mesh.setShaderClass(shaderClass);
      this.mesh.shader.uniforms.tinted = false;
      if (disposition) TurnMarkers.recolorMesh(this.mesh, this.token.getDispositionColor(), src ?? '');
    };
  }
}
