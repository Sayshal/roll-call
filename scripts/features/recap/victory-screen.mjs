import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { announced, holdAnnouncements, playSound } from '../../utils/announce.mjs';
import { combatantArt, healthBar } from '../../utils/card-data.mjs';
import { combatClock } from '../../utils/clock.mjs';
import { isDown } from '../../utils/combat.mjs';
import { randomBetween, reducedMotion } from '../../utils/effects.mjs';
import { canSee, displayName } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { isAlly, partyWon } from '../../utils/sides.mjs';
import { themeColor } from '../../utils/theme.mjs';
import { lengthLabel } from './recap.mjs';

const { ApplicationV2, DialogV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** @type {{count: number, colors: string[], speed: number[], gravity: number, size: number[], life: number[]}} The confetti. */
const CONFETTI = {
  count: 220,
  colors: ['--roll-call-accent', '--roll-call-secondary', '--roll-call-fg-bright', '--roll-call-ok'],
  speed: [0.2, 1.5],
  gravity: 0.35,
  size: [5, 13],
  life: [2, 4]
};

/**
 * Burst confetti from the middle of the screen.
 * @returns {HTMLCanvasElement|undefined} The canvas; removing it ends the burst.
 */
function burst() {
  if (reducedMotion()) return;
  const { count, colors, speed, gravity, size, life } = CONFETTI;
  const canvas = document.createElement('canvas');
  canvas.className = 'rc-particles';
  const width = (canvas.width = window.innerWidth);
  const height = (canvas.height = window.innerHeight);
  document.body.append(canvas);
  const context = canvas.getContext('2d');
  const palette = colors.map(themeColor);
  const particles = Array.from({ length: count }, (_, index) => {
    const angle = Math.random() * Math.PI * 2;
    const velocity = randomBetween(...speed) * height;
    return {
      x: width / 2,
      y: height * 0.45,
      vx: Math.cos(angle) * velocity,
      vy: Math.sin(angle) * velocity - height * 0.25,
      size: randomBetween(...size),
      color: palette[index % palette.length],
      life: randomBetween(...life),
      angle,
      spin: (Math.random() - 0.5) * 12
    };
  });
  let last = performance.now();
  let age = 0;
  const frame = (now) => {
    if (!canvas.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    age += dt;
    context.clearRect(0, 0, width, height);
    const alive = particles.filter((particle) => particle.life > age);
    if (!alive.length) return canvas.remove();
    for (const particle of alive) {
      particle.vy += gravity * height * dt;
      particle.vx *= 1 - 1.4 * dt;
      particle.vy *= 1 - 0.8 * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.angle += particle.spin * dt;
      context.globalAlpha = Math.min(1, (particle.life - age) * 1.6);
      context.fillStyle = particle.color;
      context.save();
      context.translate(particle.x, particle.y);
      context.rotate(particle.angle);
      const flip = Math.cos(particle.angle * 2);
      context.fillRect(-particle.size / 2, (-particle.size / 4) * flip, particle.size, (particle.size / 2) * flip);
      context.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return canvas;
}

/** An encounter won, full screen for everyone, with the party's cards. */
export class VictoryScreen extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {number} Milliseconds the screen stays up, its fade at the end included. */
  static #DURATION = 8000;

  /** @type {{meta: string, combatId: string, party: object[]}|null} What is showing. */
  #result = null;

  /** @type {HTMLCanvasElement|undefined} The confetti. */
  #particles;

  /** @type {number|null} Timeout id of the close. */
  #timer = null;

  /** @type {Function|null} Lets held announcements through. */
  #release = null;

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    id: `${MODULE.ID}-victory`,
    classes: ['roll-call', 'rc-victory'],
    window: { frame: false, positioned: false },
    actions: { dismiss: VictoryScreen.#onDismiss }
  };

  /** @inheritdoc */
  static PARTS = { screen: { template: MODULE.TEMPLATES.VICTORY } };

  /**
   * Whether the screen is on.
   * @returns {boolean} Whether it is.
   */
  static get #enabled() {
    return suiteEnabled(MODULE.SUITES.ENCOUNTER) && game.settings.get(MODULE.ID, MODULE.SETTINGS.VICTORY_SCREEN);
  }

  /** Show the screen when an encounter ends with no enemy standing, or the GM declared a win. */
  static register() {
    if (!VictoryScreen.#enabled) return;
    const screen = new this();
    Hooks.on('deleteCombat', (combat, options) => combat.started && (options.rollCallVictory || partyWon(combat)) && screen.#show(combat));
    Hooks.on('updateCombat', (combat, changes) => changes.round === 1 && combat.started && screen.close());
  }

  /** Ask whether the party won when a GM ends an encounter early. */
  static patchEnd() {
    if (!VictoryScreen.#enabled) return;
    const proto = foundry.documents.Combat.prototype;
    const endCombat = proto.endCombat;
    proto.endCombat = async function () {
      const party = this.combatants.filter((combatant) => combatant.hasPlayerOwner && combatant.actor);
      if (!this.started || partyWon(this) || party.every(isDown)) return endCombat.call(this);
      const choice = await DialogV2.wait({
        window: { title: 'COMBAT.EndTitle', icon: 'fa-solid fa-flag-checkered' },
        classes: ['roll-call'],
        position: { width: 440 },
        content: `<p>${_loc('ROLLCALL.Victory.Prompt')}</p>`,
        buttons: [
          { action: 'cancel', label: 'ATLAS.Common.Cancel', icon: 'fa-solid fa-xmark', class: 'rc-btn' },
          { action: 'end', label: 'ROLLCALL.Victory.NoVictory', icon: 'fa-solid fa-flag-checkered', class: 'rc-btn' },
          { action: 'victory', label: 'ROLLCALL.Victory.Victory', icon: 'fa-solid fa-trophy', class: 'rc-btn-primary', default: true }
        ],
        modal: true,
        rejectClose: false
      });
      if (['victory', 'end'].includes(choice)) await this.delete({ rollCallVictory: choice === 'victory' });
      return this;
    };
  }

  /**
   * Show a victory on clients viewing its scene, after any notice still playing.
   * @param {Combat} combat The ended combat.
   */
  async #show(combat) {
    if (combat.scene && combat.scene !== canvas.scene) return;
    const party = combat.combatants
      .filter((combatant) => isAlly(combatant) && !combatant.hidden && !combatant.token?.hidden)
      .map((combatant) => {
        const health = canSee(game.user, combatant, 'health') ? healthBar(getAdapter().healthFraction(combatant.actor)) : null;
        return { name: displayName(game.user, combatant), img: combatantArt(combatant), health };
      });
    this.#result = { meta: lengthLabel(combat.round, combatClock(combat)?.total), combatId: combat.id, party };
    await announced();
    if (this.#result?.combatId !== combat.id) return;
    this.#release?.();
    this.#release = holdAnnouncements();
    await this.render({ force: true });
    this.#particles?.remove();
    this.#particles = burst();
    playSound(MODULE.SETTINGS.SOUND_VICTORY);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.close(), VictoryScreen.#DURATION);
  }

  /** @inheritdoc */
  async _prepareContext(_options) {
    const { meta, party } = this.#result;
    return { meta, party };
  }

  /** @inheritdoc */
  async close(options) {
    clearTimeout(this.#timer);
    this.#result = null;
    this.#particles?.remove();
    this.#release?.();
    return this.rendered ? super.close({ ...options, animate: false }) : this;
  }

  /**
   * Close the screen for this user.
   * @this {VictoryScreen}
   */
  static #onDismiss() {
    this.close();
  }
}
