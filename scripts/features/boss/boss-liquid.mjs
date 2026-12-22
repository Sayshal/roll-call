import { reducedMotion } from '../../utils/effects.mjs';
import { LIQUID_DROPS, LIQUID_FRAGMENT, LIQUID_VERTEX } from '../../utils/shaders.mjs';

/** A health bar's fill drawn as liquid on its own PIXI canvas. */
export class BossLiquid {
  /** @type {PIXI.Application|null} The canvas. */
  #app = null;

  /** @type {PIXI.Mesh|null} The quad carrying the shader. */
  #mesh = null;

  /** @type {{low: number, high: number}} Share of the bar the level moves within. */
  #range = { low: 1, high: 1 };

  /** @type {number} Pixels at the start of the bar that the portrait covers. */
  #start = 0;

  /** @type {number} Share of the bar now filled. */
  #level = 1;

  /** @type {number} How fast the level moves, in bars per second. */
  #velocity = 0;

  /** @type {number} Share of the bar up to which lost health still shows. */
  #trail = 1;

  /** @type {number|null} Seconds before lost health starts to drain, or null while none shows. */
  #hold = null;

  /** @type {number} How far the front leans. */
  #tilt = 0;

  /** @type {number} How fast the lean changes. */
  #swing = 0;

  /** @type {number} How rough the front is, from 0 to 1. */
  #energy = 0;

  /** @type {number} Brightness of the last hit, from 1 down to 0. */
  #flash = 0;

  /** @type {number} Pixels the inside of the liquid has drifted. */
  #flow = 0;

  /** @type {number} Seconds the liquid has been running. */
  #time = 0;

  /** @type {{x: number, y: number, vx: number, vy: number, size: number}[]} Drops in flight, in pixels. */
  #drops = [];

  /**
   * Draw into a bar's track. The track's left padding is the part the portrait covers.
   * @param {HTMLElement} track The track.
   * @param {object} fill What to show.
   * @param {number} fill.low Lowest level, in percent.
   * @param {number} fill.high Highest level, in percent.
   * @param {string} fill.color Liquid color.
   * @param {boolean} fill.reset Jump to the level instead of flowing to it.
   */
  attach(track, { low, high, color, reset }) {
    this.#app ??= this.#create();
    track.prepend(this.#app.view);
    this.#app.resizeTo = track;
    this.#app.resize();
    this.#start = parseFloat(getComputedStyle(track).paddingLeft);
    const before = this.#range;
    this.#range = { low: low / 100, high: high / 100 };
    this.#mesh.shader.uniforms.uColor = new PIXI.Color(color).toRgbArray();
    const still = reducedMotion();
    if (reset || still) this.#settle();
    else if (low + high < (before.low + before.high) * 100 - 0.01) this.#hold = 0.45;
    if (still) {
      this.#app.stop();
      this.#draw();
      this.#app.render();
    } else this.#app.start();
  }

  /** Stop drawing while the bar is closed. */
  detach() {
    this.#app?.stop();
  }

  /** Jolt the liquid and throw drops off its front, as a hit does. */
  splash() {
    if (!this.#app?.ticker.started) return;
    const { height } = this.#app.screen;
    this.#energy = 1;
    this.#flash = 1;
    this.#swing += 9;
    const x = this.#toPixels(this.#level);
    this.#drops = Array.from({ length: LIQUID_DROPS }, () => ({
      x: x - height * 0.2,
      y: height * (0.3 + Math.random() * 0.5),
      vx: height * (2 + Math.random() * 7),
      vy: height * (Math.random() * 4 - 0.5),
      size: height * (0.06 + Math.random() * 0.1)
    }));
  }

  /** Rest at the middle of the range. */
  #settle() {
    this.#level = this.#trail = (this.#range.low + this.#range.high) / 2;
    this.#velocity = this.#tilt = this.#swing = this.#energy = this.#flash = 0;
    this.#hold = null;
    this.#drops = [];
  }

  /**
   * Make the canvas and the quad that fills it.
   * @returns {PIXI.Application} The canvas.
   */
  #create() {
    const app = new PIXI.Application({ backgroundAlpha: 0, antialias: false, autoDensity: true, autoStart: false, resolution: Math.max(window.devicePixelRatio, 2), width: 16, height: 16 });
    const geometry = new PIXI.Geometry().addAttribute('aVertexPosition', [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
    const uniforms = { uSize: [1, 1], uColor: [1, 0, 0], uTime: 0, uFlow: 0, uFront: 0, uTrail: 0, uReach: 0, uTilt: 0, uEnergy: 0, uFlash: 0, uFade: 0, uDrops: new Float32Array(LIQUID_DROPS * 3) };
    this.#mesh = app.stage.addChild(new PIXI.Mesh(geometry, PIXI.Shader.from(LIQUID_VERTEX, LIQUID_FRAGMENT, uniforms)));
    app.ticker.add(() => this.#tick(Math.min(app.ticker.elapsedMS / 1000, 0.04)));
    return app;
  }

  /**
   * Where a level lies, out of sight at 0 and past the end at 1 so the front never shows there.
   * @param {number} level Share of the bar.
   * @returns {number} Pixels from the left of the canvas.
   */
  #toPixels(level) {
    const { width, height } = this.#app.screen;
    const empty = Math.clamp(1 - level / 0.02, 0, 1);
    const full = Math.clamp((level - 0.99) / 0.01, 0, 1);
    return this.#start * (1 - empty) + level * (width - this.#start) + height * 1.5 * (full - empty);
  }

  /**
   * Move the liquid one frame.
   * @param {number} elapsed Seconds since the last frame.
   */
  #tick(elapsed) {
    this.#time += elapsed;
    const { width, height } = this.#app.screen;
    const { low, high } = this.#range;
    const reach = (high - low) / 2;
    const target = (low + high) / 2 + reach * (0.75 * Math.sin(this.#time * 0.9) + 0.2 * Math.sin(this.#time * 2.1 + 1));
    const push = (target - this.#level) * 70 - this.#velocity * 10;
    this.#velocity += push * elapsed;
    this.#level = Math.clamp(this.#level + this.#velocity * elapsed, 0, 1);

    const roll = reach ? -0.7 * Math.cos(this.#time * 0.9) + 0.25 * Math.sin(this.#time * 3.3) : 0.12 * Math.sin(this.#time * 1.6);
    this.#swing += ((roll - this.#tilt) * 110 - this.#swing * 5 - Math.clamp(push, -25, 25) * 3) * elapsed;
    this.#tilt = Math.clamp(this.#tilt + this.#swing * elapsed, -1.5, 1.5);

    if (this.#hold === null) this.#trail = this.#level;
    else {
      this.#hold -= elapsed;
      if (this.#hold < 0) this.#trail += (this.#level - this.#trail) * (1 - Math.exp(-elapsed * 6));
      if (this.#hold < 0 && this.#trail - this.#level < 0.003) this.#hold = null;
    }

    this.#energy = Math.max(this.#energy - elapsed * 0.6, reach ? 0.45 : 0.2);
    this.#flash = Math.max(this.#flash - elapsed * 2.5, 0);
    this.#flow += (height * 0.5 + this.#velocity * width * 0.6) * elapsed;
    for (const drop of this.#drops) {
      drop.vy -= height * 16 * elapsed;
      drop.x += drop.vx * elapsed;
      drop.y += drop.vy * elapsed;
      if (drop.y < drop.size) {
        drop.y = drop.size;
        drop.vx *= 1 - elapsed * 8;
        drop.size -= height * 0.2 * elapsed;
      }
    }
    this.#drops = this.#drops.filter((drop) => drop.size > 0);
    this.#draw();
  }

  /** Hand the current state to the shader. */
  #draw() {
    const { screen } = this.#app;
    const { uniforms } = this.#mesh.shader;
    this.#mesh.scale.set(screen.width, screen.height);
    uniforms.uDrops.fill(0);
    this.#drops.forEach(({ x, y, size }, index) => uniforms.uDrops.set([x, y, size], index * 3));
    Object.assign(uniforms, {
      uSize: [screen.width, screen.height],
      uTime: this.#time % 1000,
      uFlow: this.#flow,
      uFront: this.#toPixels(this.#level),
      uTrail: this.#toPixels(Math.max(this.#trail, this.#level)),
      uReach: this.#range.high > this.#range.low ? this.#toPixels(this.#range.high) + screen.height * 0.75 : -screen.height * 2,
      uTilt: this.#tilt,
      uEnergy: this.#energy,
      uFlash: this.#flash,
      uFade: this.#hold === null ? 0 : 0.85
    });
  }
}
