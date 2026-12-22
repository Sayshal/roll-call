/** Shapes of Roll Call's blood: pools underfoot, sprays away from an attacker and trails behind a moving creature. */

/**
 * Seeded random numbers, so a rerun draws identical art.
 * @param {number} seed The seed.
 * @returns {Function} Returns a number from `min` to `max`, 0 to 1 by default, on each call.
 */
export function random(seed) {
  let state = seed * 2654435761;
  return (min = 0, max = 1) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return min + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (max - min);
  };
}
/**
 * Round to one decimal.
 * @param {number} v The number.
 * @returns {number} The rounded number.
 */
const n = (v) => Math.round(v * 10) / 10;
const TAU = Math.PI * 2;
/**
 * A round drop.
 * @param {number} x Center x.
 * @param {number} y Center y.
 * @param {number} r Radius.
 * @returns {string} SVG circle.
 */
const dot = (x, y, r) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(r, 0.6))}"/>`;
/**
 * Join the shapes a function draws for each of a number of indexes.
 * @param {number} c Count.
 * @param {Function} f Receives the index and the count, returns shapes.
 * @returns {string} The shapes.
 */
const many = (c, f) => Array.from({ length: c }, (_, i) => f(i, c)).join('');
/**
 * Tapered streak from a wide root to a round tip.
 * @param {number} x Root x.
 * @param {number} y Root y.
 * @param {number} a Direction in radians.
 * @param {number} len Length.
 * @param {number} w Root width.
 * @param {number} tip Tip width.
 * @returns {string} SVG shapes.
 */
const streak = (x, y, a, len, w, tip) => {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const at = (d, h) => `${n(x + c * d - s * h)} ${n(y + s * d + c * h)}`;
  return `<path d="M${at(0, w)}Q${at(len * 0.45, tip * 0.5)} ${at(len, tip * 0.5)}L${at(len, -tip * 0.5)}Q${at(len * 0.45, -tip * 0.5)} ${at(0, -w)}Z"/>${dot(x, y, w)}${dot(x + c * len, y + s * len, tip)}`;
};
/**
 * Flying drop: a round head with its tail pointing the way it travels.
 * @param {number} x Head x.
 * @param {number} y Head y.
 * @param {number} a Direction in radians.
 * @param {number} len Tail length.
 * @param {number} w Head width.
 * @returns {string} SVG shapes.
 */
const tear = (x, y, a, len, w) => {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const at = (d, h) => `${n(x + c * d - s * h)} ${n(y + s * d + c * h)}`;
  return `${dot(x, y, w)}<path d="M${at(0, w)}Q${at(len * 0.4, w * 0.5)} ${at(len, 0)}Q${at(len * 0.4, -w * 0.5)} ${at(0, -w)}Z"/>`;
};
/**
 * A round-ended stroke.
 * @param {string} d Path data.
 * @param {number} w Stroke width.
 * @returns {string} SVG path.
 */
const line = (d, w) => `<path d="${d}" fill="none" stroke="#000" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;
/**
 * Merged circles making a lumpy pool.
 * @param {Function} r Seeded random numbers.
 * @param {number} x Center x.
 * @param {number} y Center y.
 * @param {number} size Radius of the pool.
 * @param {number} [lumps] Number of circles around its center.
 * @returns {string} SVG shapes.
 */
const blob = (r, x, y, size, lumps = 10) =>
  dot(x, y, size * 0.7) +
  many(lumps, () => {
    const a = r(0, TAU);
    const d = r(0.25, 0.62) * size;
    return dot(x + Math.cos(a) * d, y + Math.sin(a) * d, r(0.28, 0.5) * size);
  });
/**
 * Loose drops around a point, smaller further out.
 * @param {Function} r Seeded random numbers.
 * @param {number} x Center x.
 * @param {number} y Center y.
 * @param {number} count Number of drops.
 * @param {number} near Nearest distance.
 * @param {number} far Farthest distance.
 * @param {number} lo Smallest radius.
 * @param {number} hi Largest radius.
 * @returns {string} SVG shapes.
 */
const around = (r, x, y, count, near, far, lo, hi) =>
  many(count, () => {
    const a = r(0, TAU);
    const d = near + (far - near) * r() ** 1.6;
    return dot(x + Math.cos(a) * d, y + Math.sin(a) * d, r(lo, hi) * (1 - (0.5 * (d - near)) / (far - near)));
  });
/**
 * Drops thrown in a cone, smaller and sparser with distance.
 * @param {Function} r Seeded random numbers.
 * @param {number} x Origin x.
 * @param {number} y Origin y.
 * @param {number} a Direction in radians.
 * @param {number} spread Half angle of the cone.
 * @param {number} count Number of drops.
 * @param {number} near Nearest distance.
 * @param {number} far Farthest distance.
 * @param {number} lo Smallest width.
 * @param {number} hi Largest width.
 * @param {number} [stretch] Tail length against width.
 * @returns {string} SVG shapes.
 */
const cone = (r, x, y, a, spread, count, near, far, lo, hi, stretch = 2.6) =>
  many(count, () => {
    const t = r() ** 1.35;
    const b = a + (r() + r() - 1) * spread;
    const d = near + (far - near) * t;
    const w = r(lo, hi) * (1 - t * 0.55);
    return tear(x + Math.cos(b) * d, y + Math.sin(b) * d, b, w * r(1.5, stretch + t * 4), w);
  });
/**
 * Drops flung outward from an arc, heaviest in the middle.
 * @param {Function} r Seeded random numbers.
 * @param {number} cx Center x.
 * @param {number} cy Center y.
 * @param {number} rad Radius of the arc.
 * @param {number} a0 Start angle in radians.
 * @param {number} a1 End angle in radians.
 * @param {number} count Number of drops.
 * @param {number} lo Smallest width.
 * @param {number} hi Largest width.
 * @returns {string} SVG shapes.
 */
const arc = (r, cx, cy, rad, a0, a1, count, lo, hi) =>
  many(count, (i) => {
    const a = a0 + ((a1 - a0) * (i + r(0, 0.8))) / count;
    const mid = 1 - Math.abs((i / count) * 2 - 1) * 0.65;
    const d = rad + r(-5, 9);
    return tear(cx + Math.cos(a) * d, cy + Math.sin(a) * d, a + r(-0.2, 0.2), r(8, 34) * mid, r(lo, hi) * mid);
  });

const O = 150;
const POOLS = [
  ['pool-1', 11, 'deep', (r) => blob(r, O, O, 92, 13)],
  ['pool-2', 12, 'wet', (r) => blob(r, O, O, 74, 11) + around(r, O, O, 26, 84, 138, 2.5, 9)],
  ['pool-3', 13, 'deep', (r) => blob(r, O, O, 66, 9) + many(9, (i) => streak(O, O, (i / 9) * TAU + r(-0.2, 0.2), r(70, 116), r(16, 24), r(9, 17)))],
  ['pool-4', 15, 'deep', (r) => blob(r, 122, 132, 54, 8) + blob(r, 192, 178, 40, 8) + blob(r, 178, 104, 25, 6) + blob(r, 96, 206, 22, 6) + around(r, O, O, 14, 88, 134, 2.5, 7)],
  [
    'pool-5',
    17,
    'deep',
    (r) =>
      blob(r, O, 122, 60, 9) +
      many(6, (i) => {
        const x = 104 + i * 18;
        const e = r(190, 272);
        return line(`M${x} 140C${n(x + r(-16, 16))} ${n(e - 70)} ${n(x + r(-20, 20))} ${n(e - 30)} ${n(x + r(-12, 12))} ${n(e)}`, r(7, 14));
      })
  ],
  [
    'pool-6',
    18,
    'wet',
    (r) =>
      many(17, () => {
        const a = r(0, TAU);
        const d = 104 * Math.sqrt(r());
        const [x, y, w] = [O + Math.cos(a) * d, O + Math.sin(a) * d, r(9, 27)];
        return blob(r, x, y, w, 5) + around(r, x, y, 4, w + 3, w + 20, 2, 4.5);
      })
  ]
];

/** View box of each pool, centred on it and 1.4 times as wide, so every pool draws at the same size. */
const POOL_BOXES = {
  'pool-1': '41 43 220 220',
  'pool-2': '2 6 315 315',
  'pool-3': '37 31 236 236',
  'pool-4': '51 50 197 197',
  'pool-5': '49 45 195 195',
  'pool-6': '-1 1 274 274'
};

const [X, Y] = [62, 150];
const SPRAYS = [
  [
    'spray-slash',
    41,
    'wet',
    (r) => line('M78 44Q206 150 78 256', 5) + arc(r, 20, 150, 124, -1.02, 1.02, 34, 3, 9) + arc(r, 20, 150, 190, -0.75, 0.75, 22, 2, 5) + arc(r, 20, 150, 265, -0.5, 0.5, 14, 2, 4)
  ],
  [
    'spray-cast-off',
    42,
    'flung',
    (r) =>
      streak(X, Y, 0, 74, 11, 5) +
      many(34, (i) => {
        const t = i / 34;
        return tear(X + 60 + t * 310, Y + r(-5, 5) * (1 + t * 3), r(-0.08, 0.08), r(16, 40) * (1 - t * 0.5), r(3, 9.5) * (1 - t * 0.5));
      }) +
      cone(r, X, Y, 0, 0.16, 26, 60, 350, 1.2, 3)
  ],
  [
    'spray-whip',
    43,
    'flung',
    (r) =>
      many(58, (i) => {
        const t = (i + r()) / 58;
        const off = i % 3 ? r(-5, 5) : r(-26, 26);
        return tear(X + t * 345 + off * 0.4, 238 - Math.sin(t * 2.5) * 165 + off, Math.atan2(-Math.cos(t * 2.5) * 412, 345), r(10, 30), r(2.5, 9) * (1 - t * 0.5) * (i % 3 ? 1 : 0.5));
      })
  ],
  [
    'spray-claw',
    44,
    'flung',
    (r) =>
      [-50, -18, 16, 52]
        .map((o, k) => {
          const reach = [235, 330, 300, 205][k];
          const path = (t) => [X - 6 + t * reach, Y + o * (0.5 + t * 0.85)];
          return (
            many(40, (i) => {
              const t = ((i + r()) / 40) ** 1.25;
              const [x, y] = path(t);
              return tear(x, y + r(-4, 4) * (1 + t), o * 0.004 + r(-0.1, 0.1), r(14, 36) * (1 - t * 0.4), r(4.5, 10.5) * (0.6 + Math.sin(Math.min(1, t * 2.2 + 0.2) * Math.PI) * 0.4) * (1 - t * 0.6));
            }) +
            many(10, () => {
              const t = r(0.25, 1.15);
              const [x, y] = path(t);
              return tear(x, y + r(-15, 15), o * 0.004 + r(-0.2, 0.2), r(5, 14), r(1.4, 3.6));
            })
          );
        })
        .join('')
  ],
  [
    'spray-jet',
    46,
    'flung',
    (r) =>
      blob(r, X, Y, 14, 6) +
      many(46, (i) => {
        const t = ((i + r()) / 46) ** 1.2;
        return tear(X + t * 260, Y + r(-5, 5) * (1 + t * 2), r(-0.09, 0.09), r(16, 42) * (1 - t * 0.4), r(4, 11) * (1 - t * 0.6));
      }) +
      cone(r, X, Y, 0, 0.14, 50, 90, 360, 1.4, 5, 5)
  ],
  [
    'spray-spurt',
    47,
    'flung',
    (r) =>
      many(84, (i) => {
        const t = (i + r()) / 84;
        const off = i % 4 ? r(-3, 3) : r(-20, 20);
        return tear(X + t * 350, Y + Math.sin(t * 15) * (12 + t * 46) + off, Math.cos(t * 15) * 0.95, r(7, 20), r(3, 9) * (1 - t * 0.35) * (i % 4 ? 1 : 0.5));
      })
  ],
  ['spray-exit', 48, 'fine', (r) => blob(r, X, Y, 18, 7) + cone(r, X, Y, 0, 0.3, 150, 24, 380, 1, 5, 4)],
  ['spray-arrow', 49, 'wet', (r) => blob(r, X, Y, 24, 8) + streak(X, Y, 0.05, 130, 13, 7) + streak(X, Y, -0.22, 86, 9, 5) + cone(r, X, Y, 0, 0.25, 20, 80, 270, 2.5, 6)],
  ['spray-burst', 50, 'wet', (r) => blob(r, X + 22, Y, 38, 9) + cone(r, X, Y, 0, 0.95, 60, 46, 340, 3, 12, 2)],
  [
    'spray-fingers',
    51,
    'deep',
    (r) =>
      blob(r, X + 24, Y, 42, 10) +
      many(11, (i) => {
        const a = -0.95 + i * 0.19 + r(-0.05, 0.05);
        return streak(X + 24, Y, a, r(100, 235) * Math.cos(a * 0.8), r(11, 18), r(8, 15));
      })
  ]
];

/**
 * A ragged streak along a path, thinning as it breaks into drops.
 * @param {Function} r Seeded random numbers.
 * @param {number} a Direction in radians.
 * @param {number} length Length.
 * @param {number} width Width at the root.
 * @param {number} count Number of drops.
 * @returns {string} SVG shapes.
 */
const ray = (r, a, length, width, count) =>
  many(count, (i) => {
    const t = ((i + r()) / count) ** 1.2;
    const [x, y] = [X + Math.cos(a) * t * length, Y + Math.sin(a) * t * length];
    return tear(x, y + r(-4, 4) * (1 + t * 1.6), a + r(-0.1, 0.1), r(14, 38) * (1 - t * 0.4), width * r(0.45, 1) * (1 - t * 0.65));
  });
/**
 * An approved spray turned and scaled about where it leaves the creature.
 * @param {string} name File name of the spray.
 * @param {number} angle Turn in degrees.
 * @param {number} size Scale.
 * @returns {string} SVG group.
 */
const turned = (name, angle, size) => {
  const [, seed, , shapes] = SPRAYS.find(([file]) => file === name);
  return `<g transform="translate(${X} ${Y}) rotate(${angle}) scale(${size}) translate(${-X} ${-Y})">${shapes(random(seed))}</g>`;
};

/** Critical hits: larger, and drawn on a wider picture since blood may fly every way. */
const CRITS = [
  ['crit-claw', 204, 'flung', () => turned('spray-claw', -15, 1.1) + turned('spray-claw', 17, 0.9)],
  ['crit-geyser', 208, 'wet', (r) => blob(r, X + 20, Y, 42, 10) + ray(r, -0.05, 300, 24, 60) + ray(r, 0.07, 270, 20, 50) + cone(r, X, Y, 0, 0.3, 90, 130, 385, 2, 9, 4)],
  [
    'crit-explosion',
    212,
    'flung',
    (r) =>
      many(150, () => {
        const a = r(-Math.PI, Math.PI);
        const push = 0.42 + 0.58 * ((1 + Math.cos(a)) / 2) ** 1.6;
        const d = 40 + r() ** 1.2 * 300 * push;
        return tear(X + Math.cos(a) * d, Y + Math.sin(a) * d * 0.92, a, r(8, 34) * push + 4, r(2.5, 11) * (1.15 - d / 420));
      }) + blob(r, X, Y, 60, 12)
  ]
];

/**
 * Drips with their heads on the left, tails and flecks trailing right.
 * @param {Function} r Seeded random numbers.
 * @param {number} heads Number of drips.
 * @param {number} flecks Number of flecks.
 * @param {number} lo Smallest head width.
 * @param {number} hi Largest head width.
 * @returns {string} SVG shapes.
 */
const drip = (r, heads, flecks, lo, hi) =>
  many(heads, (i) => tear(r(60, 100) + i * 22, 100 + (i ? r(-34, 34) : r(-6, 6)), r(-0.12, 0.12), r(34, 62), r(lo, hi) * (i ? 0.6 : 1))) + cone(r, 84, 100, 0, 0.42, flecks, 34, 108, 2.5, 6.5, 4);
/**
 * Heavier drops fallen together, tails trailing right.
 * @param {Function} r Seeded random numbers.
 * @param {number} heads Number of drops.
 * @param {number} flecks Number of flecks.
 * @returns {string} SVG shapes.
 */
const spatter = (r, heads, flecks) =>
  many(heads, (i) => tear(42 + (i * 74) / heads + r(-8, 8), 100 + (i % 2 ? 1 : -1) * r(6, 44), r(-0.16, 0.16), r(22, 46), r(8, 17))) + cone(r, 78, 100, 0, 0.5, flecks, 24, 100, 2.5, 7, 4);
/**
 * A smear: wet on the left, with separate strands trailing right that bend, thin out and skip.
 * @param {Function} r Seeded random numbers.
 * @param {number} half Half the smear's height.
 * @param {number} strands Number of strands.
 * @param {object} [options] Shape of the smear: `bend`, `near`, `far`, `fat`, `lanes` to part it into two tracks, `skip` and `flecks`.
 * @returns {string} SVG shapes.
 */
const drag = (r, half, strands, { bend = 0, near = 60, far = 190, fat = 1, lanes = false, skip = 0.25, flecks = 14 } = {}) =>
  many(strands, (i) => {
    let off = (i / (strands - 1)) * 2 - 1;
    if (lanes) off = (off < 0 ? -1 : 1) * (0.5 + Math.abs(off) * 0.5);
    const x0 = 28 + (lanes ? 0 : off * off * 36) + r(0, 40);
    const reach = Math.min(r(near, far) * (1.2 - Math.abs(off) * 0.4), 280 - x0);
    const width = r(2.2, 6.5) * fat * (1.15 - Math.abs(off) * 0.4);
    const steps = Math.ceil(reach / 20);
    return many(steps, (k) => {
      const d = k / steps;
      if (d > 0.25 && r() < skip) return '';
      const x = x0 + d * reach;
      const along = (x - 28) / 250;
      return tear(x, 75 + off * half + bend * (along * along - 0.35) + r(-1.2, 1.2), Math.atan((bend * 2 * along) / 250), 32, width * (1 - d * 0.75));
    });
  }) + cone(r, 90, 75 - bend * 0.3, bend * 0.004, 0.18, flecks, 60, 195, 1.5, 4, 5);

const TRAILS = [
  ['drip-1', 71, 'flung', '0 0 200 200', (r) => drip(r, 1, 4, 13, 16)],
  ['drip-2', 72, 'flung', '0 0 200 200', (r) => drip(r, 2, 3, 12, 15)],
  ['drip-3', 73, 'flung', '0 0 200 200', (r) => drip(r, 1, 7, 10, 13)],
  ['drops-1', 74, 'flung', '0 0 200 200', (r) => spatter(r, 4, 12)],
  ['drops-2', 75, 'flung', '0 0 200 200', (r) => spatter(r, 6, 9)],
  ['drops-3', 76, 'flung', '0 0 200 200', (r) => spatter(r, 5, 16)],
  ['drops-4', 77, 'flung', '0 0 200 200', (r) => spatter(r, 7, 12)],
  ['smear-1', 81, 'flung', '0 0 300 150', (r) => drag(r, 34, 12)],
  ['smear-2', 82, 'flung', '0 0 300 150', (r) => blob(r, 46, 75, 13, 5) + drag(r, 15, 7, { fat: 0.95, near: 90, far: 250, skip: 0.42, bend: 16, flecks: 16 })],
  ['smear-3', 83, 'flung', '0 0 300 150', (r) => drag(r, 50, 15, { fat: 0.7, skip: 0.5, flecks: 20 })],
  ['smear-4', 84, 'flung', '0 0 300 150', (r) => drag(r, 18, 8, { bend: 62, near: 130, far: 240, fat: 1.1 })],
  ['smear-5', 85, 'flung', '0 0 300 150', (r) => drag(r, 38, 8, { lanes: true, near: 110, far: 240, fat: 1.1, flecks: 6 })],
  ['smear-6', 86, 'flung', '0 0 300 150', (r) => blob(r, 58, 80, 25, 5) + blob(r, 88, 58, 15, 4) + drag(r, 27, 8, { near: 30, far: 130, fat: 0.9, skip: 0.4, flecks: 24 })],
  ['smear-7', 87, 'flung', '0 0 300 150', (r) => drag(r, 12, 5, { bend: -70, near: 140, far: 240, fat: 1.2, skip: 0.35, flecks: 18 })],
  ['smear-8', 88, 'flung', '0 0 300 150', (r) => blob(r, 54, 62, 17, 6) + blob(r, 108, 92, 13, 5) + drag(r, 30, 10, { near: 40, far: 230, skip: 0.6, fat: 1.2 })]
];

/** Surface finishes. Each melts shapes together and shades them in grey, for the canvas to tint. */
const FINISH = {
  wet: { melt: 3.2, a: 0.82, k: -0.16, spec: 0.75 },
  deep: { melt: 5, a: 1.02, k: -0.6, spec: 0.85, depth: 13 },
  flung: { melt: 1.2, a: 0.84, k: -0.22, spec: 0.7 },
  fine: { melt: 0.7, a: 0.85, k: -0.25, spec: 0.3 }
};
const GREY = '<feComposite in="grey" in2="body" operator="in"/>';

/**
 * One finish as an SVG filter.
 * @param {string} id Finish id.
 * @returns {string} SVG filter.
 */
function finish(id) {
  const { melt, a, k, spec, depth = 5 } = FINISH[id];
  const tone = `0 0 0 ${k} ${a}`;
  return [
    `<filter id="${id}" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">`,
    `<feGaussianBlur in="SourceAlpha" stdDeviation="${melt}"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 14 -5.2" result="body"/>`,
    `<feGaussianBlur in="body" stdDeviation="${depth}"/><feColorMatrix values="${tone} ${tone} ${tone} 0 0 0 0 1" result="tone"/>`,
    `<feGaussianBlur in="body" stdDeviation="2.6" result="h"/><feSpecularLighting in="h" surfaceScale="4" specularConstant="${spec}" specularExponent="24" lighting-color="#fff" result="li"><feDistantLight azimuth="235" elevation="50"/></feSpecularLighting><feComposite in="tone" in2="li" operator="arithmetic" k2="1" k3=".8" result="grey"/>`,
    GREY,
    '</filter>'
  ].join('');
}

/**
 * Wrap shapes in their finish.
 * @param {string} viewBox View box of the drawing.
 * @param {string} id Finish id.
 * @param {string} shapes SVG shapes.
 * @returns {string} SVG document.
 */
function picture(viewBox, id, shapes) {
  const [, , width, height] = viewBox.split(' ').map(Number);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 1.5}" height="${height * 1.5}" viewBox="${viewBox}">\n${finish(id)}\n<g filter="url(#${id})">${shapes}</g>\n</svg>\n`;
}

/** @type {Object<string, string>} Blood pictures by file name. Sprays start 42 units in from the left, criticals 192, halfway down, and fly right; trails have their thick end on the left, toward the creature. */
export const BLOOD = Object.fromEntries([
  ...POOLS.map(([file, seed, id, shapes]) => [file, picture(POOL_BOXES[file], id, shapes(random(seed)))]),
  ...SPRAYS.map(([file, seed, id, shapes]) => [file, picture('20 0 440 300', id, shapes(random(seed)))]),
  ...CRITS.map(([file, seed, id, shapes]) => [file, picture('-130 -65 640 430', id, shapes(random(seed)))]),
  ...TRAILS.map(([file, seed, id, viewBox, shapes]) => [file, picture(viewBox, id, shapes(random(seed)))])
]);
