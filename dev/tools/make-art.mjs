/**
 * Generates Roll Call's own canvas art: blood and turn markers.
 * Every file is greyscale so the canvas can tint it. Run `npm run art` after changing a shape.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { BLOOD } from './blood-art.mjs';

/**
 * Round to one decimal.
 * @param {number} value The number.
 * @returns {number} The rounded number.
 */
const round = (value) => Math.round(value * 10) / 10;

/** Marker art is drawn around a token whose edge sits a third of the canvas from the centre. */
const M = 512;
const C = M / 2;
/**
 * A circle outline around the marker's center.
 * @param {number} r Radius.
 * @param {number} width Stroke width.
 * @param {string} [extra] Extra attributes.
 * @returns {string} SVG circle.
 */
const ring = (r, width, extra = '') => `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="#fff" stroke-width="${width}" ${extra}/>`;
/**
 * Repeat a shape around the marker's center.
 * @param {number} count Number of copies.
 * @param {Function} draw Receives the index, returns the shape.
 * @returns {string} SVG groups.
 */
const spokes = (count, draw) => Array.from({ length: count }, (_, i) => `<g transform="rotate(${round((i * 360) / count)} ${C} ${C})">${draw(i)}</g>`).join('');

/**
 * Wrap marker line art with a dark edge, which keeps it readable on light maps and stays dark when tinted, and a soft glow.
 * @param {string} shapes SVG shapes.
 * @param {number} [margin] Extra room on every side of the canvas.
 * @returns {string} SVG document.
 */
function marker(shapes, margin = 0) {
  const size = M + margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-margin} ${-margin} ${size} ${size}">
<filter id="g" filterUnits="userSpaceOnUse" x="${-margin}" y="${-margin}" width="${size}" height="${size}"><feMorphology in="SourceAlpha" operator="dilate" radius="4"/><feGaussianBlur stdDeviation="1.5"/><feComponentTransfer result="e"><feFuncA type="linear" slope=".8"/></feComponentTransfer><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="b"/><feComponentTransfer in="b" result="s"><feFuncA type="linear" slope=".75"/></feComponentTransfer><feMerge><feMergeNode in="s"/><feMergeNode in="e"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<g filter="url(#g)" fill="#fff">${shapes}</g>
</svg>
`;
}

/**
 * An outlined path with round ends.
 * @param {string} d Path data.
 * @param {number} width Stroke width.
 * @returns {string} SVG path.
 */
const line = (d, width) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** @type {string[]} Rune strokes in a 20 by 26 box centred on the origin. */
const RUNES = [
  'M-5 13V-13L7 -5L-5 2',
  'M0 13V-13M-8 -6L0 -13L8 -6',
  'M-7 13V-13L7 13V-13',
  'M-6 13V-13M-6 -10L7 -3M-6 -1L7 6',
  'M0 13V-13M-8 -8L8 8',
  'M-7 -13L7 0L-7 13',
  'M-7 13V-13L0 -4L7 -13V13',
  'M0 -13L8 0L0 13L-8 0Z',
  'M-6 13V-13L7 0L-6 5',
  'M-7 -13L7 13M7 -13L-7 13'
];

const MARKERS = {
  runes:
    ring(182, 8) +
    ring(236, 8) +
    spokes(20, (i) => `<path transform="translate(${C} ${C - 210})" d="${RUNES[i % RUNES.length]}" fill="none" stroke="#fff" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>`),
  brackets:
    spokes(4, () => `<path d="M${C - 78} ${C - 190} A206 206 0 0 1 ${C + 78} ${C - 190}" transform="rotate(45 ${C} ${C})" fill="none" stroke="#fff" stroke-width="20" stroke-linecap="round"/>`) +
    ring(180, 5, 'opacity=".7"'),
  arrows: ring(184, 9) + spokes(4, () => `<path d="M${C - 36} ${C - 244} L${C} ${C - 188} L${C + 36} ${C - 244} L${C} ${C - 228}Z"/>`),
  sunburst: ring(184, 10) + spokes(24, (i) => `<path d="M${C - 9} ${C - 192} L${C} ${C - (i % 2 ? 218 : 244)} L${C + 9} ${C - 192}Z"/>`),
  orbit:
    ring(206, 5, 'opacity=".7"') +
    spokes(3, () => `<path d="M${C} ${C - 206} A206 206 0 0 0 ${C - 178} ${C - 103}" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round"/><circle cx="${C}" cy="${C - 206}" r="21"/>`),
  thorns:
    spokes(
      3,
      () =>
        `<path d="M${C} ${C - 188} C${C + 70} ${C - 252} ${C + 150} ${C - 160} ${C + 163} ${C - 94}" fill="none" stroke="#fff" stroke-width="15" stroke-linecap="round"/><path d="M${C + 48} ${C - 212} l12 -32 l14 34Z M${C + 108} ${C - 180} l30 -18 l-8 36Z M${C + 146} ${C - 130} l34 -2 l-22 26Z"/>`
    ) + ring(180, 6, 'opacity=".7"'),
  sigil:
    ring(234, 8) +
    ring(180, 6) +
    `<path d="${Array.from({ length: 7 }, (_, i) => {
      const a = ((i * 3 * 360) / 7 - 90) * (Math.PI / 180);
      return `${i ? 'L' : 'M'}${round(C + Math.cos(a) * 234)} ${round(C + Math.sin(a) * 234)}`;
    }).join('')}Z" fill="none" stroke="#fff" stroke-width="6"/>` +
    spokes(7, () => `<circle cx="${C}" cy="${C - 232}" r="15"/>`),
  gears: ring(200, 18) + spokes(16, () => `<rect x="${C - 12}" y="${C - 236}" width="24" height="32" rx="4"/>`) + ring(176, 5, 'opacity=".7"'),
  scales:
    ring(180, 8) +
    spokes(18, () => '<path d="M224 68Q226 34 256 24Q286 34 288 68Q256 48 224 68Z" fill="none" stroke="#fff" stroke-width="8" stroke-linejoin="round"/>') +
    spokes(18, () => '<path d="M249 28L256 6L263 28Z"/>'),
  claws: ring(180, 7) + spokes(5, () => '<path d="M214 70Q212 36 232 10Q226 42 228 68ZM249 66Q248 28 268 2Q262 36 264 66ZM284 69Q286 38 304 16Q298 44 298 72Z"/>'),
  fangs: ring(234, 14) + spokes(20, (i) => `<path d="M${i % 2 ? 240 : 236} 28L256 ${i % 2 ? 58 : 84}L${i % 2 ? 272 : 276} 28Z"/>`),
  tentacles: ring(182, 10) + spokes(8, () => line('M240 70C262 40 306 48 302 24C298 4 270 8 274 26', 13)),
  bones:
    ring(180, 5, 'opacity=".7"') +
    spokes(
      8,
      () =>
        line('M218 42H294', 15) +
        [
          [212, 33],
          [212, 51],
          [300, 33],
          [300, 51]
        ]
          .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="13"/>`)
          .join('')
    ),
  bubbles:
    ring(184, 14) +
    spokes(11, (i) => {
      const s = [22, 12, 17, 27, 11, 19, 14, 25, 10, 20, 15][i];
      return `<circle cx="256" cy="${62 - s}" r="${s}" ${i % 3 == 1 ? '' : 'fill="none" stroke="#fff" stroke-width="8"'}/>`;
    }),
  petals: ring(180, 6) + spokes(12, (i) => (i % 2 ? '<circle cx="256" cy="44" r="9"/>' : line('M256 70C210 50 226 12 256 8C286 12 302 50 256 70Z', 8) + line('M256 62V34', 5))),
  stones:
    ring(180, 5, 'opacity=".7"') +
    spokes(
      10,
      (i) =>
        `<path d="M${[200, 206, 196][i % 3]} 72L${[206, 200, 210][i % 3]} ${[22, 32, 16][i % 3]}L${[250, 262, 240][i % 3]} ${[14, 24, 20][i % 3]}L${[304, 298, 306][i % 3]} ${[26, 18, 30][i % 3]}L302 70Q256 50 ${[200, 206, 196][i % 3]} 72Z"/>`
    ),
  flames:
    ring(182, 10) +
    spokes(
      12,
      (i) => `<path d="M232 72C218 ${i % 2 ? 48 : 40} 244 ${i % 2 ? 40 : 30} 248 ${i % 2 ? 24 : 6}C274 ${i % 2 ? 38 : 26} 262 46 272 52C278 48 280 42 278 36C294 50 290 66 280 72Q256 64 232 72Z"/>`
    )
};

/** Boss rings, drawn around any marker on a canvas a quarter wider. */
const BOSS_RINGS = {
  crown: ring(262, 9) + spokes(12, (i) => (i % 2 ? '<circle cx="256" cy="-18" r="10"/>' : '<path d="M230 -8L222 -42L242 -28L256 -60L270 -28L290 -42L282 -8Z"/>')),
  blades: ring(260, 7) + spokes(8, () => '<path d="M240 -6L256 -62L272 -6L256 6Z"/>') + spokes(8, () => '<g transform="rotate(22.5 256 256)"><path d="M248 -6L256 -30L264 -6Z"/></g>'),
  seal: ring(260, 6) + ring(300, 10) + spokes(24, (i) => (i % 3 ? '<rect x="250" y="-34" width="12" height="20" rx="3"/>' : '<path d="M256 -46L272 -24L256 -2L240 -24Z"/>'))
};

rmSync('assets/blood', { recursive: true, force: true });
mkdirSync('assets/blood', { recursive: true });
mkdirSync('assets/markers', { recursive: true });
for (const [file, art] of Object.entries(BLOOD)) writeFileSync(`assets/blood/${file}.svg`, art);
for (const [id, shapes] of Object.entries(MARKERS)) writeFileSync(`assets/markers/${id}.svg`, marker(shapes));
for (const [id, shapes] of Object.entries(BOSS_RINGS)) writeFileSync(`assets/markers/boss-${id}.svg`, marker(shapes, M / 8));
