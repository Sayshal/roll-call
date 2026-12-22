import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { registerDefeatWatcher } from '../../utils/combat.mjs';
import { addTokenTool } from '../../utils/core-actions.mjs';
import { randomEntry, reducedMotion } from '../../utils/effects.mjs';
import { registerHealthWatcher } from '../../utils/health.mjs';
import { addTokenField, cachedSetting, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';

/** @type {number} Splats kept per scene; the oldest trails go first, then the oldest of the rest. */
const MAX_SPLATS = 200;

/** @type {number} Trail marks one movement may leave. */
const MAX_MARKS = 16;

/** @type {number} Milliseconds a spray or pool takes to spread. */
const SPREAD_TIME = 320;

/** @type {number} Rounds blood stays fresh before it fades, and rounds the fading takes. */
const FADE_ROUNDS = 2;

/** @type {number} Milliseconds one splat takes to fade once its encounter is over. */
const DRY_TIME = 15000;

/** @type {number} Most milliseconds between the first and last splat starting to fade. */
const DRY_SPREAD = 44000;

/** @type {number} Milliseconds between redraws while blood fades. */
const FADE_STEP = 100;

/** @type {number} Share a pool grows by as a creature goes from barely hurt to dead. */
const POOL_GROWTH = 0.08;

/** @type {number} Width of a pool picture as a multiple of the pool in it; the rest holds loose drops. */
const POOL_PICTURE = 1.4;

/** @type {Object<string, string[]>} Floor pictures in `assets/blood`. */
const FLOOR = { pool: ['1', '2', '3', '4', '5', '6'], drip: ['1', '2', '3'], drops: ['1', '2', '3', '4'], smear: ['1', '2', '3', '4', '5', '6', '7', '8'] };

/** @type {Object<string, string[]>} Spray pictures by kind of hit. */
const SPRAYS = {
  slashing: ['slash', 'cast-off', 'whip'],
  claw: ['claw'],
  piercing: ['jet', 'spurt', 'exit', 'arrow'],
  bite: ['jet', 'exit', 'burst'],
  bludgeoning: ['burst', 'fingers'],
  other: ['exit', 'burst']
};

/** @type {Object<string, string[]>} Critical hit pictures by kind of hit. */
const CRITS = {
  slashing: ['geyser', 'explosion'],
  claw: ['claw'],
  piercing: ['geyser'],
  bite: ['geyser', 'explosion'],
  bludgeoning: ['explosion', 'geyser'],
  other: ['explosion']
};

/** @type {number} How much larger a critical hit's picture is drawn than a normal hit's. */
const CRIT_SCALE = 1.9;

/** @type {Object<string, {x: number, y: number}>} Where blood leaves the creature, by the first word of the picture's name. */
const ORIGINS = { spray: { x: 42 / 440, y: 0.5 }, crit: { x: 192 / 640, y: 0.5 }, drip: { x: 0.1, y: 0.5 }, drops: { x: 0.1, y: 0.5 }, smear: { x: 0.1, y: 0.5 } };

/** @type {RegExp} Picture names of trail marks. */
const TRAIL = /^(drip|drops|smear)/;

/**
 * A random whole number of degrees.
 * @returns {number} Degrees.
 */
const turn = () => Math.floor(Math.random() * 360);

/** @type {string[]} Damage types that say how a weapon wounds. */
const PHYSICAL = ['slashing', 'piercing', 'bludgeoning'];

/** @type {Object<string, string>} Words of attack names by the wound they leave. */
const WORDS = {
  claw: 'claw talon rend rake scratch shred fingernail nails swipe paw',
  bite: 'bite jaw jaws fang teeth tooth maw chomp gnash gnaw mandible chew',
  slashing:
    'sword blade axe saber sabre scimitar scythe sickle glaive halberd falchion kukri katana cutlass cleaver machete whip razor hatchet slash cut slice dogslicer khopesh fauchard guisarme falx shears sawtooth urumi chakram',
  piercing:
    'dagger knife spear bow crossbow arrow javelin rapier trident pike lance dart pick beak stinger sting horn tusk gore spike spine thorn quill needle proboscis harpoon stab impale pierce shuriken starknife ranseur partisan spetum stiletto dirk estoc shortsword blowgun musket rifle pistol revolver shotgun gun flintlock ballista antler barb fork pitchfork skewer stake shard sai bullet shot',
  bludgeoning:
    'fist slam club mace staff quarterstaff hammer maul flail sling rock boulder hoof hooves tail pseudopod tentacle wing morningstar unarmed punch kick foot stomp bash smash crush constrict ram headbutt sap baton cudgel gauntlet knuckle branch limb torch shield bola boomerang stone pummel trample crash buffet nunchaku tonfa scepter anvil fling slap knee elbow handwraps root'
};

/** @type {Map<string, string>} Kind of wound by word. */
const KINDS = new Map(Object.entries(WORDS).flatMap(([kind, words]) => words.split(' ').map((word) => [word, kind])));

/** @type {string[]} Words long enough to recognise at the end of a compound, longest first. */
const ENDINGS = [...KINDS.keys()].filter((word) => word.length >= 4 || word === 'axe' || word === 'bow').sort((a, b) => b.length - a.length);

/** @type {string[]} Words that end like a listed one by accident. */
const NOT_COMPOUNDS = ['rainbow', 'bloodshot', 'surrender', 'drake', 'mandrake'];

/**
 * The wound one word of an attack's name suggests.
 * @param {string} word Lower-case word.
 * @returns {string|undefined} Kind of wound.
 */
function wordKind(word) {
  for (const form of [word, word.replace(/s$/, ''), word.replace(/es$/, '')]) {
    if (KINDS.has(form)) return KINDS.get(form);
    const ending = NOT_COMPOUNDS.includes(form) ? null : ENDINGS.find((end) => form.endsWith(end));
    if (ending) return KINDS.get(ending);
  }
}

/**
 * How a hit wounds, from its damage type or attack name.
 * @param {string|null} type Main damage type.
 * @param {string|null} name The attack's name, its slug or both.
 * @returns {string} `claw`, `bite`, `slashing`, `piercing`, `bludgeoning` or `other`.
 */
function hitKind(type, name) {
  const words = (name ?? '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  const named = words.map(wordKind).findLast(Boolean);
  if (['claw', 'bite'].includes(named) && type !== 'bludgeoning') return named;
  return PHYSICAL.includes(type) ? type : (named ?? 'other');
}

/** Blood under and around wounded creatures. The primary GM stores it on the scene; every client draws it. */
export class Blood {
  /** @type {Map<string, PIXI.Texture>} Loaded art by file name. */
  static #textures = new Map();

  /** @type {Map<string, foundry.canvas.primary.PrimaryGraphics>} Floor drawing per level and elevation. */
  static #layers = new Map();

  /** @type {Map<string, PIXI.Polygon>} Area each splat can reach without crossing a wall, by splat id. */
  static #reach = new Map();

  /** @type {Map<Scene, Map<string, object>>} New and changed splats waiting to be stored, by scene and splat id. */
  static #pending = new Map();

  /** @type {string|null} Number of the last trail picture, so the next one differs. */
  static #lastMark = null;

  /** @type {Map<string, number>|null} Size of each splat last drawn, by id; null until a scene's first drawing. */
  static #drawn = null;

  /** @type {Map<string, {splat: object, from: number, start: number, layer: foundry.canvas.primary.PrimaryGraphics}>} Splats still spreading. */
  static #spreading = new Map();

  /**
   * Tokens still sliding along their path, by token id.
   * @type {Map<string, {at: {x: number, y: number}, walked: number, planned: number, starts: Map<string, number>, next: number, end: Promise}>}
   */
  static #walks = new Map();

  /** @type {Map<string, {from: number, to: number, start: number}>} Each encounter's progress in rounds, by combat id. */
  static #clocks = new Map();

  /** @type {number|null} Timer for the next redraw while blood fades. */
  static #fadeTimer = null;

  /** Store the waiting splats once a burst of damage is over. */
  static #flush = foundry.utils.debounce(async () => {
    for (const [scene, waiting] of Blood.#pending) {
      const changed = new Map(waiting);
      const kept = Blood.#splats(scene).filter(({ i }) => !changed.has(i));
      const all = [...kept, ...changed.values()].filter((splat) => Blood.#alpha(splat) > 0);
      const spare = new Set(all.filter(({ a }) => TRAIL.test(a)).slice(0, Math.max(0, all.length - MAX_SPLATS)));
      if (changed.size || all.length < kept.length) await scene.setFlag(MODULE.ID, MODULE.FLAGS.SPLATS, all.filter((splat) => !spare.has(splat)).slice(-MAX_SPLATS));
      for (const [id, splat] of changed) if (waiting.get(id) === splat) waiting.delete(id);
      if (!waiting.size) Blood.#pending.delete(scene);
    }
  }, 100);

  /** Record, draw and clear blood while the setting is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.BLOOD)) return;
    registerHealthWatcher();
    registerDefeatWatcher();
    Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, Blood.#onHealthChange);
    Hooks.on(MODULE.HOOKS.DEFEAT_CHANGE, (combatant, defeated) => defeated && combatant.token && Blood.#pool(combatant.token));
    Hooks.on('moveToken', Blood.#onMove);
    Hooks.on('refreshToken', Blood.#onRefreshToken);
    addTokenTool('rollCallClearBlood', 'ROLLCALL.Blood.Clear', 'fa-solid fa-droplet-slash', () => canvas.scene?.unsetFlag(MODULE.ID, MODULE.FLAGS.SPLATS));
    Hooks.on('canvasReady', Blood.#onCanvasReady);
    Hooks.on('updateScene', (scene, changes) => scene === canvas.scene && foundry.utils.hasProperty(changes, `flags.${MODULE.ID}`) && Blood.#drawFloor());
    Hooks.on('updateToken', (token, changes) => 'hidden' in changes && token.parent === canvas.scene && Blood.#drawFloor());
    Hooks.on('deleteToken', (token) => token.parent === canvas.scene && Blood.#drawFloor());
    Hooks.on('updateCombat', Blood.#onUpdateCombat);
    Hooks.on('deleteCombat', Blood.#onDeleteCombat);
    const { BLOOD_ON_DEVICE, BLOOD_SCALE, BLOOD_COLOR, BLOOD_CLEANUP } = MODULE.SETTINGS;
    onSettingChange([BLOOD_CLEANUP], () => {
      Blood.#drawFloor();
      Blood.#tidy(canvas.scene);
    });
    onSettingChange([BLOOD_ON_DEVICE, BLOOD_SCALE, BLOOD_COLOR], () => {
      Blood.#reach.clear();
      Blood.#drawFloor();
    });
    addTokenField('.tab[data-tab="appearance"]', MODULE.FLAGS.BLOOD_COLOR, 'ROLLCALL.Blood.TokenColor', (config) => foundry.applications.elements.HTMLColorPickerElement.create(config));
  }

  /**
   * A scene's stored splats.
   * @param {Scene} scene The scene.
   * @returns {object[]} Splats, oldest first.
   */
  static #splats(scene) {
    return scene.getFlag(MODULE.ID, MODULE.FLAGS.SPLATS) ?? [];
  }

  /**
   * Whether a token has lost enough health to bleed.
   * @param {TokenDocument} token The token.
   * @returns {boolean} Whether it bleeds.
   */
  static #bleeds(token) {
    const health = token.actor ? getAdapter().healthFraction(token.actor) : null;
    if (health == null || health >= 1 || (1 - health) * 100 < cachedSetting(MODULE.SETTINGS.BLOOD_THRESHOLD)) return false;
    return !cachedSetting(MODULE.SETTINGS.BLOOD_COMBAT_ONLY) || game.combats.some((combat) => combat.started && combat.combatants.some((combatant) => combatant.token === token));
  }

  /**
   * A token's own blood colour: its token setting, else its creature type's.
   * @param {TokenDocument|null} token The token.
   * @param {Actor} [actor] The creature, when it may have no token.
   * @returns {string|null} Hex colour, or null to use the base colour.
   */
  static colorOf(token, actor = token.actor) {
    const own = token?.getFlag(MODULE.ID, MODULE.FLAGS.BLOOD_COLOR);
    const type = own ? null : cachedSetting(MODULE.SETTINGS.BLOOD_TYPE_COLORS)[getAdapter().creatureTypeId(actor)]?.color;
    return own || type ? foundry.utils.Color.from(own || type).css : null;
  }

  /**
   * Bleed every token of a creature that lost health, on the GM's scene and the active scene.
   * @param {Actor} actor The actor.
   * @param {object} change The health change.
   */
  static #onHealthChange(actor, change) {
    if (!ATLAS.isPrimaryGM || change.delta >= 0) return;
    const severity = Math.min(1, -change.delta / (change.after.max || 1));
    for (const token of actor.getDependentTokens({ scenes: [...new Set([canvas.scene, game.scenes.active])].filter(Boolean) })) {
      if (!Blood.#bleeds(token)) continue;
      Blood.#pool(token);
      Blood.#spray(token, change.source, hitKind(change.type, change.weapon), severity, change.critical);
    }
  }

  /**
   * Width of a token's space.
   * @param {TokenDocument} token The token.
   * @returns {number} Pixels.
   */
  static #span(token) {
    const { width, height } = token.getSize();
    return Math.max(width, height);
  }

  /**
   * Pool blood where a bleeding token stands, growing the pool already there as the token loses health.
   * @param {TokenDocument} token The token.
   */
  static #pool(token) {
    if (!ATLAS.isPrimaryGM || !Blood.#bleeds(token)) return;
    const span = Blood.#span(token);
    const { x, y } = token.getCenterPoint();
    const lost = 1 - Math.clamp(getAdapter().healthFraction(token.actor), 0, 1);
    const size = Math.round(span * POOL_PICTURE * (1 + POOL_GROWTH * lost));
    const waiting = Blood.#pending.get(token.parent);
    const here = [...Blood.#splats(token.parent).filter(({ i }) => !waiting?.has(i)), ...(waiting?.values() ?? [])].findLast(
      (splat) => splat.o === token.id && splat.e === token.elevation && Math.hypot(splat.x - x, splat.y - y) < span * 0.4
    );
    if (!here) Blood.#store(token, `pool-${randomEntry(FLOOR.pool)}`, { x, y, r: turn(), o: token.id }, size);
    else if (size > here.s || here.n || here.d) Blood.#queue(token.parent, { ...here, n: undefined, d: undefined, ...Blood.#stamp(token), s: Math.max(size, here.s) });
  }

  /**
   * Throw blood from a bleeding token, away from the attacker.
   * @param {TokenDocument} token The token.
   * @param {string|null} source Attacker's actor uuid; without one nothing is thrown.
   * @param {string} kind Kind of hit.
   * @param {number} severity Share of its health the hit took, 0 to 1.
   * @param {boolean} critical Whether it was a critical hit.
   */
  static #spray(token, source, kind, severity, critical) {
    const attacker = source ? fromUuidSync(source) : null;
    const { x, y } = token.getCenterPoint();
    const distance = (other) => Math.hypot(x - other.x, y - other.y);
    const from = (attacker?.getDependentTokens({ scenes: [token.parent] }) ?? [])
      .filter((other) => other !== token)
      .map((other) => other.getCenterPoint())
      .sort((a, b) => distance(a) - distance(b))[0];
    if (!from || !distance(from)) return;
    const span = Blood.#span(token);
    const angle = Math.atan2(y - from.y, x - from.x);
    const center = { x, y };
    let start = { x: x + Math.cos(angle) * span * 0.36, y: y + Math.sin(angle) * span * 0.36 };
    if (token.parent === canvas.scene && CONFIG.Canvas.polygonBackends.move.testCollision(center, start, { type: 'move', mode: 'any' })) start = center;
    const length = span * 0.4 + token.parent.grid.size * (0.8 + Math.max(severity, critical ? 0.3 : 0) * 3.2);
    const place = { ...start, r: Math.round(Math.toDegrees(angle) + (Math.random() - 0.5) * 16), f: Math.random() < 0.5 ? 1 : 0 };
    const art = critical ? `crit-${randomEntry(CRITS[kind])}` : `spray-${randomEntry(SPRAYS[kind])}`;
    Blood.#store(token, art, art === 'crit-explosion' ? { ...place, ...center } : place, length * (critical ? CRIT_SCALE : 1));
  }

  /**
   * Leave a trail along a bleeding token's path, heavier as it nears death.
   * @param {TokenDocument} token The moved token.
   * @param {object} movement The movement.
   */
  static #onMove(token, movement) {
    Blood.#follow(token, movement);
    if (!ATLAS.isPrimaryGM || movement.method === 'undo' || !cachedSetting(MODULE.SETTINGS.BLOOD_TRAILS) || !Blood.#bleeds(token)) return;
    const lost = 1 - Math.clamp(getAdapter().healthFraction(token.actor), 0, 1);
    const unit = Math.sqrt(Blood.#span(token) * token.parent.grid.size);
    const gap = () => unit * (1.8 - 1.2 * lost) * (0.6 + Math.random() * 0.8);
    const marks = [];
    let next = Math.random() * gap();
    let walked = 0;
    let straight = { angle: null, length: 0 };
    let from = movement.origin;
    for (const waypoint of movement.passed.waypoints) {
      const start = token.getCenterPoint(from);
      const end = token.getCenterPoint(waypoint);
      from = waypoint;
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      if (CONFIG.Token.movement.actions[waypoint.action]?.teleport) {
        walked += length;
        continue;
      }
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      if (angle !== straight.angle) straight = { angle, length: 0 };
      for (; next < length; next += gap()) {
        const smear = Math.random() < (lost - 0.5) * 2;
        const aside = (Math.random() - 0.5) * unit * (smear ? 0.12 : 0.4);
        const place = {
          x: start.x + Math.cos(angle) * next - Math.sin(angle) * aside,
          y: start.y + Math.sin(angle) * next + Math.cos(angle) * aside,
          e: waypoint.elevation,
          r: Math.round(Math.toDegrees(angle) + 180 + (Math.random() - 0.5) * (smear ? 8 : 40)),
          f: Math.random() < 0.5 ? 1 : 0,
          m: movement.id,
          p: Math.round(walked + next)
        };
        const kind = smear ? 'smear' : lost < 0.4 ? 'drip' : 'drops';
        let size = unit * (smear ? 0.6 + Math.random() ** 2 * 1.3 : 0.3 + lost * 0.3 + Math.random() * 0.2);
        if (smear) {
          size = Math.min(size, unit * 0.5 + straight.length + next);
          place.w = Math.round((0.7 + Math.random() * 0.7) * 100) / 100;
          next += size * 0.6;
        }
        marks.push([kind, place, size]);
      }
      next -= length;
      walked += length;
      straight.length += length;
    }
    const every = Math.max(1, marks.length / MAX_MARKS);
    for (let i = 0; i < marks.length; i += every) {
      const [kind, place, size] = marks[Math.floor(i)];
      Blood.#lastMark = randomEntry(FLOOR[kind].filter((id) => id !== Blood.#lastMark));
      Blood.#store(token, `${kind}-${Blood.#lastMark}`, place, size);
    }
  }

  /**
   * Track a token sliding along its path on this screen, so its trail appears behind it.
   * @param {TokenDocument} token The moved token.
   * @param {object} movement The movement.
   */
  static #follow(token, movement) {
    const end = token.rendered ? token.object.movementAnimationPromise : null;
    if (!end || !cachedSetting(MODULE.SETTINGS.BLOOD_TRAILS)) return;
    const points = [movement.origin, ...movement.passed.waypoints].map((point) => token.getCenterPoint(point));
    const walk = Blood.#walks.get(token.id) ?? { at: points[0], walked: 0, planned: 0, starts: new Map(), next: Infinity };
    walk.starts.set(movement.id, walk.planned);
    for (let i = 1; i < points.length; i++) walk.planned += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    walk.end = end;
    Blood.#walks.set(token.id, walk);
    const stop = () => {
      if (walk.end !== end || Blood.#walks.get(token.id) !== walk) return;
      Blood.#walks.delete(token.id);
      if (walk.next < Infinity) Blood.#drawFloor();
    };
    end.then(stop, stop);
  }

  /**
   * Show the marks a sliding token has just passed.
   * @param {foundry.canvas.placeables.Token} token The token.
   */
  static #onRefreshToken(token) {
    const walk = Blood.#walks.get(token.id);
    if (!walk) return;
    const { x, y } = token.center;
    walk.walked += Math.hypot(x - walk.at.x, y - walk.at.y);
    walk.at = { x, y };
    if (walk.walked >= walk.next) Blood.#drawFloor();
  }

  /**
   * Whether the token that leaves a mark has yet to reach it on this screen.
   * @param {object} splat The splat.
   * @returns {boolean} Whether to hold the mark back.
   */
  static #isAhead(splat) {
    if (!splat.m) return false;
    const walk = Blood.#walks.values().find(({ starts }) => starts.has(splat.m));
    const distance = walk ? walk.starts.get(splat.m) + splat.p : 0;
    if (!walk || walk.walked >= distance) return false;
    walk.next = Math.min(walk.next, distance);
    return true;
  }

  /**
   * Build a splat and queue it for the scene's flag.
   * @param {TokenDocument} token The bleeding token.
   * @param {string} art Picture name.
   * @param {object} place Centre `x` and `y`, rotation `r` and any other splat fields.
   * @param {number} size Width in pixels, before the size setting.
   */
  static #store(token, art, place, size) {
    const splat = { i: foundry.utils.randomID(8), e: token.elevation, l: token.level, ...place, x: Math.round(place.x), y: Math.round(place.y), s: Math.round(size), a: art, ...Blood.#stamp(token) };
    const color = Blood.colorOf(token);
    if (color) splat.c = color;
    if (token.hidden && !token.getFlag(MODULE.ID, MODULE.FLAGS.HIDDEN_ON_DEATH)) splat.t = token.id;
    Blood.#queue(token.parent, splat);
  }

  /**
   * A scene's splats waiting to be stored, made when missing.
   * @param {Scene} scene The scene.
   * @returns {Map<string, object>} Waiting splats by id.
   */
  static #waiting(scene) {
    if (!Blood.#pending.has(scene)) Blood.#pending.set(scene, new Map());
    return Blood.#pending.get(scene);
  }

  /**
   * How long blood takes to start fading outside an encounter, at the system's round length.
   * @returns {number} Milliseconds.
   */
  static #fadeTime() {
    return FADE_ROUNDS * (CONFIG.time.roundTime || 6) * 1000;
  }

  /**
   * Queue a new or changed splat for the scene's flag.
   * @param {Scene} scene The scene.
   * @param {object} splat The splat.
   */
  static #queue(scene, splat) {
    Blood.#waiting(scene).set(splat.i, splat);
    Blood.#flush();
  }

  /** Load the art once, then draw the scene's splats. */
  static async #onCanvasReady() {
    Blood.#layers.clear();
    Blood.#reach.clear();
    Blood.#spreading.clear();
    Blood.#walks.clear();
    Blood.#drawn = null;
    if (!Blood.#textures.size) {
      const names = [
        ...Object.entries(FLOOR).flatMap(([kind, ids]) => ids.map((id) => `${kind}-${id}`)),
        ...new Set(Object.values(SPRAYS).flatMap((ids) => ids.map((id) => `spray-${id}`))),
        ...new Set(Object.values(CRITS).flatMap((ids) => ids.map((id) => `crit-${id}`)))
      ];
      const textures = await Promise.all(names.map((name) => foundry.canvas.loadTexture(`${MODULE.ASSETS}/blood/${name}.svg`)));
      names.forEach((name, index) => textures[index] && Blood.#textures.set(name, textures[index]));
      if (!canvas.ready) return;
    }
    Blood.#drawFloor();
    Blood.#tidy(canvas.scene);
  }

  /** Redraw the scene's splats. */
  static #drawFloor() {
    if (!canvas.ready || !Blood.#textures.size) return;
    for (const layer of Blood.#layers.values()) if (!layer.destroyed) layer.destroy();
    Blood.#layers.clear();
    const before = Blood.#drawn;
    Blood.#drawn = new Map();
    for (const walk of Blood.#walks.values()) walk.next = Infinity;
    let fading = false;
    const still = !before || reducedMotion();
    for (const splat of cachedSetting(MODULE.SETTINGS.BLOOD_ON_DEVICE) ? Blood.#splats(canvas.scene) : []) {
      if (!Blood.#textures.has(splat.a) || (!game.user.isGM && splat.t && canvas.scene.tokens.get(splat.t)?.hidden)) continue;
      if (splat.l && canvas.scene.levels.get(splat.l)?.isVisible === false) continue;
      if (Blood.#isAhead(splat)) continue;
      const alpha = Blood.#alpha(splat, true);
      if (splat.d && alpha > 0) fading = true;
      Blood.#drawn.set(splat.i, splat.s);
      const from = before?.get(splat.i) ?? 0;
      if (!still && from < splat.s) Blood.#spread(splat, from / splat.s);
      if (Blood.#spreading.has(splat.i)) continue;
      const key = `${splat.l}|${splat.e}`;
      if (!Blood.#layers.has(key)) Blood.#layers.set(key, Blood.#addLayer(splat));
      if (alpha > 0) Blood.#drawSplat(Blood.#layers.get(key), splat, 1, alpha);
    }
    for (const [id, { layer }] of Blood.#spreading)
      if (!Blood.#drawn.has(id)) {
        Blood.#spreading.delete(id);
        if (!layer.destroyed) layer.destroy();
      }
    if (cachedSetting(MODULE.SETTINGS.BLOOD_CLEANUP) === 'permanent') return;
    fading ||= Blood.#clocks.values().some(({ start }) => performance.now() - start < 1000);
    if (fading && !Blood.#fadeTimer)
      Blood.#fadeTimer = setTimeout(() => {
        Blood.#fadeTimer = null;
        Blood.#drawFloor();
      }, FADE_STEP);
  }

  /**
   * An encounter's progress in rounds, counting the turns of the current one.
   * @param {Combat} combat The combat.
   * @param {boolean} [eased] Ease over a second from the last turn's value, for drawing.
   * @returns {number} Rounds, with a fraction.
   */
  static #progress(combat, eased = false) {
    const to = combat.round + (combat.turn ?? 0) / (combat.turns.length || 1);
    if (!eased) return to;
    const now = performance.now();
    let clock = Blood.#clocks.get(combat.id) ?? { from: to, to, start: -Infinity };
    const shown = clock.from + (clock.to - clock.from) * Math.min((now - clock.start) / 1000, 1);
    if (clock.to !== to) clock = { from: shown, to, start: now };
    Blood.#clocks.set(combat.id, clock);
    return shown;
  }

  /**
   * How much of a splat is left, from 1 when fresh to 0 when gone.
   * @param {object} splat The splat.
   * @param {boolean} [eased] Ease between turns, for drawing.
   * @returns {number} Opacity.
   */
  static #alpha(splat, eased = false) {
    const mode = cachedSetting(MODULE.SETTINGS.BLOOD_CLEANUP);
    if (mode === 'permanent') return 1;
    if (splat.d) {
      const [start, end, from] = splat.d;
      return from * (1 - Math.clamp((game.time.serverTime - start) / (end - start), 0, 1));
    }
    if (mode !== 'fade' || !splat.n) return 1;
    const [id, laid] = splat.n;
    const combat = game.combats.get(id);
    const progress = combat ? Blood.#progress(combat, eased) : (Blood.#clocks.get(id)?.to ?? laid);
    return 1 - Math.clamp((progress - laid) / FADE_ROUNDS - 1, 0, 1);
  }

  /**
   * When a token's blood was laid.
   * @param {TokenDocument} token The bleeding token.
   * @returns {{n: Array}|{d: number[]}|{}} Splat fields.
   */
  static #stamp(token) {
    const combat = game.combats.find(({ started, combatants }) => started && combatants.some((combatant) => combatant.token === token));
    if (combat) return { n: [combat.id, Math.round(Blood.#progress(combat) * 100) / 100] };
    if (cachedSetting(MODULE.SETTINGS.BLOOD_CLEANUP) !== 'fade') return {};
    const time = Blood.#fadeTime();
    const now = game.time.serverTime;
    setTimeout(() => Blood.#sweep(token.parent), time * 2 + 500);
    return { d: [now + time, now + time * 2, 1] };
  }

  /**
   * Take faded splats out of a scene. Primary GM only.
   * @param {Scene|null} scene The scene.
   */
  static #sweep(scene) {
    if (!ATLAS.isPrimaryGM || !scene || cachedSetting(MODULE.SETTINGS.BLOOD_CLEANUP) === 'permanent') return;
    Blood.#waiting(scene);
    Blood.#flush();
  }

  /**
   * Fade a scene's blood whose encounter is gone. Primary GM only.
   * @param {Scene|null} scene The scene.
   */
  static #tidy(scene) {
    if (!ATLAS.isPrimaryGM || !scene || cachedSetting(MODULE.SETTINGS.BLOOD_CLEANUP) === 'permanent') return;
    const now = game.time.serverTime;
    const latest = now + Math.max(DRY_SPREAD, Blood.#fadeTime()) + 1000;
    const over = Blood.#splats(scene).filter(({ n, d }) => (d ? d[0] > latest : n && !game.combats.has(n[0])));
    const step = Math.min(2000, DRY_SPREAD / over.length);
    over.forEach((splat, index) => Blood.#queue(scene, { ...splat, d: [Math.round(now + index * step), Math.round(now + index * step + DRY_TIME), Blood.#alpha(splat)] }));
    const last = Math.max(now + over.length * step + DRY_TIME, ...Blood.#splats(scene).map(({ d }) => (d && d[0] <= latest ? d[1] : 0)));
    setTimeout(() => Blood.#sweep(scene), last - now + 500);
    Blood.#sweep(scene);
  }

  /**
   * Fade blood as the turns pass.
   * @param {Combat} combat The combat.
   * @param {object} changes Changed fields.
   */
  static #onUpdateCombat(combat, changes) {
    if (!('turn' in changes || 'round' in changes) || cachedSetting(MODULE.SETTINGS.BLOOD_CLEANUP) !== 'fade') return;
    Blood.#drawFloor();
    for (const scene of Blood.#scenes(combat)) Blood.#sweep(scene);
  }

  /**
   * Fade the blood of an encounter that is over, once its last splats are stored.
   * @param {Combat} combat The deleted combat.
   */
  static async #onDeleteCombat(combat) {
    if (!ATLAS.isPrimaryGM) return;
    const scenes = Blood.#scenes(combat);
    await new Promise((resolve) => setTimeout(resolve, 400));
    for (const scene of scenes) Blood.#tidy(scene);
  }

  /**
   * Scenes an encounter may have bled on.
   * @param {Combat} combat The combat.
   * @returns {Set<Scene>} Scenes.
   */
  static #scenes(combat) {
    return new Set([canvas.scene, game.scenes.active, combat.scene, ...combat.combatants.map((combatant) => combatant.token?.parent)].filter(Boolean));
  }

  /**
   * A drawing on the floor under the tokens at a splat's height.
   * @param {object} splat The splat.
   * @returns {foundry.canvas.primary.PrimaryGraphics} The drawing.
   */
  static #addLayer(splat) {
    const layer = canvas.primary.addChild(new foundry.canvas.primary.PrimaryGraphics({ name: `${MODULE.ID}.blood.${splat.l}|${splat.e}` }));
    layer.elevation = splat.e;
    layer.sortLayer = foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS.TOKENS - 1;
    return layer;
  }

  /**
   * Start a splat spreading out to its full size.
   * @param {object} splat The splat.
   * @param {number} from Share of its size to start at.
   */
  static #spread(splat, from) {
    const layer = Blood.#spreading.get(splat.i)?.layer ?? Blood.#addLayer(splat);
    if (!Blood.#spreading.size) canvas.app.ticker.add(Blood.#onTick);
    Blood.#spreading.set(splat.i, { splat, from, start: performance.now(), layer });
  }

  /** Draw each spreading splat a little larger, and settle the finished ones. */
  static #onTick() {
    let settled = false;
    for (const [id, { splat, from, start, layer }] of Blood.#spreading) {
      const time = Math.min((performance.now() - start) / SPREAD_TIME, 1);
      if (time === 1 || layer.destroyed) {
        Blood.#spreading.delete(id);
        if (!layer.destroyed) layer.destroy();
        settled = true;
        continue;
      }
      layer.clear();
      Blood.#drawSplat(layer, splat, from + (1 - from) * (1 - (1 - time) ** 3));
    }
    if (!Blood.#spreading.size) canvas.app.ticker.remove(Blood.#onTick);
    if (settled) Blood.#drawFloor();
  }

  /**
   * Paint one splat, cut off where a wall stops it.
   * @param {foundry.canvas.primary.PrimaryGraphics} layer Drawing to paint on.
   * @param {object} splat The splat.
   * @param {number} [share] Share of its full size to paint it at.
   * @param {number} [alpha] How much of it is left to see.
   */
  static #drawSplat(layer, splat, share = 1, alpha = 1) {
    const texture = Blood.#textures.get(splat.a);
    const full = splat.s * cachedSetting(MODULE.SETTINGS.BLOOD_SCALE);
    const scale = (full * share) / texture.width;
    const origin = ORIGINS[splat.a.split('-')[0]] ?? { x: 0.5, y: 0.5 };
    const matrix = new PIXI.Matrix()
      .translate(-texture.width * origin.x, -texture.height * origin.y)
      .scale(scale, (splat.f ? -scale : scale) * (splat.w ?? 1))
      .rotate(Math.toRadians(splat.r))
      .translate(splat.x, splat.y);
    const corners = [
      [0, 0],
      [texture.width, 0],
      [texture.width, texture.height],
      [0, texture.height]
    ].map(([x, y]) => matrix.apply(new PIXI.Point(x, y)));
    const key = `${splat.i}|${full}`;
    if (!Blood.#reach.has(key)) {
      const level = canvas.scene.levels.get(splat.l) ?? undefined;
      Blood.#reach.set(key, CONFIG.Canvas.polygonBackends.move.create({ x: splat.x, y: splat.y, elevation: splat.e }, { type: 'move', radius: full, level }));
    }
    const shape = Blood.#reach.get(key).intersectPolygon(new PIXI.Polygon(corners));
    if (shape.points.length < 6) return;
    const color = foundry.utils.Color.from(splat.c ?? cachedSetting(MODULE.SETTINGS.BLOOD_COLOR));
    layer
      .beginTextureFill({ texture, color, alpha: 0.9 * alpha, matrix })
      .drawPolygon(shape.points)
      .endFill();
  }
}
