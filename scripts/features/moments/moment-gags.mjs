import { randomBetween as rnd, randomEntry as pick } from '../../utils/effects.mjs';

/** @type {string} Font family of the cartoon lettering. */
export const FONT = 'Roll Call Cartoon';

const TAU = Math.PI * 2;
/**
 * Keep a number between 0 and 1.
 * @param {number} value The number.
 * @returns {number} The number, limited.
 */
const clamp = (value) => Math.clamp(value, 0, 1);
/**
 * How far a time is between two others, from 0 to 1.
 * @param {number} t The time.
 * @param {number} from Start.
 * @param {number} to End.
 * @returns {number} Progress.
 */
const span = (t, from, to) => clamp((t - from) / (to - from));
/**
 * Ease progress in and out.
 * @param {number} p Progress, 0 to 1.
 * @returns {number} Eased progress.
 */
const smooth = (p) => p * p * (3 - 2 * p);
/**
 * Ease progress out.
 * @param {number} p Progress, 0 to 1.
 * @returns {number} Eased progress.
 */
const easeOut = (p) => 1 - (1 - p) ** 3;
/**
 * Overshoot and spring back to 1.
 * @param {number} p Progress, 0 to 1.
 * @returns {number} Eased progress.
 */
const elastic = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 2 ** (-9 * p) * Math.sin((p * 9 - 0.75) * (TAU / 3)) + 1);
/**
 * Drop, bounce and settle at 1.
 * @param {number} p Progress, 0 to 1.
 * @returns {number} Eased progress.
 */
const bounce = (p) => {
  if (p < 0.5) return (p / 0.5) ** 2;
  if (p < 0.8) return 1 - 0.18 * (1 - ((p - 0.65) / 0.15) ** 2);
  return 1 - 0.05 * (1 - ((clamp(p) - 0.9) / 0.1) ** 2);
};

const GOLD = { top: '#fff3a6', mid: '#ffc928', low: '#f08a12', side: '#a8480b', line: '#3a1405' };
const SAD = { top: '#ff9c8f', mid: '#e2413c', low: '#a3182c', side: '#5c0c22', line: '#26060f' };
const CONFETTI = ['#ff4f79', '#ffd23f', '#3bceac', '#4d9de0', '#b388ff', '#ff9f1c', '#f7f7ff'];

/** @type {number} Pixel size the lettering is painted at once, then scaled from. */
const LETTER = 420;

/** @type {number} Pixel size each emoji is painted at once, then scaled from. */
const EMOJI = 128;

/** @type {Map<string, HTMLCanvasElement>} Pictures painted once and reused on every frame. */
const sprites = new Map();

/**
 * A picture painted the first time it is needed.
 * @param {string} key Which picture.
 * @param {number} width Width in pixels.
 * @param {number} height Height in pixels.
 * @param {Function} paint Paints it, given its context.
 * @returns {HTMLCanvasElement} The picture.
 */
function sprite(key, width, height, paint) {
  if (!sprites.has(key)) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    paint(canvas.getContext('2d'));
    sprites.set(key, canvas);
  }
  return sprites.get(key);
}

/**
 * Paint a chunky number's picture.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {string} text The number.
 * @param {object} pal Colors.
 */
function letter(g, text, pal) {
  const size = LETTER;
  g.translate(g.canvas.width * 0.5, g.canvas.height * 0.8);
  g.font = `400 ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  const depth = size * 0.055;
  g.strokeStyle = pal.line;
  g.lineWidth = size * 0.13;
  for (let i = 0; i <= 4; i++) g.strokeText(text, (depth * i) / 4, (depth * i) / 4);
  g.fillStyle = pal.side;
  for (let i = 4; i > 0; i--) g.fillText(text, (depth * i) / 4, (depth * i) / 4);
  const fill = g.createLinearGradient(0, -size * 0.72, 0, 0);
  fill.addColorStop(0, pal.top);
  fill.addColorStop(0.45, pal.mid);
  fill.addColorStop(1, pal.low);
  g.fillStyle = fill;
  g.fillText(text, 0, 0);
}

/**
 * Draw a chunky number standing on a point.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {string} text The number.
 * @param {object} look Where and how.
 * @param {number} look.x Horizontal middle.
 * @param {number} look.y Baseline.
 * @param {number} look.size Font size.
 * @param {number} [look.rot] Rotation.
 * @param {number} [look.sx] Horizontal stretch.
 * @param {number} [look.sy] Vertical stretch.
 * @param {object} [look.pal] Colors.
 * @param {number} [look.alpha] Opacity.
 * @param {object|null} [look.eyes] Eye and mouth pose.
 */
function num(g, text, { x, y, size, rot = 0, sx = 1, sy = 1, pal = GOLD, alpha = 1, eyes = null }) {
  if (size <= 0.5 || alpha <= 0) return;
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.rotate(rot);
  g.scale(sx, sy);
  const art = sprite(`${text}${pal.mid}`, LETTER * 1.6, LETTER * 1.2, (paint) => letter(paint, text, pal));
  const scale = size / LETTER;
  g.drawImage(art, -art.width * 0.5 * scale, -art.height * 0.8 * scale, art.width * scale, art.height * scale);
  g.lineJoin = 'round';
  if (eyes) {
    const { look = [0, 0], wide = 1, shut = false, mouth = null } = eyes;
    const r = size * 0.062 * wide;
    const ey = -size * 0.5;
    for (const side of [-1, 1]) {
      const ex = size * 0.035 + side * size * 0.066;
      g.lineWidth = size * 0.016;
      g.strokeStyle = pal.line;
      if (shut) {
        g.beginPath();
        g.moveTo(ex - r * 0.7, ey - r * 0.7);
        g.lineTo(ex + r * 0.7, ey + r * 0.7);
        g.moveTo(ex + r * 0.7, ey - r * 0.7);
        g.lineTo(ex - r * 0.7, ey + r * 0.7);
        g.stroke();
        continue;
      }
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(ex, ey, r, 0, TAU);
      g.fill();
      g.stroke();
      g.fillStyle = '#1a0a12';
      g.beginPath();
      g.arc(ex + look[0] * r * 0.45, ey + look[1] * r * 0.45, r * 0.48, 0, TAU);
      g.fill();
    }
    if (mouth !== null) {
      g.fillStyle = '#1a0a12';
      g.beginPath();
      g.ellipse(size * 0.035, ey + size * 0.17, size * 0.045, size * 0.05 * mouth, 0, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

/**
 * Where a thrown piece is after a while.
 * @param {object} p The piece, with its start and speed.
 * @param {number} t Seconds since it was thrown.
 * @param {number} k Drag.
 * @param {number} G Gravity.
 * @returns {number[]} Its x and y.
 */
function thrown(p, t, k, G) {
  const e = (1 - Math.exp(-k * t)) / k;
  return [p.x + p.vx * e, p.y + (p.vy - G / k) * e + (G / k) * t];
}

/**
 * Pieces of confetti thrown out of one point.
 * @param {number} n How many.
 * @param {number} x Start x.
 * @param {number} y Start y.
 * @param {number} aim Direction in radians.
 * @param {number} spread How far either side of it they stray.
 * @param {number[]} speed Lowest and highest speed.
 * @returns {object[]} The pieces.
 */
const burst = (n, x, y, aim, spread, speed) =>
  Array.from({ length: n }, () => {
    const a = aim + rnd(-spread, spread);
    const v = rnd(...speed);
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rnd(0, TAU), spin: rnd(-9, 9), size: rnd(0.6, 1.2), color: pick(CONFETTI), kind: Math.floor(rnd(0, 3)) };
  });

/**
 * Draw one piece of confetti.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {object} p The piece.
 * @param {number} t Seconds since it was thrown.
 * @param {number} u One hundredth of the screen height.
 * @param {number} fade Opacity.
 */
function confetti(g, p, t, u, fade) {
  const [x, y] = thrown(p, t, 1.9, u * 130);
  g.save();
  g.globalAlpha *= fade;
  g.translate(x, y);
  g.rotate(p.r + p.spin * t);
  g.scale(1, Math.cos(p.r * 3 + p.spin * 1.4 * t));
  g.fillStyle = p.color;
  const s = u * 2.9 * p.size;
  if (p.kind === 0) g.fillRect(-s / 2, -s / 3, s, s * 0.66);
  else if (p.kind === 1) {
    g.beginPath();
    g.arc(0, 0, s * 0.42, 0, TAU);
    g.fill();
  } else g.fillRect(-s * 0.8, -s * 0.16, s * 1.6, s * 0.32);
  g.restore();
}

/**
 * Draw an emoji.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {string} char The emoji.
 * @param {number} x Horizontal position.
 * @param {number} y Vertical position.
 * @param {number} size Font size.
 * @param {number} rot Rotation.
 * @param {number} [alpha] Opacity.
 */
function emoji(g, char, x, y, size, rot, alpha = 1) {
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.rotate(rot);
  const art = sprite(char, EMOJI * 1.4, EMOJI * 1.4, (paint) => {
    paint.font = `${EMOJI}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    paint.textAlign = 'center';
    paint.textBaseline = 'middle';
    paint.fillText(char, EMOJI * 0.7, EMOJI * 0.75);
  });
  g.drawImage(art, -size * 0.7, -size * 0.7, size * 1.4, size * 1.4);
  g.restore();
}

/**
 * Draw a cloud of dust spreading along the ground.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {number} x Horizontal position.
 * @param {number} y Vertical position.
 * @param {number} r How far it spreads.
 * @param {number} t Progress from 0 to 1.
 * @param {string} [color] Dust color.
 */
function puff(g, x, y, r, t, color = '#d9cbb4') {
  if (t <= 0 || t >= 1) return;
  g.save();
  g.globalAlpha *= (1 - t) * 0.9;
  g.fillStyle = color;
  for (let i = 0; i < 9; i++) {
    const a = Math.PI + (i / 8) * Math.PI;
    const d = r * easeOut(t) * (0.8 + 0.4 * ((i * 7) % 3));
    g.beginPath();
    g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.35, r * 0.28 * (1 - t * 0.4), 0, TAU);
    g.fill();
  }
  g.restore();
}

/**
 * Draw a shadow on the ground.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {number} x Horizontal position.
 * @param {number} y Vertical position.
 * @param {number} rx Half its width.
 * @param {number} alpha Opacity.
 */
function shadow(g, x, y, rx, alpha) {
  g.save();
  g.globalAlpha *= alpha;
  g.fillStyle = '#000';
  g.beginPath();
  g.ellipse(x, y, rx, rx * 0.16, 0, 0, TAU);
  g.fill();
  g.restore();
}

/**
 * Draw stars circling a dazed number.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {number} x Horizontal position.
 * @param {number} y Vertical position.
 * @param {number} r Circle size.
 * @param {number} t Time in seconds.
 * @param {number} u One hundredth of the screen height.
 */
function stars(g, x, y, r, t, u) {
  for (let i = 0; i < 4; i++) {
    const a = t * 5 + (i / 4) * TAU;
    emoji(g, '⭐', x + Math.cos(a) * r, y + Math.sin(a) * r * 0.3, u * 5, 0, 1);
  }
}

const cannons = {
  id: 'cannons',
  anchor: 1,
  kind: 'high',
  length: 2.8,
  cues: [0, 0.13, 0.26, 0.39, 0.52].map((at) => ({ at, sound: 'pop', gain: 0.8 })),
  main: { at: [0.25], sound: 'cheer-hooray' },
  init: (w, h) => ({
    shots: [0.04, 0.96, 0.27, 0.73, 0.5].map((at, i) => ({
      at: i * 0.13,
      x: w * at,
      aim: -Math.PI / 2 + (0.5 - at) * 1.15,
      bits: burst(75, w * at, h * 1.0, -Math.PI / 2 + (0.5 - at) * 1.15, 0.36, [h * 1.2, h * 3.1])
    }))
  }),
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    const pop = elastic(span(t, 0.12, 0.95));
    num(g, '20', { x: w / 2, y: h * 0.66, size: u * 46 * pop, rot: Math.sin(t * 7) * 0.05 });
    for (const shot of s.shots) {
      const age = t - shot.at;
      if (age < 0) continue;
      const kick = Math.max(0, 1 - age * 5);
      g.save();
      g.translate(shot.x, h + u * 2 + kick * u * 3 + span(t, 1.1, 1.5) * u * 18);
      g.rotate(shot.aim + Math.PI / 2);
      g.fillStyle = '#26060f';
      g.fillRect(-u * 4.4, -u * 14, u * 8.8, u * 18);
      g.fillStyle = '#ff4f79';
      g.fillRect(-u * 3.6, -u * 13.2, u * 7.2, u * 17);
      g.fillStyle = '#ffd23f';
      g.fillRect(-u * 3.6, -u * 9, u * 7.2, u * 2.2);
      g.fillRect(-u * 3.6, -u * 3.5, u * 7.2, u * 2.2);
      g.restore();
      for (const bit of shot.bits) confetti(g, bit, age, u, 1 - span(t, 2.1, 2.8));
    }
  }
};

const fireworks = {
  id: 'fireworks',
  kind: 'high',
  length: 2.8,
  cues: [0.4, 0.62, 0.85, 1.1, 1.3, 1.5].map((at) => ({ at, sound: 'boom', gain: 0.5 })),
  main: { at: [0.4], sound: 'trumpets' },
  init: (w, h) => ({
    shells: [
      [0.5, 0.36],
      [0.24, 0.3],
      [0.77, 0.26],
      [0.36, 0.58],
      [0.66, 0.6],
      [0.5, 0.2]
    ].map(([x, y], i) => ({
      at: [0.4, 0.62, 0.85, 1.1, 1.3, 1.5][i],
      x: w * x,
      y: h * y,
      from: w * (x + rnd(-0.07, 0.07)),
      color: CONFETTI[i],
      sparks: Array.from({ length: 64 }, (_, k) => {
        const a = (k / 64) * TAU + rnd(-0.06, 0.06);
        const v = h * (k % 2 ? rnd(0.95, 1.15) : rnd(0.45, 0.65));
        return { x: w * x, y: h * y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, light: k % 2 };
      })
    }))
  }),
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    g.lineCap = 'round';
    for (const shell of s.shells) {
      const rise = t - (shell.at - 0.4);
      const age = t - shell.at;
      if (rise > 0 && age < 0) {
        const p = easeOut(rise / 0.4);
        const x = shell.from + (shell.x - shell.from) * p;
        const y = h + (shell.y - h) * p;
        const trail = g.createLinearGradient(x, y, x, y + u * 16);
        trail.addColorStop(0, '#fff6c9');
        trail.addColorStop(1, 'rgba(255,160,40,0)');
        g.strokeStyle = trail;
        g.lineWidth = u * 1.1;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y + u * 16);
        g.stroke();
      }
      if (age < 0 || age > 1.3) continue;
      if (age < 0.18) {
        const glow = g.createRadialGradient(shell.x, shell.y, 0, shell.x, shell.y, u * 34);
        glow.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - age / 0.18)})`);
        glow.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = glow;
        g.fillRect(shell.x - u * 34, shell.y - u * 34, u * 68, u * 68);
      }
      const fade = 1 - span(age, 0.5, 1.3);
      for (const spark of shell.sparks) {
        const [x, y] = thrown(spark, age, 3.2, u * 45);
        const [px, py] = thrown(spark, Math.max(0, age - 0.09), 3.2, u * 45);
        g.globalAlpha = fade;
        g.strokeStyle = spark.light ? shell.color : '#fff8dc';
        g.lineWidth = u * (spark.light ? 0.85 : 0.55);
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(x, y);
        g.stroke();
      }
      g.globalAlpha = 1;
    }
    const pop = elastic(span(t, 0.38, 1.2));
    num(g, '20', { x: w / 2, y: h * 0.66, size: u * 46 * pop });
  }
};

const party = {
  id: 'party',
  kind: 'high',
  length: 2.7,
  cues: [
    { at: 0.1, sound: 'pop', gain: 1 },
    { at: 0.5, sound: 'pop', gain: 0.7 },
    { at: 0.9, sound: 'pop', gain: 0.7 }
  ],
  main: { at: [0.12], sound: 'tada' },
  init: (w, h) => ({
    bits: [0.1, 0.5, 0.9].flatMap((at) =>
      burst(17, w / 2, h * 0.5, -Math.PI / 2, Math.PI, [h * 0.7, h * 2.4]).map((bit) => ({ ...bit, at, char: pick(['🎉', '🔥', '💎', '⭐', '🥳', '🏆', '👑', '🍻']) }))
    )
  }),
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    for (const bit of s.bits) {
      const age = t - bit.at;
      if (age < 0) continue;
      const [x, y] = thrown(bit, age, 2, u * 95);
      emoji(g, bit.char, x, y, u * 9.5 * bit.size * easeOut(clamp(age * 5)), Math.sin(bit.r + age * bit.spin * 0.4) * 0.5, 1 - span(t, 2, 2.7));
    }
    const hop = Math.abs(Math.sin(t * 7.5));
    const pop = elastic(span(t, 0, 0.8));
    shadow(g, w / 2, h * 0.68, u * 20 * pop, 0.35 * (1 - hop * 0.4));
    num(g, '20', { x: w / 2, y: h * 0.67 - hop * u * 7, size: u * 44 * pop, rot: Math.sin(t * 7.5) * 0.13, sx: 1 + (0.5 - hop) * 0.12, sy: 1 - (0.5 - hop) * 0.14 });
  }
};

/**
 * Draw the flying saucer.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {number} x Horizontal position.
 * @param {number} y Vertical position.
 * @param {number} u One hundredth of the screen height.
 * @param {number} t Time in seconds.
 * @param {number} tilt Rotation.
 */
function saucer(g, x, y, u, t, tilt) {
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  g.lineWidth = u * 0.7;
  g.strokeStyle = '#14202e';
  const dome = g.createLinearGradient(0, -u * 13, 0, 0);
  dome.addColorStop(0, '#d8fbff');
  dome.addColorStop(1, '#58c7de');
  g.fillStyle = dome;
  g.beginPath();
  g.ellipse(0, -u * 3, u * 9.5, u * 10, 0, Math.PI, TAU);
  g.fill();
  g.stroke();
  g.fillStyle = '#7bd651';
  g.beginPath();
  g.ellipse(0, -u * 5.4, u * 3.6, u * 4.4, 0, 0, TAU);
  g.fill();
  g.fillStyle = '#14202e';
  for (const side of [-1, 1]) {
    g.beginPath();
    g.ellipse(side * u * 1.5, -u * 5.8, u * 0.9, u * 1.6, side * 0.35, 0, TAU);
    g.fill();
  }
  const hull = g.createLinearGradient(0, -u * 5, 0, u * 6);
  hull.addColorStop(0, '#eef3f8');
  hull.addColorStop(0.5, '#9fb2c6');
  hull.addColorStop(1, '#4f6379');
  g.fillStyle = hull;
  g.beginPath();
  g.ellipse(0, 0, u * 24, u * 5.6, 0, 0, TAU);
  g.fill();
  g.stroke();
  for (let i = -3; i <= 3; i++) {
    g.fillStyle = Math.floor(t * 9 + i) % 2 ? '#ffd23f' : '#ff4f79';
    g.beginPath();
    g.arc(i * u * 6, u * (1.9 - Math.abs(i) * 0.45), u * 1.15, 0, TAU);
    g.fill();
  }
  g.restore();
}

const ufo = {
  id: 'ufo',
  kind: 'high',
  length: 3.1,
  cues: [{ at: 1.95, sound: 'ufo-leave', gain: 0.8 }],
  main: { at: [0.05], sound: 'ufo-hum' },
  init: () => ({}),
  /** @inheritdoc */
  draw(g, w, h, t) {
    const u = h / 100;
    const come = easeOut(span(t, 0, 0.65));
    const leave = span(t, 1.95, 2.4) ** 2.5;
    const x = -u * 30 + (w / 2 + u * 30) * come + (w * 0.5 + u * 45) * leave;
    const y = h * 0.2 + Math.sin(t * 6) * u * 1.2 - leave * u * 22;
    const beam = span(t, 0.65, 0.8) * (1 - span(t, 1.8, 1.92));
    const ground = h * 0.72;
    if (beam > 0) {
      const light = g.createLinearGradient(0, y, 0, ground);
      light.addColorStop(0, 'rgba(190,255,160,.85)');
      light.addColorStop(1, 'rgba(190,255,160,.22)');
      g.save();
      g.globalAlpha = beam * (0.85 + 0.15 * Math.sin(t * 40));
      g.fillStyle = light;
      g.beginPath();
      g.moveTo(x - u * 8, y + u * 3);
      g.lineTo(x + u * 8, y + u * 3);
      g.lineTo(w / 2 + u * 30, ground);
      g.ellipse(w / 2, ground, u * 30, u * 4.5, 0, 0, Math.PI);
      g.closePath();
      g.fill();
      g.restore();
    }
    const drop = smooth(span(t, 0.75, 1.75));
    const land = t > 1.75 ? Math.exp(-(t - 1.75) * 6) * Math.cos((t - 1.75) * 26) : 0;
    if (t > 0.75) {
      if (drop === 1) shadow(g, w / 2, ground, u * 22, 0.35);
      num(g, '20', { x: w / 2, y: y + u * 8 + (ground - y - u * 8) * drop, size: u * 44 * (0.12 + 0.88 * drop), rot: Math.sin(t * 5) * 0.14 * (1 - drop), sx: 1 + land * 0.14, sy: 1 - land * 0.18 });
    }
    saucer(g, x, y, u, t, (1 - come) * 0.35 + leave * 0.5);
  }
};

const wall = {
  id: 'wall',
  kind: 'high',
  length: 2.9,
  cues: [
    { at: 0.55, sound: 'wall-break', gain: 1 },
    { at: 0.12, sound: 'stomp-hard', gain: 0.5 }
  ],
  main: { at: [0.85], sound: 'ohyeah-long' },
  /** @inheritdoc */
  init(w, h) {
    const u = h / 100;
    const [bw, bh] = [u * 12, u * 6];
    const bricks = [];
    for (let row = 0; row < 11; row++) {
      for (let col = -4; col <= 4; col++) {
        const x = w / 2 + col * bw + (row % 2 ? bw / 2 : 0);
        const y = h * 0.8 - row * bh;
        const dx = x - w / 2;
        const dy = y - h * 0.5;
        const far = Math.hypot(dx, dy) / u;
        const a = Math.atan2(dy, dx);
        const v = u * rnd(130, 260) * Math.max(0.25, 1.2 - far / 70);
        bricks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - u * 50, spin: rnd(-9, 9), grow: rnd(0.2, 1.1), late: Math.max(0, (far - 22) / 190), tint: rnd(-8, 8) });
      }
    }
    return { bricks, bw, bh };
  },
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    const drop = (1 - bounce(span(t, 0, 0.3))) * -h;
    const shake = t > 0.55 ? Math.exp(-(t - 0.55) * 7) * u * 3 : 0;
    g.save();
    g.translate(Math.sin(t * 90) * shake, Math.cos(t * 70) * shake);
    const brick = (b) => {
      const age = t - 0.55 - b.late;
      g.save();
      if (age > 0) {
        const [x, y] = thrown(b, age, 0.9, u * 260);
        g.globalAlpha = 1 - span(age, 1, 1.5);
        g.translate(x, y);
        g.rotate(b.spin * age);
        g.scale(1 + b.grow * age, 1 + b.grow * age);
      } else g.translate(b.x, b.y + drop);
      g.fillStyle = '#d8c7b0';
      g.fillRect(-s.bw / 2 - u * 0.3, -s.bh / 2 - u * 0.3, s.bw + u * 0.6, s.bh + u * 0.6);
      g.fillStyle = `hsl(${10 + b.tint * 0.5} 52% ${42 + b.tint}%)`;
      g.fillRect(-s.bw / 2 + u * 0.35, -s.bh / 2 + u * 0.35, s.bw - u * 0.7, s.bh - u * 0.7);
      g.fillStyle = 'rgba(255,255,255,.16)';
      g.fillRect(-s.bw / 2 + u * 0.35, -s.bh / 2 + u * 0.35, s.bw - u * 0.7, u * 0.8);
      g.fillStyle = 'rgba(40,0,0,.25)';
      g.fillRect(-s.bw / 2 + u * 0.35, s.bh / 2 - u * 1.2, s.bw - u * 0.7, u * 0.85);
      g.restore();
    };
    const behind = s.bricks.filter((b) => b.grow < 0.6);
    const front = s.bricks.filter((b) => b.grow >= 0.6);
    behind.forEach(brick);
    const out = elastic(span(t, 0.53, 1.35));
    if (t > 0.53) num(g, '20', { x: w / 2, y: h * 0.72, size: u * (18 + 36 * out), rot: -0.08 * out, alpha: span(t, 0.53, 0.58) });
    front.forEach(brick);
    const yell = elastic(span(t, 0.85, 1.5));
    if (yell > 0) {
      g.save();
      g.translate(w / 2 + u * 33, h * 0.24);
      g.rotate(0.14);
      g.scale(yell, yell);
      g.beginPath();
      for (let i = 0; i < 28; i++) {
        const r = i % 2 ? 1 : 0.76;
        const a = (i / 28) * TAU;
        g.lineTo(Math.cos(a) * u * 25 * r, Math.sin(a) * u * 13.5 * r);
      }
      g.closePath();
      g.fillStyle = '#fff';
      g.strokeStyle = '#26060f';
      g.lineWidth = u * 1.1;
      g.lineJoin = 'round';
      g.fill();
      g.stroke();
      g.fillStyle = '#e2213c';
      g.font = `400 ${u * 9.5}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(_loc('ROLLCALL.Moments.OhYeah'), 0, u * 0.4, u * 36);
      g.restore();
    }
    g.restore();
  }
};

const heaven = {
  id: 'heaven',
  anchor: 0,
  kind: 'high',
  length: 3.2,
  cues: [],
  main: { at: [0.05], sound: 'angel-reveal' },
  init: (w, h) => ({ motes: Array.from({ length: 40 }, () => ({ x: w / 2 + rnd(-0.5, 0.5) * h, y: rnd(0.1, 0.9) * h, s: rnd(0.3, 1), p: rnd(0, TAU) })) }),
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    const on = span(t, 0, 0.4);
    g.save();
    g.globalAlpha = on;
    g.translate(w / 2, -h * 0.12);
    for (let i = -5; i <= 5; i++) {
      const a = i * 0.13 + Math.sin(t * 0.9 + i) * 0.03;
      const ray = g.createLinearGradient(0, 0, 0, h * 1.1);
      ray.addColorStop(0, `rgba(255,244,190,${i % 2 ? 0.55 : 0.8})`);
      ray.addColorStop(1, 'rgba(255,244,190,0)');
      g.save();
      g.rotate(a);
      g.fillStyle = ray;
      g.beginPath();
      g.moveTo(-u * 2, 0);
      g.lineTo(u * 2, 0);
      g.lineTo(u * 9, h * 1.1);
      g.lineTo(-u * 9, h * 1.1);
      g.fill();
      g.restore();
    }
    g.restore();
    const y = h * 0.7 + (1 - easeOut(span(t, 0.15, 1.6))) * -h * 0.85 + Math.sin(t * 3) * u * 1.2;
    const flap = Math.sin(t * 9) * 0.28;
    for (const side of [-1, 1]) {
      g.save();
      g.translate(w / 2 + side * u * 19, y - u * 18);
      g.scale(side, 1);
      g.rotate(-0.25 + flap);
      g.lineWidth = u * 0.7;
      g.strokeStyle = '#8e7a4a';
      for (let f = 4; f >= 0; f--) {
        g.fillStyle = f % 2 ? '#fffdf3' : '#f3ead0';
        g.save();
        g.rotate(-0.55 + f * 0.27);
        g.beginPath();
        g.ellipse(u * (13 - f), 0, u * (14 - f * 1.3), u * 3.6, 0, 0, TAU);
        g.fill();
        g.stroke();
        g.restore();
      }
      g.restore();
    }
    num(g, '20', { x: w / 2, y, size: u * 44 });
    g.save();
    g.translate(w / 2, y - u * 38 + Math.sin(t * 4) * u * 0.6);
    g.rotate(-0.08);
    g.strokeStyle = '#8a5a08';
    g.lineWidth = u * 3.2;
    g.beginPath();
    g.ellipse(0, 0, u * 13, u * 3.4, 0, 0, TAU);
    g.stroke();
    g.strokeStyle = '#fff0a0';
    g.lineWidth = u * 1.8;
    g.stroke();
    g.restore();
    for (const side of [-1, 1]) {
      const part = u * (8 + 34 * easeOut(span(t, 0, 1)));
      g.fillStyle = `rgba(255,255,255,${0.95 * on})`;
      for (const [cx, cy, r] of [
        [0, 0, 13],
        [14, 3, 11],
        [-13, 4, 10],
        [26, 1, 9],
        [38, -1, 12]
      ]) {
        g.beginPath();
        g.arc(w / 2 + side * (part + cx * u), cy * u - u * 2, r * u, 0, TAU);
        g.fill();
      }
    }
    for (const m of s.motes) {
      g.globalAlpha = on * (0.4 + 0.6 * Math.abs(Math.sin(t * 3 + m.p)));
      g.fillStyle = '#fff6c2';
      g.beginPath();
      g.arc(m.x + Math.sin(t + m.p) * u * 2, m.y + t * u * 5, u * 0.55 * m.s, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  }
};

const poop = {
  id: 'poop',
  kind: 'low',
  length: 2.6,
  cues: [],
  main: { at: [0.1, 0.45, 0.75, 1.15], vary: true, sound: 'fart-small' },
  init: (w, h) => ({
    bits: [
      [0.5, 0.5, 0.1],
      [0.2, 0.4, 0.45],
      [0.8, 0.38, 0.75],
      [0.5, 0.75, 1.15]
    ].flatMap(([x, y, at]) => burst(15, w * x, h * y, -Math.PI / 2, Math.PI * 0.8, [h * 0.4, h * 1.7]).map((bit) => ({ ...bit, at })))
  }),
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    const pop = elastic(span(t, 0.05, 0.8));
    const jolt = [0.1, 0.45, 0.75, 1.15].reduce((sum, at) => sum + (t > at ? Math.exp(-(t - at) * 8) : 0), 0);
    shadow(g, w / 2, h * 0.72, u * 13 * pop, 0.35);
    num(g, '1', {
      x: w / 2 + Math.sin(t * 60) * jolt * u,
      y: h * 0.72,
      size: u * 52 * pop,
      pal: SAD,
      sy: 1 - jolt * 0.06,
      eyes: { look: [Math.sin(t * 7), 0.3], wide: 1 + jolt * 0.35, mouth: 0.5 + jolt * 0.6 }
    });
    for (const bit of s.bits) {
      const age = t - bit.at;
      if (age < 0) continue;
      const [x, y] = thrown(bit, age, 1.5, u * 190);
      emoji(g, '💩', x, y, u * 10 * bit.size * easeOut(clamp(age * 6)), bit.r * 0.2 + bit.spin * age * 0.5, 1 - span(t, 2.1, 2.6));
    }
  }
};

const faceplant = {
  id: 'faceplant',
  kind: 'low',
  length: 3.4,
  cues: [
    { at: 0.2, sound: 'boing', gain: 0.8 },
    { at: 1.38, sound: 'splat-cartoon', gain: 0.9 }
  ],
  main: { at: [0.8], sound: 'trombone-wah' },
  init: () => ({}),
  /** @inheritdoc */
  draw(g, w, h, t) {
    const u = h / 100;
    const ground = h * 0.74;
    const rise = elastic(span(t, 0, 0.7));
    const wobble = Math.sin(t * 9) * 0.04 * (1 + t * 3.2) * (1 - span(t, 1, 1.1));
    const fall = span(t, 1, 1.4) ** 2.6;
    const settle = t > 1.4 ? Math.abs(Math.sin((t - 1.4) * 13)) * Math.exp(-(t - 1.4) * 6) * 0.16 : 0;
    const down = fall === 1;
    const x = w / 2 - u * 10;
    shadow(g, x + fall * u * 18, ground + u, u * (13 + fall * 12), 0.35 * rise);
    num(g, '1', {
      x: x + fall * u * 2,
      y: ground - fall * u * 11,
      size: u * 54 * rise,
      rot: wobble + (fall * Math.PI) / 2 - settle,
      pal: SAD,
      eyes: { look: down ? [0, 0] : [Math.sin(t * 9), -0.2], wide: 1 + span(t, 0.8, 1) * 0.4, shut: down, mouth: down ? 0.25 : 0.4 + fall * 1.1 }
    });
    puff(g, x + u * 24, ground, u * 22, span(t, 1.38, 2));
    if (down && t > 1.7) stars(g, x + u * 29, ground - u * 25, u * 11, t, u * (1 - span(t, 3.1, 3.4)));
  }
};

const anvil = {
  id: 'anvil',
  kind: 'low',
  length: 2.7,
  cues: [],
  main: { at: [1.15], sound: 'anvil-kabong' },
  init: () => ({}),
  /** @inheritdoc */
  draw(g, w, h, t) {
    const u = h / 100;
    const ground = h * 0.76;
    const rise = elastic(span(t, 0, 0.6));
    const fall = span(t, 0.8, 1.15) ** 2;
    const hit = t >= 1.15;
    const ring = hit ? Math.exp(-(t - 1.15) * 6) : 0;
    const shake = ring * u * 2.4;
    g.save();
    g.translate(Math.sin(t * 95) * shake, Math.cos(t * 80) * shake);
    shadow(g, w / 2, ground + u, u * (12 + 18 * span(t, 0.3, 1.15)), 0.2 + 0.35 * span(t, 0.3, 1.15));
    const squash = hit ? 0.11 : 1;
    const up = span(t, 0.3, 0.5);
    num(g, '1', { x: w / 2, y: ground, size: u * 50 * rise, pal: SAD, sy: squash, sx: hit ? 2.3 : 1, eyes: hit ? null : { look: [0, -up], wide: 1 + up * 0.5, mouth: up * 0.9 } });
    if (t > 0.8) {
      const top = -u * 40 + (ground - u * 5 + u * 40) * fall - ring * Math.abs(Math.sin((t - 1.15) * 24)) * u * 5;
      g.save();
      g.translate(w / 2, top);
      g.rotate(ring * Math.sin((t - 1.15) * 22) * 0.07);
      g.beginPath();
      g.moveTo(-u * 15, 0);
      g.lineTo(u * 15, 0);
      g.lineTo(u * 15, -u * 4.5);
      g.quadraticCurveTo(u * 6.5, -u * 6, u * 6.5, -u * 14);
      g.lineTo(u * 17, -u * 16.5);
      g.lineTo(u * 17, -u * 26);
      g.lineTo(-u * 15, -u * 26);
      g.quadraticCurveTo(-u * 22, -u * 25.5, -u * 30, -u * 22.5);
      g.quadraticCurveTo(-u * 20, -u * 15, -u * 6.5, -u * 14);
      g.quadraticCurveTo(-u * 6.5, -u * 6, -u * 15, -u * 4.5);
      g.closePath();
      const steel = g.createLinearGradient(0, -u * 26, 0, 0);
      steel.addColorStop(0, '#8d98a8');
      steel.addColorStop(0.25, '#4a5464');
      steel.addColorStop(1, '#222834');
      g.fillStyle = steel;
      g.strokeStyle = '#0d1017';
      g.lineWidth = u * 1.1;
      g.lineJoin = 'round';
      g.fill();
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,.4)';
      g.fillRect(-u * 15, -u * 25, u * 31, u * 1.3);
      g.fillStyle = '#c9d2de';
      g.font = `400 ${u * 6}px ${FONT}`;
      g.textAlign = 'center';
      g.fillText('1000', 0, -u * 17.5);
      g.restore();
    }
    puff(g, w / 2, ground, u * 30, span(t, 1.15, 1.8));
    g.restore();
    if (t > 1.5) stars(g, w / 2, ground - u * 36, u * 15, t, u * (1 - span(t, 2.4, 2.7)));
  }
};

const cliff = {
  id: 'cliff',
  anchor: 1,
  kind: 'low',
  length: 2.9,
  cues: [
    { at: 0.6, sound: 'bricks', gain: 0.8 },
    { at: 2.3, sound: 'splat-big', gain: 0.5 }
  ],
  main: { at: [1.2], sound: 'wilhelm' },
  init: (w, h) => ({
    rocks: Array.from({ length: 16 }, () => ({ x: w / 2 + rnd(-0.22, 0.22) * h, y: h * 0.66, vx: rnd(-0.15, 0.15) * h, vy: rnd(-0.25, 0.05) * h, s: rnd(0.6, 1.5), spin: rnd(-8, 8) }))
  }),
  /** @inheritdoc */
  draw(g, w, h, t, s) {
    const u = h / 100;
    const ground = h * 0.64;
    const rise = elastic(span(t, 0, 0.55));
    const broke = t >= 0.6;
    const inn = easeOut(span(t, 0, 0.25));
    const out = 1 - span(t, 2.5, 2.9);
    const ledge = (side, reach) => {
      g.save();
      g.globalAlpha = out;
      g.translate(w / 2 + side * u * reach, ground);
      g.scale(side * inn, inn);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(u * 34, 0);
      g.lineTo(u * 31, u * 7);
      g.lineTo(u * 24, u * 9);
      g.lineTo(u * 17, u * 15);
      g.lineTo(u * 9, u * 11);
      g.lineTo(u * 3, u * 13);
      g.closePath();
      g.fillStyle = '#6e5b4b';
      g.strokeStyle = '#26180f';
      g.lineWidth = u;
      g.lineJoin = 'round';
      g.fill();
      g.stroke();
      g.fillStyle = '#69a743';
      g.fillRect(0, -u * 1.4, u * 34, u * 3.4);
      g.restore();
    };
    const gap = broke ? 13 : 0;
    ledge(-1, gap);
    ledge(1, gap);
    if (broke) {
      g.fillStyle = '#6e5b4b';
      for (const rock of s.rocks) {
        const [x, y] = thrown(rock, t - 0.6, 0.6, u * 300);
        g.save();
        g.translate(x, y);
        g.rotate(rock.spin * t);
        g.fillRect(-u * 1.6 * rock.s, -u * 1.2 * rock.s, u * 3.2 * rock.s, u * 2.4 * rock.s);
        g.restore();
      }
    }
    const drop = Math.max(0, t - 1.2);
    const y = ground + drop ** 2 * h * 0.9;
    const look = t < 0.65 ? [0, 0] : t < 0.95 ? [0, 1] : [0, 0];
    const fall = span(t, 1.2, 1.9);
    num(g, '1', {
      x: w / 2 + Math.sin(t * 24) * fall * u * 1.5,
      y,
      size: u * 46 * rise * (1 - fall * 0.35),
      rot: Math.sin(t * 14) * fall * 0.3,
      sy: 1 + fall * 0.22,
      pal: SAD,
      eyes: { look, wide: broke ? 1.45 : 1, mouth: t > 1.2 ? 1.5 : broke ? 0.35 : null }
    });
    puff(g, w / 2, h, u * 20, span(t, 2.3, 2.85));
  }
};

const stomp = {
  id: 'stomp',
  kind: 'low',
  length: 2.7,
  cues: [],
  main: { at: [0.85], sound: 'stomp-hard' },
  init: () => ({}),
  /** @inheritdoc */
  draw(g, w, h, t) {
    const u = h / 100;
    const ground = h * 0.78;
    const rise = elastic(span(t, 0, 0.55));
    const hit = t >= 0.85;
    const down = span(t, 0.6, 0.85) ** 2;
    const up = smooth(span(t, 1.55, 2));
    const shake = hit ? Math.exp(-(t - 0.85) * 7) * u * 3 : 0;
    g.save();
    g.translate(Math.sin(t * 95) * shake, Math.cos(t * 85) * shake);
    shadow(g, w / 2, ground + u, u * (12 + 20 * down * (1 - up)), 0.4);
    num(g, '1', {
      x: w / 2,
      y: ground,
      size: u * 50 * rise,
      pal: SAD,
      sy: hit ? 0.07 + 0.05 * up : 1,
      sx: hit ? 2.6 : 1,
      eyes: hit ? null : { look: [0, -span(t, 0.4, 0.55)], wide: 1 + span(t, 0.4, 0.55) * 0.4, mouth: span(t, 0.45, 0.6) }
    });
    const y = ground - u * 3 - (1 - down) * h * 1.1 - up * h * 1.1;
    const twist = hit ? Math.sin(span(t, 1, 1.5) * TAU * 1.5) * u * 3 : 0;
    if (t > 0.6 && up < 1) {
      g.save();
      g.translate(w / 2 + twist - u * 4, y);
      g.lineJoin = 'round';
      g.lineWidth = u * 1.2;
      g.strokeStyle = '#1c0f08';
      g.beginPath();
      g.moveTo(-u * 18, -u * 5);
      g.lineTo(-u * 18, -u * 120);
      g.lineTo(u * 12, -u * 120);
      g.lineTo(u * 12, -u * 30);
      g.quadraticCurveTo(u * 16, -u * 24, u * 28, -u * 22);
      g.quadraticCurveTo(u * 40, -u * 19, u * 39, -u * 5);
      g.closePath();
      const hide = g.createLinearGradient(-u * 18, 0, u * 39, 0);
      hide.addColorStop(0, '#5a3218');
      hide.addColorStop(0.45, '#96592c');
      hide.addColorStop(1, '#6b3d1d');
      g.fillStyle = hide;
      g.fill();
      g.stroke();
      g.fillStyle = '#2b1a10';
      g.fillRect(-u * 20, -u * 6, u * 61, u * 7);
      g.fillRect(-u * 20, u, u * 16, u * 3);
      g.fillStyle = '#3d2413';
      g.fillRect(-u * 18, -u * 42, u * 30, u * 6);
      g.fillStyle = '#e0b13a';
      g.fillRect(-u * 3, -u * 43.5, u * 9, u * 9);
      g.fillStyle = '#3d2413';
      g.fillRect(-u * 0.5, -u * 41, u * 4, u * 4);
      g.restore();
    }
    puff(g, w / 2, ground, u * 32, span(t, 0.85, 1.5));
    g.restore();
  }
};

/**
 * Draw the goose.
 * @param {CanvasRenderingContext2D} g Where to draw.
 * @param {number} x Horizontal position.
 * @param {number} y Vertical position.
 * @param {number} u One hundredth of the screen height.
 * @param {number} step Walk cycle angle.
 * @param {number} honk How wide the beak is open.
 * @param {number} grab How far the head reaches down.
 */
function goose(g, x, y, u, step, honk, grab) {
  g.save();
  g.translate(x, y);
  g.lineWidth = u * 0.9;
  g.strokeStyle = '#2a2622';
  g.lineJoin = g.lineCap = 'round';
  for (const side of [0, Math.PI]) {
    const swing = Math.sin(step + side);
    g.strokeStyle = '#e8871e';
    g.lineWidth = u * 1.8;
    g.beginPath();
    g.moveTo(u * 3, -u * 10);
    g.lineTo(u * 3 + swing * u * 4.5, -Math.max(0, Math.cos(step + side)) * u * 2.5);
    g.lineTo(u * 3 + swing * u * 4.5 - u * 4, -Math.max(0, Math.cos(step + side)) * u * 2.5);
    g.stroke();
  }
  g.rotate(Math.sin(step) * 0.045);
  g.lineWidth = u * 0.9;
  g.strokeStyle = '#2a2622';
  g.fillStyle = '#fbfaf5';
  const head = [-u * (17 + honk * 5 + grab * 3), -u * (37 - honk * 5 - grab * 15)];
  g.beginPath();
  g.moveTo(u * 23, -u * 24);
  g.quadraticCurveTo(u * 14, -u * 9, u * 1, -u * 8.5);
  g.quadraticCurveTo(-u * 11, -u * 8.5, -u * 12, -u * 17);
  g.quadraticCurveTo(-u * 12, -u * 26, head[0] - u * 1.5, head[1] + u * 3);
  g.arc(head[0], head[1], u * 4, 2.4, -0.2);
  g.quadraticCurveTo(-u * 5, -u * 27, u * 2, -u * 23);
  g.quadraticCurveTo(u * 12, -u * 25, u * 23, -u * 24);
  g.fill();
  g.stroke();
  g.fillStyle = '#e4dfd3';
  g.beginPath();
  g.ellipse(u * 5, -u * 16.5, u * 9.5, u * 4.8, -0.15, 0, TAU);
  g.fill();
  g.stroke();
  g.fillStyle = '#e8871e';
  const open = honk * 0.42;
  for (const jaw of [-1, 1]) {
    g.save();
    g.translate(head[0] - u * 3, head[1] + u * 0.5);
    g.rotate(-jaw * open);
    g.beginPath();
    g.moveTo(0, jaw * u * 1.8);
    g.lineTo(-u * 7.5, jaw * u * 0.5);
    g.lineTo(-u * 7.5, 0);
    g.lineTo(0, 0);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }
  g.fillStyle = '#1a1714';
  g.beginPath();
  g.arc(head[0] - u * 0.6, head[1] - u * 0.8, u * 0.95, 0, TAU);
  g.fill();
  g.lineWidth = u * 0.7;
  g.beginPath();
  g.moveTo(head[0] - u * 2.4, head[1] - u * 2.4);
  g.lineTo(head[0] + u * 0.9, head[1] - u * 3);
  g.stroke();
  g.restore();
}

const honk = {
  id: 'goose',
  kind: 'low',
  length: 3.4,
  cues: [{ at: 2.15, sound: 'zip', gain: 0.7 }],
  main: { at: [0.95], sound: 'goose-one' },
  init: () => ({}),
  /** @inheritdoc */
  draw(g, w, h, t) {
    const u = h / 100;
    const ground = h * 0.76;
    const rise = elastic(span(t, 0, 0.6));
    const come = easeOut(span(t, 0.15, 0.95));
    const loud = t > 0.95 && t < 1.7 ? Math.abs(Math.sin((t - 0.95) * 12.5)) : 0;
    const grab = smooth(span(t, 1.75, 2.05));
    const drag = span(t, 2.15, 3.15) ** 1.7;
    const away = drag * (w / 2 + u * 75);
    const gx = w + u * 30 + (w / 2 + u * 41 - w - u * 30) * come - grab * u * 13 - away;
    const scared = span(t, 0.7, 0.95);
    const topple = smooth(span(t, 2.05, 2.35));
    shadow(g, w / 2 - away, ground + u, u * 13, 0.35 * rise);
    shadow(g, gx, ground + u, u * 17, 0.35);
    num(g, '1', {
      x: w / 2 - scared * u * 2 * (1 - grab) - away - topple * u * 16,
      y: ground - topple * u * 3,
      size: u * 48 * rise,
      rot: -loud * 0.12 + topple * 0.95,
      pal: SAD,
      eyes: { look: [scared, topple * -0.5], wide: 1 + scared * 0.35 + loud * 0.25, mouth: loud * 0.6 + topple * 1.2 }
    });
    const step = drag > 0 ? t * 34 : come < 1 ? t * 17 : 0;
    goose(g, gx, ground, u, step, loud, grab);
    if (loud > 0.35) {
      g.save();
      g.translate(w / 2 + u * 34, ground - u * 56);
      g.rotate(-0.1 + loud * 0.08);
      g.font = `400 ${u * (10 + loud * 4)}px ${FONT}`;
      g.textAlign = 'center';
      g.lineJoin = 'round';
      g.lineWidth = u * 2.4;
      g.strokeStyle = '#26060f';
      g.strokeText(_loc('ROLLCALL.Moments.Honk'), 0, 0, u * 50);
      g.fillStyle = '#fff';
      g.fillText(_loc('ROLLCALL.Moments.Honk'), 0, 0, u * 50);
      g.restore();
    }
    if (drag > 0 && drag < 1) puff(g, w / 2 - away + u * 12, ground, u * 12, (t * 4) % 1);
  }
};

/** @type {object[]} Every gag. */
export const GAGS = [cannons, fireworks, party, ufo, wall, heaven, poop, faceplant, anvil, cliff, stomp, honk];
