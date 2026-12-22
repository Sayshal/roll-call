import { MODULE } from '../../constants.mjs';
import { cachedSetting, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { drawQueue } from './lines.mjs';

/** @type {Set<string>} Movement actions that leave no prints; teleports never do. */
const NO_PRINTS = new Set(['fly', 'swim', 'burrow', 'climb', 'jump', 'fall']);

/** @type {number} Distance between prints as a share of the token's width. */
const STRIDE = 0.3;

/** @type {number} Share of the token's width left clear at the start of the path and behind the token. */
const CLEARANCE = 0.35;

/** @type {number} Distance of each foot from the middle of the path as a share of the token's width. */
const STANCE = 0.1;

/** @type {number} Length of a print as a share of the token's width. */
const PRINT_LENGTH = 0.24;

/** @type {number[][][]} Sole and heel of a right foot pointing along x, one unit long and centered. */
const SHOE = [
  [
    [-0.1, -0.13],
    [0.08, -0.17],
    [0.28, -0.18],
    [0.43, -0.12],
    [0.5, -0.01],
    [0.44, 0.1],
    [0.28, 0.17],
    [0.08, 0.15],
    [-0.1, 0.11]
  ],
  [
    [-0.2, -0.12],
    [-0.2, 0.11],
    [-0.36, 0.12],
    [-0.47, 0.07],
    [-0.5, -0.01],
    [-0.47, -0.09],
    [-0.36, -0.13]
  ]
];

/** Footprints along the path the active combatant has walked this turn, drawn under the tokens. */
export class Footprints {
  /** @type {Map<number, foundry.canvas.primary.PrimaryGraphics>} Drawing per elevation. */
  static #layers = new Map();

  /** @type {{token: Token|null, at: {x: number, y: number}, walked: number}} How far along its path the token has slid on this screen. */
  static #walk = { token: null, at: { x: 0, y: 0 }, walked: 0 };

  /** Redraw on movement, combat and vision changes while the setting is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.CANVAS_AIDS)) return;
    const queue = drawQueue(Footprints.#draw);
    onSettingChange([MODULE.SETTINGS.FOOTPRINTS], queue);
    for (const hook of ['canvasReady', 'recordToken', 'updateCombat', 'deleteCombat', 'deleteCombatant', 'updateCombatant', 'deleteToken', 'sightRefresh']) Hooks.on(hook, queue);
    Hooks.on('refreshToken', (token, flags) => token.document === game.combat?.combatant?.token && (flags.refreshVisibility || flags.refreshPosition || flags.refreshSize) && queue());
  }

  /**
   * The active combatant's token, when this user may see its path.
   * @returns {Token|null} The token.
   */
  static #target() {
    if (!cachedSetting(MODULE.SETTINGS.FOOTPRINTS)) return null;
    const combatant = game.combat?.started ? game.combat.combatant : null;
    const token = combatant?.token?.object;
    return token?.visible && combatant.visible ? token : null;
  }

  /**
   * Every print along a token's recorded path, and the length of that path.
   * @param {TokenDocument} token The token.
   * @returns {{prints: object[], length: number}} Prints in walking order.
   */
  static #path(token) {
    const history = token.movementHistory;
    const prints = [];
    let length = 0;
    let next = null;
    let side = 1;
    for (let i = 1; i < history.length; i++) {
      const waypoint = history[i];
      const start = token.getCenterPoint(history[i - 1]);
      const end = token.getCenterPoint(waypoint);
      const distance = Math.hypot(end.x - start.x, end.y - start.y);
      const { width, height } = token.getSize(waypoint);
      const size = Math.min(width, height);
      const bare = NO_PRINTS.has(waypoint.action) || CONFIG.Token.movement.actions[waypoint.action]?.teleport;
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      next ??= size * CLEARANCE;
      for (; next < length + distance; next += size * STRIDE) {
        side = -side;
        if (bare) continue;
        const along = next - length;
        prints.push({
          x: start.x + Math.cos(angle) * along - Math.sin(angle) * side * size * STANCE,
          y: start.y + Math.sin(angle) * along + Math.cos(angle) * side * size * STANCE,
          elevation: waypoint.elevation,
          level: waypoint.level,
          distance: next + size * CLEARANCE,
          angle,
          side,
          size: size * PRINT_LENGTH
        });
      }
      length += distance;
    }
    return { prints, length };
  }

  /**
   * How far along its path the token has slid on this screen, so prints appear behind it.
   * @param {Token} token The token.
   * @param {number} length Length of its recorded path.
   * @returns {number} Distance from the start of the path.
   */
  static #progress(token, length) {
    const walk = Footprints.#walk;
    const { x, y } = token.center;
    const sliding = walk.token === token && token.movementAnimationPromise;
    const walked = sliding ? Math.min(walk.walked + Math.hypot(x - walk.at.x, y - walk.at.y), length) : length;
    Footprints.#walk = { token, at: { x, y }, walked };
    return walked;
  }

  /** Draw the prints this user can see behind the active token, and clear the rest. */
  static #draw() {
    if (!canvas.ready) return;
    for (const [elevation, layer] of Footprints.#layers) {
      if (layer.destroyed) Footprints.#layers.delete(elevation);
      else layer.clear();
    }
    const token = Footprints.#target();
    if (!token) return;
    const { prints, length } = Footprints.#path(token.document);
    const walked = Footprints.#progress(token, length);
    const limited = !game.user.isGM && canvas.visibility.tokenVision;
    for (const print of prints) {
      if (print.distance > walked) break;
      const { x, y, elevation, level } = print;
      if (level && canvas.scene.levels.get(level)?.isVisible === false) continue;
      if (limited && !canvas.visibility.testVisibility({ x, y, elevation }, { object: token, tolerance: 0 })) continue;
      Footprints.#drawPrint(Footprints.#layer(elevation), print);
    }
  }

  /**
   * The drawing for prints at an elevation, added when missing.
   * @param {number} elevation The elevation.
   * @returns {foundry.canvas.primary.PrimaryGraphics} The drawing.
   */
  static #layer(elevation) {
    let layer = Footprints.#layers.get(elevation);
    if (!layer) {
      layer = canvas.primary.addChild(new foundry.canvas.primary.PrimaryGraphics({ name: `${MODULE.ID}.footprints.${elevation}` }));
      layer.elevation = elevation;
      layer.sortLayer = foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS.TOKENS - 1;
      layer.sort = 1;
      Footprints.#layers.set(elevation, layer);
    }
    return layer;
  }

  /**
   * Draw one dark print with a light edge.
   * @param {foundry.canvas.primary.PrimaryGraphics} layer The drawing.
   * @param {object} print The print.
   */
  static #drawPrint(layer, print) {
    const { x, y, angle, side, size } = print;
    const cos = Math.cos(angle) * size;
    const sin = Math.sin(angle) * size;
    for (const part of SHOE) {
      const points = part.flatMap(([px, py]) => [x + px * cos - py * side * sin, y + px * sin + py * side * cos]);
      layer.lineStyle({ width: size * 0.07, color: 0xffffff, alpha: 0.45, alignment: 0.5, join: PIXI.LINE_JOIN.ROUND });
      layer.beginFill(0x15100c, 0.7).drawPolygon(points).endFill();
    }
  }
}
