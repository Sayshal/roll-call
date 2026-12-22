import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';

/** @type {number} Pixels the sampled points are pulled in from a token's edge. */
const INSET = 3;

/** @type {number} Share of a blocking creature's box trimmed from each side. */
const BLOCKER_TRIM = 0.1;

/** @type {number} Points sampled along a line when testing it against cover regions. */
const REGION_SAMPLES = 8;

/** @type {string} Region behaviour type that gives cover. */
export const OBSTACLE_TYPE = `${MODULE.ID}.coverObstacle`;

/**
 * Centre of a token's space.
 * @param {TokenDocument} token The token.
 * @returns {{x: number, y: number}} Scene point.
 */
function tokenCenter(token) {
  return token.getCenterPoint({ x: token.x, y: token.y });
}

/**
 * Sample points of a token's space.
 * @param {TokenDocument} token The token.
 * @returns {{x: number, y: number}[]} Scene points.
 */
function tokenPoints(token) {
  const { x, y } = token;
  const { width, height } = token.getSize();
  const { ELLIPSE_1, ELLIPSE_2 } = CONST.TOKEN_SHAPES;
  const center = tokenCenter(token);
  const polygon = token.getGridSpacePolygon();
  let points;
  if (polygon) points = polygon.map((vertex) => ({ x: x + vertex.x, y: y + vertex.y }));
  else if ([ELLIPSE_1, ELLIPSE_2].includes(token.shape)) {
    points = [
      { x: center.x, y: center.y - height / 2 },
      { x: center.x + width / 2, y: center.y },
      { x: center.x, y: center.y + height / 2 },
      { x: center.x - width / 2, y: center.y }
    ];
  } else {
    points = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height }
    ];
  }
  const unique = points.filter((point, index) => points.findIndex((other) => Math.abs(other.x - point.x) < 1 && Math.abs(other.y - point.y) < 1) === index);
  return unique.map((point) => {
    const dx = center.x - point.x;
    const dy = center.y - point.y;
    const length = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / length) * INSET, y: point.y + (dy / length) * INSET };
  });
}

/**
 * A token's height in scene distance units.
 * @param {TokenDocument} token The token.
 * @param {string} prone `full`, `smaller`, `half` or `ignore`.
 * @returns {number} Height.
 */
function tokenHeight(token, prone) {
  const spaces = token.depth;
  const distance = canvas.grid.distance;
  const height = spaces * distance;
  if (prone === 'full' || prone === 'ignore' || !getAdapter().isProne(token.actor)) return height;
  return prone === 'half' ? height / 2 : Math.max(spaces - 1, 0.5) * distance;
}

/**
 * Cover level from the share of blocked lines: none, half, three-quarters or total, at the world's thresholds.
 * @param {number} blocked Blocked lines.
 * @param {number} total All lines.
 * @returns {number} Level 0 to 3.
 */
function levelFromLines(blocked, total) {
  if (!blocked) return 0;
  if (blocked >= total) return 3;
  const percent = (blocked / total) * 100;
  if (percent >= game.settings.get(MODULE.ID, MODULE.SETTINGS.COVER_THREE_QUARTERS_AT)) return 2;
  return percent >= game.settings.get(MODULE.ID, MODULE.SETTINGS.COVER_HALF_AT) ? 1 : 0;
}

/**
 * The cover regions on the scene with their cover level.
 * @returns {{region: RegionDocument, level: number}[]} Regions.
 */
function coverRegions() {
  return (canvas.scene?.regions.contents ?? []).flatMap((region) =>
    region.behaviors.filter((behavior) => behavior.type === OBSTACLE_TYPE && !behavior.disabled).map((behavior) => ({ region, level: behavior.system.level }))
  );
}

/**
 * Creatures that can block lines between two tokens.
 * @param {TokenDocument|null} attacker Attacking token, or the one behind an attacking point.
 * @param {TokenDocument} target Target token.
 * @param {object} rules The options of `computeCover` that decide who blocks.
 * @param {boolean} rules.ignoreFriendly Ignore creatures friendly to the attacker.
 * @param {string} rules.prone How prone creatures count.
 * @param {boolean} rules.dead Whether defeated creatures give cover.
 * @returns {{box: PIXI.Rectangle, bottom: number, top: number}[]} Blockers.
 */
function creatureBlockers(attacker, target, { ignoreFriendly, prone, dead }) {
  const ids = new Set([attacker?.id, target.id]);
  const levels = new Set([attacker?.level, target.level]);
  return target.parent.tokens
    .filter((token) => !ids.has(token.id) && token.actor && !token.hidden && (token.object ? token.object.visible : levels.has(token.level)))
    .filter((token) => !token.actor.statuses.has('ethereal'))
    .filter((token) => dead || (!token.combatant?.isDefeated && !token.actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED)))
    .filter((token) => !(ignoreFriendly && attacker && token.disposition === attacker.disposition))
    .filter((token) => !(prone === 'ignore' && getAdapter().isProne(token.actor)))
    .map((token) => {
      const { width, height } = token.getSize();
      const trimX = width * BLOCKER_TRIM;
      const trimY = height * BLOCKER_TRIM;
      return { box: new PIXI.Rectangle(token.x + trimX, token.y + trimY, width - trimX * 2, height - trimY * 2), bottom: token.elevation, top: token.elevation + tokenHeight(token, prone) };
    });
}

/**
 * Whether a creature stands in a line at the height the line passes it.
 * @param {{box: PIXI.Rectangle, bottom: number, top: number}} blocker The creature.
 * @param {{x: number, y: number, elevation: number}} a Start.
 * @param {{x: number, y: number, elevation: number}} b End.
 * @returns {boolean} Whether it blocks.
 */
function blocksLine({ box, bottom, top }, a, b) {
  if (!box.lineSegmentIntersects(a, b, { inside: true })) return false;
  const t = Math.clamp(((box.center.x - a.x) * (b.x - a.x) + (box.center.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1), 0, 1);
  const z = a.elevation + (b.elevation - a.elevation) * t;
  return z >= bottom && z <= top;
}

/**
 * Highest level among the cover regions a line crosses.
 * @param {{region: RegionDocument, level: number}[]} regions Cover regions.
 * @param {{x: number, y: number, elevation: number}} a Start.
 * @param {{x: number, y: number, elevation: number}} b End.
 * @returns {number} Level 0 to 3.
 */
function regionLevelOn(regions, a, b) {
  const points = Array.fromRange(REGION_SAMPLES - 1, 1).map((step) => {
    const t = step / REGION_SAMPLES;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, elevation: a.elevation + (b.elevation - a.elevation) * t };
  });
  return Math.max(0, ...regions.filter(({ region }) => points.some((point) => region.testPoint(point))).map(({ level }) => level));
}

/**
 * Work out the cover a target has from an attacker, or from a point such as an area's origin.
 * The attacker point with the least cover counts.
 * Walls can give any level; creatures and cover regions give at most their own cap.
 * Tokens are read from their documents, so they need not be drawn, only on the viewed scene.
 * @param {TokenDocument|object} attacker Attacking token, or a point with x, y and elevation.
 * @param {TokenDocument} target Target token.
 * @param {object} [options] Options, defaulting to the world settings.
 * @param {TokenDocument|null} [options.caster] The token behind an attacking point: it never blocks, and decides who is friendly.
 * @param {string} [options.wallType] `move` or `sight` walls.
 * @param {number} [options.creatureMax] Most cover a creature gives.
 * @param {boolean} [options.ignoreFriendly] Ignore creatures friendly to the attacker.
 * @param {string} [options.prone] How prone creatures count.
 * @param {boolean} [options.dead] Whether defeated creatures give cover.
 * @param {string} [options.algorithm] `corners` or `center`.
 * @param {object[]} [options.trace] Filled with the lines that count, as `{ a, b, blocked }`.
 * @returns {number} Level 0 to 3.
 */
export function computeCover(attacker, target, options = {}) {
  const get = (key) => game.settings.get(MODULE.ID, key);
  const {
    wallType = get(MODULE.SETTINGS.COVER_WALL_TYPE),
    creatureMax = Number(get(MODULE.SETTINGS.COVER_FROM_CREATURES)),
    ignoreFriendly = get(MODULE.SETTINGS.COVER_IGNORE_FRIENDLY),
    prone = get(MODULE.SETTINGS.COVER_PRONE),
    dead = get(MODULE.SETTINGS.COVER_DEAD_CREATURES),
    algorithm = get(MODULE.SETTINGS.COVER_ALGORITHM),
    caster = null,
    trace
  } = options;
  const isToken = attacker instanceof foundry.documents.TokenDocument;
  const pointZ = Number.isFinite(attacker.elevation) ? attacker.elevation : target.elevation;
  const fromZ = isToken ? attacker.elevation + tokenHeight(attacker, 'full') * 0.75 : pointZ;
  const toZ = target.elevation + tokenHeight(target, prone) / 2;
  const origins = !isToken ? [{ x: attacker.x, y: attacker.y }] : algorithm === 'center' ? [tokenCenter(attacker)] : tokenPoints(attacker);
  const from = origins.map(({ x, y }) => ({ x, y, elevation: fromZ }));
  const to = tokenPoints(target).map(({ x, y }) => ({ x, y, elevation: toZ }));
  const blockers = creatureBlockers(isToken ? attacker : caster, target, { ignoreFriendly, prone, dead });
  const regions = coverRegions();
  const backend = CONFIG.Canvas.polygonBackends[wallType];
  const sceneLevel = canvas.scene.levels.get((isToken ? attacker : target).level) ?? canvas.level;
  let best = 3;
  for (const a of from) {
    let walls = 0;
    let creatures = 0;
    let regionLevel = 0;
    const lines = [];
    for (const b of to) {
      if (backend.testCollision(a, b, { type: wallType, mode: 'any', level: sceneLevel })) {
        walls += 1;
        lines.push({ a, b, blocked: 'wall' });
        continue;
      }
      const blocked = blockers.some((blocker) => blocksLine(blocker, a, b));
      if (blocked) creatures += 1;
      lines.push({ a, b, blocked: blocked ? 'creature' : 'open' });
      if (regions.length) regionLevel = Math.max(regionLevel, regionLevelOn(regions, a, b));
    }
    const level = Math.max(levelFromLines(walls, to.length), Math.min(levelFromLines(walls + creatures, to.length), creatureMax), regionLevel);
    if (trace && (!trace.length || level < best)) trace.splice(0, trace.length, ...lines);
    best = Math.min(best, level);
    if (!best) break;
  }
  return best;
}
