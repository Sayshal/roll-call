import { wordTier } from './card-data.mjs';

/** @type {Object<string, string>} Theme variable for each health tier. */
const TIER_VARIABLES = { ok: '--roll-call-ok', hurt: '--roll-call-hurt', warn: '--roll-call-warn', crit: '--roll-call-danger' };

/** @type {Map<string, string>} Resolved theme colours by variable, cleared when the theme changes. */
const resolved = new Map();
Hooks.on('3ds-atlas.themeChanged', () => resolved.clear());

/**
 * A theme variable's current colour, read from a painted pixel.
 * @param {string} variable CSS custom property name.
 * @returns {string} Hex colour.
 */
export function themeColor(variable) {
  if (!resolved.has(variable)) {
    const probe = document.body.appendChild(document.createElement('div'));
    probe.className = 'roll-call';
    probe.style.color = `var(${variable})`;
    const context = new OffscreenCanvas(1, 1).getContext('2d');
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    resolved.set(variable, new PIXI.Color({ r, g, b }).toHex());
    probe.remove();
  }
  return resolved.get(variable);
}

/**
 * Default colour of a health word, from the tier its threshold falls in.
 * @param {number} threshold Bucket threshold percentage.
 * @returns {string} Hex colour.
 */
export function tierColor(threshold) {
  return themeColor(TIER_VARIABLES[wordTier(threshold)]);
}

/**
 * Colour a disposition has until the GM picks one: Foundry's own, or gold for bosses and for whoever is up next.
 * @param {string} id `friendly`, `neutral`, `hostile`, `boss` or `next`.
 * @returns {string} Hex colour.
 */
export function dispositionColor(id) {
  return foundry.utils.Color.from({ boss: 0xf5a800, next: 0xf5c35f }[id] ?? CONFIG.Canvas.dispositionColors[id.toUpperCase()]).css;
}
