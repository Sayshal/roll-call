import { randomBetween, randomEntry, reducedMotion } from '../../utils/effects.mjs';
import { BLOOD_FRAGMENT } from '../../utils/shaders.mjs';

/** @type {number} Seconds until the portrait shatters. */
const BREAK = 1.25;

/** @type {number[]} Seconds at which the cracks jump outward. */
const CRACKS = [0.45, 0.75, 1];

/** @type {number[]} How far from the point of impact the cracks reach after each jump, in portrait radii. */
const REACH = [0.45, 0.85, 1.6];

/** @type {number} Pieces the portrait breaks into. */
const SHARDS = 24;

/** @type {number} Hairline cracks that end inside a piece. */
const SPURS = 16;

/** @type {number} Chips knocked loose at each jump. */
const CHIPS = 9;

/** @type {number} Drops thrown out as the portrait breaks. */
const DROPS = 150;

/** @type {object} What to free when the drawing ends. */
const RELEASE = { children: true, texture: true, baseTexture: true };

/**
 * Ease out a share of progress.
 * @param {number} share Progress, 0 to 1.
 * @returns {number} Eased progress.
 */
const ease = (share) => 1 - (1 - Math.clamp(share, 0, 1)) ** 3;

/**
 * The boss's portrait as the boss bar shows it: round, on light stone, with a gold rim.
 * @param {string} src Portrait path.
 * @param {boolean} known Whether to show more than its silhouette.
 * @param {number} size Width in pixels.
 * @param {string} rim Rim color.
 * @returns {Promise<HTMLCanvasElement>} The drawn portrait.
 */
async function drawPortrait(src, known, size, rim) {
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const context = canvas.getContext('2d');
  const half = size / 2;
  const stone = context.createRadialGradient(half, size * 0.35, 0, half, size * 0.35, size * 0.7);
  stone.addColorStop(0, 'rgb(214 206 190)');
  stone.addColorStop(0.6, 'rgb(140 130 116)');
  stone.addColorStop(1, 'rgb(74 68 62)');
  context.arc(half, half, half - 1, 0, Math.PI * 2);
  context.clip();
  context.fillStyle = stone;
  context.fillRect(0, 0, size, size);
  const art = Object.assign(new Image(), { crossOrigin: 'anonymous', src });
  const isLoaded = await art.decode().then(
    () => true,
    () => false
  );
  if (isLoaded) {
    const scale = Math.max(size / art.naturalWidth, size / art.naturalHeight);
    if (!known) context.filter = 'brightness(0.18)';
    context.drawImage(art, half - (art.naturalWidth * scale) / 2, 0, art.naturalWidth * scale, art.naturalHeight * scale);
    context.filter = 'none';
  }
  context.lineWidth = size * 0.04;
  context.strokeStyle = rim;
  context.beginPath();
  context.arc(half, half, half - size * 0.02, 0, Math.PI * 2);
  context.stroke();
  return canvas;
}

/**
 * A smooth random value between -1 and 1 for every point.
 * @returns {Function} Takes x and y.
 */
function roughness() {
  const seed = Math.random() * 1000;
  const hash = (x, y) => {
    const value = Math.sin((x + seed) * 127.1 + (y - seed) * 311.7) * 43758.5453;
    return value - Math.floor(value);
  };
  const mix = (from, to, share) => from + (to - from) * share * share * (3 - 2 * share);
  return (x, y) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    return mix(mix(hash(left, top), hash(left + 1, top), x - left), mix(hash(left, top + 1), hash(left + 1, top + 1), x - left), y - top) * 2 - 1;
  };
}

/**
 * Keep the part of a cell nearer to its own seed than to another.
 * @param {object[]} cell Corners, each with the piece on the far side of the side it starts.
 * @param {{x: number, y: number}} seed The cell's seed.
 * @param {{x: number, y: number}} other The other seed.
 * @param {number} index The other seed's piece.
 * @returns {object[]} Remaining corners.
 */
function clip(cell, seed, other, index) {
  const [dx, dy] = [other.x - seed.x, other.y - seed.y];
  const limit = ((other.x + seed.x) * dx + (other.y + seed.y) * dy) / 2;
  const past = ({ x, y }) => x * dx + y * dy - limit;
  return cell.flatMap((corner, at) => {
    const next = cell[(at + 1) % cell.length];
    const [here, there] = [past(corner), past(next)];
    const kept = here <= 0 ? [corner] : [];
    if (here <= 0 === there <= 0) return kept;
    const share = here / (here - there);
    return [...kept, { x: corner.x + (next.x - corner.x) * share, y: corner.y + (next.y - corner.y) * share, beyond: here <= 0 ? index : corner.beyond }];
  });
}

/**
 * Break a circle into jagged pieces, smaller around a point of impact, along with the cracks between them.
 * @param {number} radius Circle radius.
 * @returns {{shards: {x: number, y: number}[][], cracks: {x: number, y: number, away: number, width: number}[][]}} Piece outlines and cracks.
 */
function fracture(radius) {
  const impact = { x: radius * randomBetween(-0.3, 0.3), y: radius * randomBetween(-0.3, 0.1) };
  const seeds = [];
  while (seeds.length < SHARDS) {
    const angle = Math.random() * Math.PI * 2;
    const away = radius * 1.3 * Math.random() ** 0.8;
    const seed = { x: impact.x + Math.cos(angle) * away, y: impact.y + Math.sin(angle) * away };
    if (Math.hypot(seed.x, seed.y) < radius * 0.95) seeds.push(seed);
  }
  const [bendX, bendY, thickness] = [roughness(), roughness(), roughness()];
  const bend = ({ x, y }) => {
    const size = radius * Math.clamp((radius - Math.hypot(x, y)) / (radius * 0.15), 0, 1);
    const [u, v] = [(x / radius) * 5, (y / radius) * 5];
    const shift = (field) => (field(u, v) * 0.07 + field(u * 4.7 + 9, v * 4.7) * 0.03) * size;
    return { x: x + shift(bendX), y: y + shift(bendY) };
  };
  const measure = ({ x, y }, width) => ({ x, y, away: Math.hypot(x - impact.x, y - impact.y) / radius, width: width * (0.65 + 0.55 * thickness((x / radius) * 9, (y / radius) * 9)) });
  const rim = Array.from({ length: 72 }, (_, step) => ({ x: Math.cos((step / 36) * Math.PI) * radius, y: Math.sin((step / 36) * Math.PI) * radius, beyond: -1 }));

  const shards = [];
  const cracks = [];
  seeds.forEach((seed, index) => {
    const cell = seeds.reduce((left, other, at) => (at === index ? left : clip(left, seed, other, at)), rim);
    const outline = cell.flatMap((corner, at) => {
      const next = cell[(at + 1) % cell.length];
      const steps = corner.beyond < 0 ? 1 : Math.ceil(Math.hypot(next.x - corner.x, next.y - corner.y) / (radius * 0.035)) || 1;
      const side = Array.from({ length: steps + 1 }, (_, step) => bend({ x: corner.x + ((next.x - corner.x) * step) / steps, y: corner.y + ((next.y - corner.y) * step) / steps }));
      if (corner.beyond > index) cracks.push(side.map((point) => measure(point, 1)));
      return side.slice(0, -1);
    });
    if (outline.length > 2) shards.push(outline);
  });

  for (let spur = 0; spur < SPURS; spur++) {
    const from = randomEntry(cracks);
    let { x, y } = randomEntry(from);
    let angle = Math.random() * Math.PI * 2;
    const steps = Math.ceil(randomBetween(4, 10));
    const points = [];
    for (let step = 0; step <= steps && Math.hypot(x, y) < radius * 0.94; step++) {
      points.push(measure({ x, y }, 0.5 * (1 - step / steps)));
      angle += randomBetween(-0.6, 0.6);
      x += Math.cos(angle) * radius * 0.03;
      y += Math.sin(angle) * radius * 0.03;
    }
    if (points.length > 2) cracks.push(points);
  }
  return { shards, cracks };
}

/**
 * Draw every crack as a sliver that narrows toward how far it has run.
 * @param {PIXI.Graphics} graphics Where to draw.
 * @param {object[][]} cracks The cracks.
 * @param {object} look How they look now.
 * @param {number} look.front How far from the impact they have run, in radii.
 * @param {number} look.width Width in pixels where they gape most.
 * @param {number} [look.shift] Pixels to draw them down and to the right.
 */
function drawCracks(graphics, cracks, { front, width, shift = 0 }) {
  for (const points of cracks) {
    const [near, far] = [[], []];
    points.forEach((point, index) => {
      const half = (Math.clamp((front - point.away) / 0.2, 0, 1) * point.width * width * (1.25 - 0.5 * Math.min(point.away, 1))) / 2;
      if (half < 0.15) return;
      const [before, after] = [points[Math.max(index - 1, 0)], points[Math.min(index + 1, points.length - 1)]];
      const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
      const [nx, ny] = [(-(after.y - before.y) / length) * half, ((after.x - before.x) / length) * half];
      near.push(point.x + nx + shift, point.y + ny + shift);
      far.unshift(point.x - nx + shift, point.y - ny + shift);
    });
    if (near.length > 2) graphics.drawPolygon([...near, ...far]);
  }
}

/** @returns {PIXI.Texture} A soft dot whose neighbors add up into one blob. */
function softDot() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const context = canvas.getContext('2d');
  const glow = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (let step = 0; step <= 8; step++) glow.addColorStop(step / 8, `rgb(255 255 255 / ${(1 - (step / 8) ** 2) ** 2})`);
  context.fillStyle = glow;
  context.fillRect(0, 0, 64, 64);
  return PIXI.Texture.from(canvas);
}

/**
 * Knock chips loose from the cracks.
 * @param {PIXI.Container} chips Where the chips are drawn.
 * @param {object[][]} cracks The cracks.
 * @param {number} radius Portrait radius.
 * @returns {object[]} The new chips with their motion.
 */
function knockLoose(chips, cracks, radius) {
  return Array.from({ length: CHIPS }, () => {
    const from = randomEntry(cracks)[0];
    const chip = chips.addChild(new PIXI.Graphics());
    const size = radius * randomBetween(0.015, 0.045);
    chip.beginFill(Math.random() < 0.5 ? 0xcfc5b2 : 0x4a443e).drawPolygon([-size, 0, size * randomBetween(0, 0.6), -size, size, size * randomBetween(0.2, 1)]);
    chip.position.set(from.x, from.y);
    return { chip, vx: from.x * randomBetween(0.5, 2), vy: -radius * randomBetween(0.4, 1.8), spin: randomBetween(-12, 12) };
  });
}

/**
 * Make every piece of the portrait ready to fly.
 * @param {PIXI.Container} pieces Where the pieces are drawn.
 * @param {{x: number, y: number}[][]} outlines Piece outlines.
 * @param {object} fill How the portrait fills them.
 * @param {PIXI.Texture} fill.texture The portrait.
 * @param {PIXI.Matrix} fill.matrix Places the portrait on a piece.
 * @param {number} radius Portrait radius.
 * @returns {object[]} The pieces with their motion.
 */
function createShards(pieces, outlines, { texture, matrix }, radius) {
  return outlines.map((outline) => {
    const middle = { x: 0, y: 0 };
    for (const { x, y } of outline) {
      middle.x += x / outline.length;
      middle.y += y / outline.length;
    }
    const shard = pieces.addChild(new PIXI.Graphics());
    shard
      .beginTextureFill({ texture, matrix })
      .lineStyle({ width: 1.5, color: 0xffffff, alpha: 0.35, alignment: 0 })
      .drawPolygon(outline.flatMap(({ x, y }) => [x, y]))
      .endFill();
    shard.pivot.copyFrom(middle);
    shard.position.copyFrom(middle);
    const away = Math.hypot(middle.x, middle.y) || 1;
    const speed = radius * randomBetween(1.2, 4.2);
    return { shard, vx: (middle.x / away) * speed, vy: (middle.y / away) * speed - radius * randomBetween(0.5, 2.2), spin: randomBetween(-7, 7), tumble: randomBetween(3, 9), phase: 0 };
  });
}

/**
 * Make the drops of blood thrown out as the portrait breaks.
 * @param {PIXI.Container} blood Where the drops are drawn.
 * @param {PIXI.Texture} dot The soft dot.
 * @param {number} radius Portrait radius.
 * @returns {object[]} The drops with their motion.
 */
function createDrops(blood, dot, radius) {
  return Array.from({ length: DROPS }, () => {
    const sprite = blood.addChild(new PIXI.Sprite(dot));
    sprite.anchor.set(0.5);
    sprite.alpha = randomBetween(0.3, 0.6);
    const angle = Math.random() * Math.PI * 2;
    const share = Math.random();
    const speed = radius * (0.6 + 8.5 * share ** 1.6);
    return {
      sprite,
      x: Math.cos(angle) * radius * randomBetween(0, 0.6),
      y: Math.sin(angle) * radius * randomBetween(0, 0.6),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - radius * 1.2,
      size: radius * randomBetween(0.25, 0.95) * (1.05 - 0.75 * share),
      life: randomBetween(0.9, 2)
    };
  });
}

/**
 * Move the flying pieces on by one frame.
 * @param {object[]} flying The pieces with their motion.
 * @param {object} frame The frame.
 * @param {number} frame.age Seconds since the break.
 * @param {number} frame.elapsed Seconds since the last frame.
 * @param {number} frame.radius Portrait radius.
 */
function moveShards(flying, { age, elapsed, radius }) {
  for (const piece of flying) {
    const { shard } = piece;
    piece.vy += radius * 9 * elapsed;
    piece.phase += piece.tumble * elapsed;
    shard.x += piece.vx * elapsed;
    shard.y += piece.vy * elapsed;
    shard.rotation += piece.spin * elapsed;
    shard.scale.x = Math.cos(piece.phase);
    shard.alpha = Math.clamp((1.9 - age) / 0.5, 0, 1);
  }
}

/**
 * Move the drops of blood on by one frame.
 * @param {object[]} drops The drops with their motion.
 * @param {object} frame The frame.
 * @param {number} frame.age Seconds since the break.
 * @param {number} frame.elapsed Seconds since the last frame.
 * @param {number} frame.radius Portrait radius.
 */
function moveDrops(drops, { age, elapsed, radius }) {
  for (const drop of drops) {
    const { sprite } = drop;
    drop.vx *= 1 - 1.6 * elapsed;
    drop.vy = drop.vy * (1 - 1.1 * elapsed) + radius * 8 * elapsed;
    drop.x += drop.vx * elapsed;
    drop.y += drop.vy * elapsed;
    const left = 1 - age / drop.life;
    sprite.visible = left > 0;
    if (left <= 0) continue;
    const stretch = Math.min(Math.hypot(drop.vx, drop.vy) / (radius * 14), 0.9);
    const size = drop.size * Math.sqrt(left);
    sprite.position.set(drop.x, drop.y);
    sprite.rotation = Math.atan2(drop.vy, drop.vx);
    sprite.width = size * (1 + stretch);
    sprite.height = size * (1 - stretch * 0.45);
  }
}

/**
 * Crack a boss's portrait and burst it into shards and blood.
 * Everything is drawn once out of sight first, so nothing compiles or uploads halfway through.
 * @param {HTMLElement} overlay The notice; drawing ends when it is removed.
 * @param {object} boss What to show.
 * @param {string} boss.img Portrait path.
 * @param {boolean} boss.known Whether to show more than its silhouette.
 * @param {string} boss.color Blood color.
 * @param {Function} boss.onBreak Called as the portrait breaks.
 */
export async function shatter(overlay, { img, known, color, onBreak }) {
  const breakNow = () => {
    overlay.querySelector('.rc-fall').classList.add('is-broken');
    onBreak();
  };
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const radius = 8 * rem;
  const detail = Math.max(window.devicePixelRatio, 2);
  const rim = getComputedStyle(overlay).getPropertyValue('--roll-call-accent');
  const portrait = await drawPortrait(img, known, Math.round(radius * 2 * detail), rim);
  if (!overlay.isConnected) return;

  const app = new PIXI.Application({
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: true,
    autoStart: false,
    resolution: window.devicePixelRatio,
    width: window.innerWidth,
    height: window.innerHeight
  });
  overlay.querySelector('.rc-fall').prepend(app.view);
  const texture = PIXI.Texture.from(portrait);
  const stage = app.stage.addChild(new PIXI.Container());
  stage.position.set(app.screen.width / 2, app.screen.height * 0.45);
  const whole = new PIXI.Sprite(texture);
  whole.anchor.set(0.5);
  whole.width = whole.height = radius * 2;

  if (reducedMotion()) {
    breakNow();
    stage.addChild(whole);
    app.render();
    const watch = new MutationObserver(() => {
      if (overlay.isConnected) return;
      watch.disconnect();
      app.destroy(true, RELEASE);
    });
    watch.observe(document.body, { childList: true });
    return;
  }

  const { shards, cracks } = fracture(radius);
  const face = stage.addChild(new PIXI.Container());
  const glow = new PIXI.Graphics();
  glow.filters = [new PIXI.BlurFilter(radius * 0.06)];
  glow.blendMode = PIXI.BLEND_MODES.ADD;
  const lines = new PIXI.Graphics();
  const chips = stage.addChild(new PIXI.Container());
  face.addChild(whole, lines, glow);
  const loose = [];
  let jumps = 0;
  const pieces = stage.addChild(new PIXI.Container());
  const matrix = new PIXI.Matrix().scale(1 / detail, 1 / detail).translate(-radius, -radius);
  const flying = createShards(pieces, shards, { texture, matrix }, radius);

  const blood = stage.addChildAt(new PIXI.Container(), 0);
  blood.filters = [new PIXI.Filter(undefined, BLOOD_FRAGMENT, { uColor: new PIXI.Color(color).toRgbArray() })];
  blood.filterArea = app.screen;
  const dot = softDot();
  const drops = createDrops(blood, dot, radius);
  const flash = stage.addChild(new PIXI.Sprite(dot));
  flash.anchor.set(0.5);
  flash.blendMode = PIXI.BLEND_MODES.ADD;
  flash.alpha = 0;

  const { x } = stage;
  stage.x = -app.screen.width;
  app.render();
  stage.x = x;
  pieces.visible = blood.visible = false;

  let time = 0;
  app.ticker.add(() => {
    if (!overlay.isConnected) return app.destroy(true, RELEASE);
    const elapsed = Math.min(app.ticker.elapsedMS / 1000, 0.04);
    time += elapsed;
    for (const piece of loose) {
      piece.vy += radius * 11 * elapsed;
      piece.chip.x += piece.vx * elapsed;
      piece.chip.y += piece.vy * elapsed;
      piece.chip.rotation += piece.spin * elapsed;
      piece.chip.alpha = Math.max(piece.chip.alpha - elapsed * 1.3, 0);
    }
    if (time < BREAK) {
      face.alpha = Math.min(time / 0.2, 1);
      const jolt = Math.max(0, ...CRACKS.map((start) => (time >= start ? 1 - (time - start) / 0.18 : 0)));
      const strain = Math.max(0, (time - CRACKS.at(-1)) / (BREAK - CRACKS.at(-1)));
      const shake = radius * (0.05 * jolt + 0.025 * strain);
      face.position.set(randomBetween(-shake, shake), randomBetween(-shake, shake));
      face.scale.set(1 + 0.45 * (1 - ease(time / 0.35)) + 0.05 * strain);
      const jump = CRACKS.findLastIndex((start) => time >= start);
      if (jump >= jumps) {
        jumps = jump + 1;
        loose.push(...knockLoose(chips, cracks, radius));
      }
      const run = jump < 0 ? 0 : ease((time - CRACKS[jump]) / 0.14);
      const reached = REACH[jump - 1] ?? 0;
      const front = jump < 0 ? 0 : reached + (REACH[jump] - reached) * run;
      const width = radius * (0.03 + 0.012 * Math.max(jump, 0) + 0.035 * strain);
      lines.clear();
      lines.beginFill(0xfff4dc, 0.5);
      drawCracks(lines, cracks, { front, width, shift: radius * 0.009 });
      lines.beginFill(0x120c0a);
      drawCracks(lines, cracks, { front, width });
      lines.beginFill(color, 0.25 + 0.75 * strain);
      drawCracks(lines, cracks, { front: front - 0.1, width: width * (0.3 + 0.45 * strain) });
      lines.endFill();
      glow.clear().beginFill(color);
      drawCracks(glow, cracks, { front, width: width * 2.2 });
      glow.alpha = 0.25 * jolt + strain;
      return;
    }
    if (face.visible) breakNow();
    face.visible = false;
    pieces.visible = blood.visible = true;
    const age = time - BREAK;
    flash.alpha = Math.max(0, 1 - age / 0.22);
    flash.width = flash.height = radius * (3 + age * 14);
    moveShards(flying, { age, elapsed, radius });
    moveDrops(drops, { age, elapsed, radius });
  });
  app.start();
}
