/**
 * Draw a dashed line between two canvas points in the current line style.
 * @param {PIXI.Graphics} graphics The graphics to draw into.
 * @param {{x: number, y: number}} from Start point.
 * @param {{x: number, y: number}} to End point.
 * @param {number} dash Dash length.
 * @param {number} gap Gap length.
 * @param {number} [offset] Distance the dashes have moved toward the end point.
 * @returns {PIXI.Graphics} The graphics.
 */
export function drawDashed(graphics, from, to, dash, gap, offset = 0) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!length) return graphics;
  const [dx, dy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const period = dash + gap;
  for (let start = (offset % period) - period; start < length; start += period) {
    const [a, b] = [Math.max(0, start), Math.min(length, start + dash)];
    if (b > a) graphics.moveTo(from.x + dx * a, from.y + dy * a).lineTo(from.x + dx * b, from.y + dy * b);
  }
  return graphics;
}

/**
 * Draw a dashed ring in the current line style.
 * @param {PIXI.Graphics} graphics The graphics to draw into.
 * @param {{x: number, y: number}} center Ring center.
 * @param {number} radius Ring radius.
 * @param {number} dashes Number of dashes.
 * @param {number} [rotation] Ring rotation in radians.
 * @returns {PIXI.Graphics} The graphics.
 */
export function drawDashedRing(graphics, center, radius, dashes, rotation = 0) {
  const step = (Math.PI * 2) / dashes;
  for (let i = 0; i < dashes; i++) {
    const start = rotation + i * step;
    graphics.moveTo(center.x + Math.cos(start) * radius, center.y + Math.sin(start) * radius).arc(center.x, center.y, radius, start, start + step * 0.55);
  }
  return graphics;
}

/**
 * Wrap a redraw so that any number of calls run it once, on the next animation frame.
 * @param {Function} draw The redraw.
 * @returns {Function} Queues the redraw.
 */
export function drawQueue(draw) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  };
}

/** @type {Set<Function>} Redraws running on the canvas ticker. */
const animating = new Set();

/**
 * Run a redraw on every canvas frame while it has something to animate.
 * @param {Function} redraw The redraw, the same function on every call.
 * @param {boolean} active Whether to keep running it.
 */
export function animateLines(redraw, active) {
  if (active === animating.has(redraw)) return;
  if (active) {
    animating.add(redraw);
    canvas.app.ticker.add(redraw);
  } else {
    animating.delete(redraw);
    canvas.app.ticker.remove(redraw);
  }
}

/**
 * Line width scaled to the scene's grid.
 * @returns {number} Width in canvas pixels.
 */
export function linkWidth() {
  return Math.max(2, canvas.dimensions.size / 40);
}
