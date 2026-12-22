import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { announce, playSound } from '../../utils/announce.mjs';
import { isBoss, registerBossEntries } from '../../utils/boss.mjs';
import { messageDice } from '../../utils/dice.mjs';
import { reducedMotion } from '../../utils/effects.mjs';
import { displayName } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { isAlly } from '../../utils/sides.mjs';
import { Requests } from '../roll-bar/requests.mjs';
import { FONT, GAGS } from './moment-gags.mjs';

/** @type {number} Most backing pixels per screen pixel, so large high-density screens stay smooth. */
const MAX_DENSITY = 1.5;

/** @type {number} Size of the cartoons, where 1 fills the screen height. */
const SCALE = 0.7;

/** @type {number} Share of the room left over by the smaller size that goes above a cartoon. */
const ANCHOR = 0.6;

/** @type {Object<string, {title: string, sound: string}>} Description and GM sound of a natural 20 (`high`) and a natural 1 (`low`). */
const KINDS = {
  high: { title: 'ROLLCALL.Moments.Nat20', sound: MODULE.SETTINGS.SOUND_NAT20 },
  low: { title: 'ROLLCALL.Moments.Nat1', sound: MODULE.SETTINGS.SOUND_NAT1 }
};

/** @type {Object<string, Function>} Whether a combatant's rolls count, by Whose Rolls choice. */
const ROLLERS = {
  none: () => false,
  pcs: (combatant) => combatant.hasPlayerOwner,
  allies: (combatant) => isAlly(combatant),
  bosses: (combatant) => combatant.hasPlayerOwner || isBoss(combatant),
  everyone: () => true
};

/** A cartoon for natural 20s and 1s rolled during an encounter, on every device that may see the roll. */
export class BigMoments {
  /** @type {Map<string, Set<string>>} Names on each kind's waiting or showing cartoon. */
  static #names = new Map();

  /** @type {Object<string, string>} Id of the last cartoon of each kind. */
  static #last = {};

  /** @type {Promise|null} Settles when the lettering is loaded. */
  static #font = null;

  /** Watch chat rolls and request card rolls while the setting is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.BIG_MOMENTS)) return;
    registerBossEntries();
    Hooks.on('createChatMessage', BigMoments.#onMessage);
    Hooks.on(MODULE.HOOKS.REQUEST_ROLLED, (message, row) => {
      if (!row.natural || row.repeat || row.type === 'initiative' || !BigMoments.#active() || !Requests.seesTotal(Requests.data(message), row.tokenId)) return;
      const use = ['death', 'recovery'].includes(row.type) ? 'death' : row.type.startsWith('save') ? 'save' : 'check';
      const combatant = game.combat.combatants.find(({ tokenId }) => tokenId === row.tokenId);
      BigMoments.#play(row.natural, { use, combatant, actor: fromUuidSync(row.actorUuid), seed: `${message.id}${row.tokenId}` });
    });
  }

  /**
   * Whether effects play on this device right now. A tab in the background would play them late.
   * @returns {boolean} Whether they do.
   */
  static #active() {
    return !!game.combat?.started && !document.hidden && game.settings.get(MODULE.ID, MODULE.SETTINGS.BIG_MOMENTS_ON_DEVICE);
  }

  /**
   * Play for a qualifying roll this user can read, once its 3D dice settle.
   * @param {ChatMessage} message The new message.
   */
  static async #onMessage(message) {
    if (!message.isRoll || !message.isContentVisible || !BigMoments.#active()) return;
    const kind = getAdapter().d20Moment(message);
    if (!kind) return;
    if (!(await messageDice(message))) return;
    const actor = message.speakerActor;
    const { combatants } = game.combat ?? { combatants: [] };
    const combatant = combatants.find(({ tokenId }) => tokenId && tokenId === message.speaker.token) ?? combatants.find((other) => actor && other.actor === actor);
    BigMoments.#play(kind, { use: getAdapter().d20Use(message), combatant, actor, seed: message.id });
  }

  /**
   * Play a cartoon if the roll qualifies, or add the roller to the one of its kind already up or waiting.
   * @param {string} kind `high` or `low`.
   * @param {object} roll The roll.
   * @param {string} roll.use `attack`, `death`, `save` or `check`.
   * @param {Combatant} [roll.combatant] Who rolled, when they are in the encounter.
   * @param {Actor} [roll.actor] Who rolled.
   * @param {string} roll.seed Same on every client, so everyone gets the same cartoon.
   * @returns {Promise<void>} Settles when it is over.
   */
  static async #play(kind, { use, combatant, actor, seed }) {
    const setting = (key) => game.settings.get(MODULE.ID, key);
    if (!setting(MODULE.SETTINGS.BIG_MOMENTS_ROLLS).has(use)) return;
    const roller = combatant ?? (actor?.hasPlayerOwner ? actor : null);
    if (!roller || (combatant && !combatant.visible) || !ROLLERS[setting(MODULE.SETTINGS.BIG_MOMENTS_WHO)](roller)) return;
    const name = combatant ? displayName(game.user, combatant) : actor.name;
    const waiting = BigMoments.#names.get(kind);
    if (waiting) {
      waiting.add(name);
      const label = document.querySelector(`.rc-announce [data-kind="${kind}"] .rc-gag-name`);
      if (label) label.textContent = [...waiting].join(', ');
      return;
    }
    const gag = BigMoments.#pick(kind, seed);
    const names = new Set([name]);
    BigMoments.#names.set(kind, names);
    const onShow = (overlay) => {
      overlay.querySelector('.rc-gag').dataset.kind = kind;
      overlay.querySelector('.rc-gag-name').textContent = [...names].join(', ');
      BigMoments.#run(gag, overlay).catch((error) => {
        ATLAS.log(1, 'Natural roll cartoon failed:', error);
        overlay.remove();
      });
    };
    await announce({ variant: 'gag', title: _loc(KINDS[kind].title), glow: false, wait: true, persist: true, onShow }).finally(() => BigMoments.#names.delete(kind));
  }

  /**
   * The cartoon for a roll, never the same one twice in a row.
   * @param {string} kind `high` or `low`.
   * @param {string} seed Picks the same one on every client.
   * @returns {object} The cartoon.
   */
  static #pick(kind, seed) {
    const pool = GAGS.filter((gag) => gag.kind === kind);
    const start = [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 1000003, 7) % pool.length;
    const gag = pool[start].id === BigMoments.#last[kind] ? pool[(start + 1) % pool.length] : pool[start];
    BigMoments.#last[kind] = gag.id;
    return gag;
  }

  /**
   * Draw a cartoon with its sounds, then remove the overlay.
   * @param {object} gag The cartoon.
   * @param {HTMLElement} overlay The announcement overlay.
   */
  static async #run(gag, overlay) {
    const label = overlay.querySelector('.rc-gag-name');
    label.hidden = true;
    const sounds = await BigMoments.#load(gag);
    const canvas = overlay.querySelector('canvas');
    const density = Math.min(window.devicePixelRatio, MAX_DENSITY);
    const [width, height] = [window.innerWidth, window.innerHeight];
    Object.assign(canvas, { width: width * density, height: height * density });
    const context = canvas.getContext('2d');
    const parts = gag.init(width / SCALE, height);
    const still = reducedMotion();
    const paint = (time, opacity) => {
      canvas.style.opacity = opacity;
      context.setTransform(density, 0, 0, density, 0, 0);
      context.clearRect(0, 0, width, height);
      context.translate(0, height * (1 - SCALE) * (gag.anchor ?? ANCHOR));
      context.scale(SCALE, SCALE);
      context.globalAlpha = 1;
      gag.draw(context, width / SCALE, height, time, parts);
    };
    for (const share of [0.25, 0.5, 0.75]) {
      paint(gag.length * share, 0.004);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const start = performance.now();
    label.hidden = false;
    setTimeout(() => overlay.remove(), gag.length * 1000);
    const frame = (now) => {
      if (!overlay.isConnected) {
        if (performance.now() - start < gag.length * 1000) sounds.forEach(({ sound }) => sound?.stop());
        return;
      }
      const time = Math.clamp((now - start) / 1000, 0, gag.length);
      for (const cue of sounds) {
        if (cue.played || time < cue.at) continue;
        cue.played = true;
        cue.play();
      }
      const fade = Math.clamp((gag.length - time) / 0.3, 0, 1);
      label.style.opacity = Math.min(fade, Math.clamp((time - 0.45) / 0.25, 0, 1));
      paint(still ? gag.length * 0.6 : time, fade);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /**
   * Load the lettering and a cartoon's sounds.
   * @param {object} gag The cartoon.
   * @returns {Promise<{at: number, play: Function, sound: foundry.audio.Sound|undefined}[]>} What to play, and when.
   */
  static async #load(gag) {
    BigMoments.#font ??= new FontFace(FONT, `url("${MODULE.ASSETS}/fonts/LilitaOne-Regular.ttf")`)
      .load()
      .then((font) => document.fonts.add(font))
      .catch(() => (BigMoments.#font = null));
    const cues = game.audio.locked ? [] : BigMoments.#cues(gag);
    await Promise.all([BigMoments.#font, ...cues.map(({ sound }) => sound?.load())]);
    return cues;
  }

  /**
   * What to play for a cartoon: the GM's own sound when one is set, else its own sounds.
   * @param {object} gag The cartoon.
   * @param {string} gag.kind `high` or `low`.
   * @param {object[]} gag.cues Its small sounds.
   * @param {object} gag.main Its main sound and when it plays.
   * @returns {{at: number, play: Function, sound: foundry.audio.Sound|undefined}[]} What to play, and when.
   */
  static #cues({ kind, cues, main }) {
    const key = KINDS[kind].sound;
    if (game.settings.get(MODULE.ID, MODULE.SETTINGS.SOUND_FILES)[key]?.length) return [{ at: main.at[0], play: () => playSound(key) }];
    return [...cues, ...main.at.map((at) => ({ at, sound: main.sound, gain: 1, vary: main.vary }))].map(({ at, sound: file, gain, vary }) => {
      const sound = game.audio.create({ src: `${MODULE.ASSETS}/sounds/${file}.ogg`, context: game.audio.interface, singleton: false });
      const play = async () => {
        await sound.play({ volume: gain });
        if (vary) sound.sourceNode.playbackRate.value = 0.85 + Math.random() * 0.35;
      };
      return { at, sound, play };
    });
  }
}
