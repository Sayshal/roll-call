import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { controlsCombatant } from '../../utils/combat.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { animateLines, drawDashedRing, drawQueue, linkWidth } from './lines.mjs';

/** Rings on summons, chained to their summoner. */
export class SummonLines {
  /** @type {PIXI.Graphics|null} Rings and chains drawn on the interface layer. */
  static #lines = null;

  /** @type {Array<{summoner: Token, summon: Token, color: number, chained: boolean}>} Pairs found by the last draw. */
  static #shown = [];

  /** @type {Set<string>} Token ids found by the last draw. */
  static #linked = new Set();

  /** Redraw on combat and token changes. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.CANVAS_AIDS) || game.settings.get(MODULE.ID, MODULE.SETTINGS.SUMMON_LINES) === 'never') return;
    const queue = drawQueue(SummonLines.#draw);
    for (const hook of [
      'canvasReady',
      'createCombat',
      'updateCombat',
      'deleteCombat',
      'createCombatant',
      'deleteCombatant',
      'updateCombatant',
      'createToken',
      'deleteToken',
      'hoverToken',
      'controlToken'
    ])
      Hooks.on(hook, queue);
    Hooks.once('ready', queue);
    Hooks.on('refreshToken', (token, flags) => SummonLines.#linked.has(token.id) && (flags.refreshPosition || flags.refreshVisibility || flags.refreshState) && queue());
  }

  /**
   * Summoner token, summon token, color and whether to chain them, for each pair this client may see.
   * Whether a pair shows and chains.
   * Players get no pair of a summoner no player owns.
   * @param {string} mode `hover` or `always`.
   * @returns {Array<{summoner: Token, summon: Token, color: number, chained: boolean}>} Visible pairs.
   */
  static #pairs(mode) {
    const combat = game.combat;
    SummonLines.#linked.clear();
    if (!combat?.started) return [];
    const pairs = [];
    for (const combatant of combat.combatants) {
      const summoner = combatant.token?.object;
      if (!summoner || (!game.user.isGM && !combatant.hasPlayerOwner)) continue;
      for (const actor of getAdapter().lineSummons(combatant.actor)) {
        for (const summon of actor.getActiveTokens()) {
          SummonLines.#linked.add(summoner.id).add(summon.id);
          if (!summoner.visible || !combatant.visible || !summon.visible || summon.combatant?.visible === false) continue;
          const acting = combatant === combat.combatant;
          const chained = [summoner, summon].some((token) => token.hover || (acting && token.controlled));
          if (!chained && (mode === 'hover' || !acting)) continue;
          pairs.push({ summoner, summon, color: SummonLines.#ownerColor(combatant), chained });
        }
      }
    }
    return pairs;
  }

  /**
   * The summoner's player color, or its disposition color.
   * @param {Combatant} combatant The summoner's combatant.
   * @returns {number} Color.
   */
  static #ownerColor(combatant) {
    if (!combatant.hasPlayerOwner) return Number(combatant.token.object.getDispositionColor());
    const user = game.users.find((u) => u.character === combatant.actor) ?? game.users.find((u) => controlsCombatant(u, combatant));
    return Number(user?.color ?? combatant.token.object.getDispositionColor());
  }

  /** Find the pairs to show and draw them, turning the rings while any pair shows. */
  static #draw() {
    if (!canvas.ready) return;
    const mode = game.settings.get(MODULE.ID, MODULE.SETTINGS.SUMMON_LINES);
    if (!SummonLines.#lines || SummonLines.#lines.destroyed) SummonLines.#lines = canvas.interface.addChild(new PIXI.Graphics());
    SummonLines.#shown = mode === 'never' ? [] : SummonLines.#pairs(mode);
    animateLines(SummonLines.#drawLines, SummonLines.#shown.length > 0);
    SummonLines.#drawLines();
  }

  /** Redraw every ring and chain. */
  static #drawLines = () => {
    if (!SummonLines.#lines || SummonLines.#lines.destroyed) return;
    const lines = SummonLines.#lines.clear();
    const width = linkWidth();
    const rotation = performance.now() / 1500;
    const ringed = new Set();
    for (const { summoner, summon, color, chained } of SummonLines.#shown) {
      if (summoner.destroyed || summon.destroyed) continue;
      const isNew = !ringed.has(summon);
      ringed.add(summon);
      for (const style of [
        { width: width * 1.5 + 2, color: 0x000000, alpha: 0.5 },
        { width: width * 1.5, color, alpha: 1 }
      ]) {
        lines.lineStyle(style);
        if (chained) SummonLines.#chain(lines, summoner, summon, width);
        if (isNew) drawDashedRing(lines, summon.center, (Math.max(summon.w, summon.h) / 2) * 1.2, 12, rotation);
      }
    }
  };

  /**
   * Draw a chain from a summoner to its summon.
   * @param {PIXI.Graphics} lines The graphics to draw into.
   * @param {Token} from The summoner token.
   * @param {Token} to The summon token.
   * @param {number} width Line width.
   */
  static #chain(lines, from, to, width) {
    const angle = Math.atan2(to.center.y - from.center.y, to.center.x - from.center.x);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const start = Math.max(from.w, from.h) / 2;
    const end = Math.hypot(to.center.x - from.center.x, to.center.y - from.center.y) - (Math.max(to.w, to.h) / 2) * 1.2;
    const [length, height] = [width * 7, width * 3];
    const step = length * 0.8;
    for (let i = 0, along = start + length / 2; along + length / 2 <= end; i++, along += step) {
      const center = { x: from.center.x + cos * along, y: from.center.y + sin * along };
      if (i % 2) {
        lines.moveTo(center.x - (cos * length) / 2, center.y - (sin * length) / 2).lineTo(center.x + (cos * length) / 2, center.y + (sin * length) / 2);
        continue;
      }
      const points = [];
      for (let k = 0; k < 16; k++) {
        const t = (k / 16) * Math.PI * 2;
        const [x, y] = [(Math.cos(t) * length) / 2, (Math.sin(t) * height) / 2];
        points.push(center.x + x * cos - y * sin, center.y + x * sin + y * cos);
      }
      lines.drawPolygon(points);
    }
  }
}
