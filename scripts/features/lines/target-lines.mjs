import { MODULE } from '../../constants.mjs';
import { controlsCombatant } from '../../utils/combat.mjs';
import { onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { animateLines, drawDashed, drawQueue, linkWidth } from './lines.mjs';

/** Lines from the acting combatant's token to its users' targets. */
export class TargetLines {
  /** @type {PIXI.Graphics|null} Lines drawn on the interface layer. */
  static #lines = null;

  /** @type {Array<Array<Token|User>>} Source token, target token and user of each line from the last full draw. */
  static #shown = [];

  /** @type {Set<string>} Token ids found by the last draw. */
  static #linked = new Set();

  /** Redraw on combat, target, hover and user changes, and refreshes of linked tokens, when the mode is not "never". */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.CANVAS_AIDS) || game.settings.get(MODULE.ID, MODULE.SETTINGS.TARGET_LINES) === 'never') return;
    const queue = drawQueue(TargetLines.#draw);
    for (const hook of ['canvasReady', 'updateCombat', 'deleteCombat', 'createCombatant', 'deleteCombatant', 'updateCombatant', 'deleteToken', 'targetToken', 'hoverToken', 'userConnected'])
      Hooks.on(hook, queue);
    onSettingChange([MODULE.SETTINGS.TARGET_LINES_GM], queue);
    Hooks.on('refreshToken', (token, flags) => TargetLines.#linked.has(token.id) && (flags.refreshPosition || flags.refreshVisibility || flags.refreshState) && queue());
  }

  /**
   * Source, target and user for each line this client may see.
   * Players get no line touching a token or combatant hidden from them, nor GM targets unless the world allows it.
   * @param {string} mode `hover` or `always`.
   * @returns {Array<Array<Token|User>>} Source token, target token and user for each line.
   */
  static #pairs(mode) {
    const combat = game.combat;
    TargetLines.#linked.clear();
    if (!combat?.started || combat.scene !== canvas.scene) return [];
    const showGM = game.user.isGM || game.settings.get(MODULE.ID, MODULE.SETTINGS.TARGET_LINES_GM);
    const sources = mode === 'hover' ? combat.combatants.filter((combatant) => combatant.token?.object?.hover) : [combat.combatant];
    const pairs = [];
    for (const combatant of sources) {
      const source = combatant?.token?.object;
      if (!source) continue;
      TargetLines.#linked.add(source.id);
      for (const user of game.users) {
        if (!user.active || (user.isGM && !showGM) || !controlsCombatant(user, combatant)) continue;
        for (const id of new Set(Array.from(user.targets, (token) => token.id))) {
          const target = canvas.tokens.get(id);
          if (!target) continue;
          TargetLines.#linked.add(id);
          if (target === source || !source.visible || !combatant.visible || !target.visible || target.combatant?.visible === false) continue;
          pairs.push([source, target, user]);
        }
      }
    }
    return pairs;
  }

  /** Find the lines to show and draw them. */
  static #draw() {
    if (!canvas.ready) return;
    const mode = game.settings.get(MODULE.ID, MODULE.SETTINGS.TARGET_LINES);
    if (!TargetLines.#lines || TargetLines.#lines.destroyed) TargetLines.#lines = canvas.interface.addChild(new PIXI.Graphics());
    const pairs = (TargetLines.#shown = TargetLines.#pairs(mode));
    animateLines(TargetLines.#drawLines, pairs.length > 0);
    TargetLines.#drawLines();
  }

  /**
   * Where a line leaves its source and meets the crosshair on its target.
   * @param {Token} source The source token.
   * @param {Token} target The target token.
   * @returns {{from: {x: number, y: number}, to: {x: number, y: number}, radius: number, close: boolean}} Line geometry.
   */
  static #ends(source, target) {
    const angle = Math.atan2(target.center.y - source.center.y, target.center.x - source.center.x);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const sourceEdge = Math.max(source.w, source.h) / 2;
    const radius = (Math.max(target.w, target.h) / 2) * 1.25;
    return {
      from: { x: source.center.x + cos * sourceEdge, y: source.center.y + sin * sourceEdge },
      to: { x: target.center.x - cos * radius, y: target.center.y - sin * radius },
      radius,
      close: Math.hypot(target.center.x - source.center.x, target.center.y - source.center.y) <= sourceEdge + radius
    };
  }

  /** Redraw every line, its dashes marching toward a crosshair on the target. */
  static #drawLines = () => {
    if (!TargetLines.#lines || TargetLines.#lines.destroyed) return;
    const lines = TargetLines.#lines.clear();
    const width = linkWidth() * 1.5;
    const [dash, gap] = [width * 4, width * 2];
    const offset = (performance.now() / 1000) * width * 12;
    const ringed = new Set();
    for (const [source, target, user] of TargetLines.#shown) {
      if (source.destroyed || target.destroyed) continue;
      const { from, to, radius, close } = TargetLines.#ends(source, target);
      if (!close) {
        lines.lineStyle({ width: width + 2, color: 0x000000, alpha: 0.5 });
        drawDashed(lines, from, to, dash, gap, offset);
        lines.lineStyle({ width, color: Number(user.color), alpha: 1 });
        drawDashed(lines, from, to, dash, gap, offset);
      }
      if (ringed.has(target)) continue;
      ringed.add(target);
      TargetLines.#crosshair(lines, target, radius, width);
    }
  };

  /**
   * Draw a ring with four inward ticks around a target, in its disposition color over a dark outline.
   * @param {PIXI.Graphics} lines The graphics to draw into.
   * @param {Token} target The target token.
   * @param {number} radius Ring radius.
   * @param {number} width Line width.
   */
  static #crosshair(lines, target, radius, width) {
    const { x, y } = target.center;
    const tick = width * 4;
    for (const [lineWidth, color, alpha] of [
      [width + 2, 0x000000, 0.5],
      [width, Number(target.getDispositionColor()), 1]
    ]) {
      lines.lineStyle({ width: lineWidth, color, alpha }).drawCircle(x, y, radius);
      for (const [dx, dy] of [
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0]
      ])
        lines.moveTo(x + dx * (radius + tick / 2), y + dy * (radius + tick / 2)).lineTo(x + dx * (radius - tick), y + dy * (radius - tick));
    }
  }
}
