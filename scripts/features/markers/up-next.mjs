import { MODULE } from '../../constants.mjs';
import { initiativeMode, registerDefeatWatcher } from '../../utils/combat.mjs';
import { initiativeRolling } from '../../utils/dice.mjs';
import { upNext } from '../../utils/round-events.mjs';
import { cachedSetting, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { dispositionColor } from '../../utils/theme.mjs';
import { TurnMarkers } from './turn-markers.mjs';

const { PreciseText, SpriteMesh } = foundry.canvas.containers;

/** @type {number} Glow width against the token's, for art no bigger than its token. */
const GLOW_SIZE = 2.1;

/** @type {number} Badge text size on screen, in pixels, at every zoom. */
const FONT_SIZE = 24;

/** Glow or custom image under the next combatant's token, with a badge above it. */
export class UpNext {
  /** @type {Token|null} Token wearing the marker. */
  static #token = null;

  /** @type {PIXI.Container|null} Glow or image, under the token's art. */
  static #marker = null;

  /** @type {PreciseText|null} Badge above the token. */
  static #badge = null;

  /** @type {PIXI.Texture|null} White glow, tinted when drawn. */
  static #glowTexture = null;

  /** Follow the turn order while the Turn Markers suite is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.MARKERS)) return;
    registerDefeatWatcher();
    const update = foundry.utils.debounce(UpNext.#update, 50);
    for (const hook of ['canvasReady', 'drawToken', 'updateCombat', 'deleteCombat', 'createCombatant', 'updateCombatant', 'deleteCombatant', MODULE.HOOKS.INITIATIVE_SHOWN, MODULE.HOOKS.DEFEAT_CHANGE])
      Hooks.on(hook, update);
    onSettingChange([MODULE.SETTINGS.MARKER_FRAMES], () => {
      UpNext.#clear();
      update();
    });
    Hooks.on('refreshToken', (token, flags) => {
      if (token !== UpNext.#token) return;
      if (flags.refreshSize || flags.refreshMesh) UpNext.#draw(token);
      else if (flags.refreshTooltip) UpNext.#placeBadge();
    });
    Hooks.on('canvasPan', UpNext.#placeBadge);
  }

  /**
   * The token of the next combatant, when this user is shown it. Only standard initiative has a set order.
   * @returns {Token|null} Token.
   */
  static #nextToken() {
    const { enabled, owners } = cachedSetting(MODULE.SETTINGS.MARKER_FRAMES).next;
    const combat = game.combat;
    const next = enabled && initiativeMode() === 'standard' && canvas.ready && combat?.started ? upNext(combat) : null;
    if (!next?.visible || next === combat.combatant) return null;
    if (owners && !next.isOwner) return null;
    return next.token?.object ?? null;
  }

  /** Move the marker to the next combatant's token, or remove it. It stays put while initiative dice roll. */
  static #update() {
    if (game.combat && initiativeRolling(game.combat)) return;
    const token = UpNext.#nextToken();
    if (token && token === UpNext.#token && UpNext.#marker?.parent === token) return;
    if (token) UpNext.#draw(token);
    else UpNext.#clear();
  }

  /** Remove the marker and badge. */
  static #clear() {
    for (const part of [UpNext.#marker, UpNext.#badge]) if (part && !part.destroyed) part.destroy({ children: true });
    UpNext.#token = UpNext.#marker = UpNext.#badge = null;
  }

  /**
   * Draw the marker and badge on a token, the marker first in line and lowest so the token's art covers it.
   * @param {Token} token The token.
   * @returns {Promise<void>} Resolves once the art is drawn.
   */
  static async #draw(token) {
    UpNext.#clear();
    const { src, tint, color: chosen, scale, badge } = cachedSetting(MODULE.SETTINGS.MARKER_FRAMES).next;
    const color = chosen?.valid ? chosen : dispositionColor('next');
    const marker = new PIXI.Container();
    UpNext.#token = token;
    UpNext.#marker = marker;
    marker.zIndex = -Infinity;
    token.addChildAt(marker, 0);
    if (badge) {
      UpNext.#badge = token.addChild(new PreciseText(_loc('ROLLCALL.Dock.OnDeck'), PreciseText.getTextStyle({ fontSize: FONT_SIZE })));
      UpNext.#badge.anchor.set(0.5, 1);
      UpNext.#placeBadge();
    }
    const texture = src ? await foundry.canvas.loadTexture(src) : UpNext.#glow();
    if (!texture || marker.destroyed) return;
    const art = src ? UpNext.#image(texture, src, tint && color) : Object.assign(new PIXI.Sprite(texture), { tint: foundry.utils.Color.from(color) });
    art.anchor.set(0.5, 0.5);
    art.width = art.height = token.externalRadius * 2 * scale * (src ? 1.5 : Math.max(GLOW_SIZE, UpNext.#artScale(token) * 1.5));
    marker.position.set(token.w / 2, token.h / 2);
    marker.addChild(art);
    if (!src) UpNext.#breathe(marker);
  }

  /**
   * The GM's own image or video.
   * @param {PIXI.Texture} texture Its texture.
   * @param {string} src Its path.
   * @param {PIXI.Color|string|false} color Colour to recolour it with.
   * @returns {SpriteMesh} Art.
   */
  static #image(texture, src, color) {
    const video = game.video.getVideoSource(texture);
    if (video) game.video.play(video, { volume: 0, loop: true });
    const mesh = new SpriteMesh(texture);
    if (color) TurnMarkers.recolorMesh(mesh, color, src);
    return mesh;
  }

  /**
   * A round white glow, solid beneath the token and fading past its edge.
   * @returns {PIXI.Texture} Texture.
   */
  static #glow() {
    if (UpNext.#glowTexture) return UpNext.#glowTexture;
    const surface = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    const context = surface.getContext('2d');
    const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [stop, alpha] of [
      [0, 0.95],
      [0.5, 0.95],
      [0.68, 0.6],
      [0.85, 0.2],
      [1, 0]
    ])
      gradient.addColorStop(stop, `rgb(255 255 255 / ${alpha})`);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
    return (UpNext.#glowTexture = PIXI.Texture.from(surface));
  }

  /**
   * Fade the marker in and out until it is destroyed.
   * @param {PIXI.Container} marker The marker.
   */
  static #breathe(marker) {
    const { ticker } = canvas.app;
    const step = () => {
      if (marker.destroyed) ticker.remove(step);
      else marker.alpha = 0.75 + 0.25 * Math.sin((ticker.lastTime * 2 * Math.PI) / 2800);
    };
    ticker.add(step);
  }

  /**
   * How far a token's art spills past the token, which the glow and badge have to clear.
   * @param {Token} token The token.
   * @returns {number} Scale, at least 1.
   */
  static #artScale(token) {
    const { scaleX, scaleY } = token.document.texture;
    return Math.max(1, Math.abs(scaleX), Math.abs(scaleY));
  }

  /** Keep the badge the same size on screen, resting on the token or on its elevation. */
  static #placeBadge() {
    const badge = UpNext.#badge;
    if (!badge || badge.destroyed) return;
    const { w, h, tooltip } = UpNext.#token;
    const top = (h * (1 - UpNext.#artScale(UpNext.#token))) / 2;
    badge.scale.set(1 / canvas.stage.scale.x);
    badge.position.set(w / 2, Math.min(top, tooltip?.text ? tooltip.y - tooltip.height : 0));
  }
}
