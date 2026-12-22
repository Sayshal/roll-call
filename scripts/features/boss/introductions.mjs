import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { announce, playSound } from '../../utils/announce.mjs';
import { isBoss, registerBossEntries } from '../../utils/boss.mjs';
import { combatantArt } from '../../utils/card-data.mjs';
import { combatantFor, isEvent } from '../../utils/combat.mjs';
import { holdName, maskedName, playersSee, releaseName } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';

/** Introduce unknown combatants with a card when their turn starts. */
export class Introductions {
  /** @type {number} Milliseconds until the card flips. Matches announce.css. */
  static #FLIP = 1960;

  /** @type {Set<Combatant>} Combatants introduced in one update, waiting for their cards. */
  static #introduced = new Set();

  /** Add the menu entries and watch reveals while the setting is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.PRIVACY)) return;
    Hooks.on('getCombatTrackerContextOptions', Introductions.#addEntries);
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.INTRODUCTIONS)) return;
    registerBossEntries();
    const { NAMED, MASK_NUMBER, EVENT, INTRODUCE } = MODULE.FLAGS;
    Hooks.on('preUpdateCombatant', (combatant, changes) => {
      const flags = combatant.flags[MODULE.ID] ?? {};
      const known = combatant.hasPlayerOwner || flags[NAMED] || flags[MASK_NUMBER] || flags[EVENT] || flags[INTRODUCE] !== undefined;
      const who = game.settings.get(MODULE.ID, MODULE.SETTINGS.INTRODUCE_WHO);
      const covered = who === 'bosses' ? isBoss(combatant) : who !== 'none';
      if (covered && changes.hidden === false && combatant.hidden && combatant.combat.started && !known) foundry.utils.setProperty(changes, `flags.${MODULE.ID}.${INTRODUCE}`, true);
    });
    const play = foundry.utils.debounce(Introductions.#play, 50);
    Hooks.on('updateCombatant', (combatant, changes, options) => {
      if (options.rollCallIntroduce) {
        Introductions.#introduced.add(combatant);
        holdName(combatant);
        play();
      } else if (changes.hidden === false && ATLAS.isPrimaryGM) Introductions.#introduceActive(combatant.combat);
    });
    Hooks.once('ready', Introductions.#resume);
    Hooks.on(MODULE.HOOKS.NAME_SHOWN, () => ui.combat.render());
    Hooks.on('updateCombat', (combat, changes) => {
      if (ATLAS.isPrimaryGM && ('turn' in changes || 'round' in changes)) Introductions.#introduceActive(combat);
    });
  }

  /**
   * Whether a combatant is introduced when its turn starts.
   * @param {Combatant} combatant The combatant.
   * @returns {boolean} Whether it is.
   */
  static #isDue(combatant) {
    const flags = combatant.flags[MODULE.ID] ?? {};
    if (flags[MODULE.FLAGS.NAMED]) return false;
    const asked = flags[MODULE.FLAGS.INTRODUCE];
    if (asked !== undefined) return asked === true;
    if (combatant.hidden || combatant.isDefeated || combatant.hasPlayerOwner || flags[MODULE.FLAGS.EVENT]) return false;
    const who = game.settings.get(MODULE.ID, MODULE.SETTINGS.INTRODUCE_WHO);
    return (who === 'unknown' || (who === 'bosses' && isBoss(combatant))) && !playersSee(combatant, 'name');
  }

  /**
   * Append the GM's name and introduction entries.
   * @param {foundry.applications.sidebar.tabs.CombatTracker} tracker The core tracker.
   * @param {object[]} entries Context menu entries.
   */
  static #addEntries(tracker, entries) {
    const named = (combatant) => !!combatant.getFlag(MODULE.ID, MODULE.FLAGS.NAMED);
    const setNamed = (value) => (combatant) => combatant.setFlag(MODULE.ID, MODULE.FLAGS.NAMED, value);
    const entry = (label, icon, shows, run) => ({
      label,
      icon: `fa-solid ${icon}`,
      visible: (target) => {
        const combatant = combatantFor(target, tracker.viewed);
        return game.user.isGM && !!combatant && !combatant.hasPlayerOwner && !isEvent(combatant) && shows(combatant);
      },
      onClick: (_event, target) => run(combatantFor(target, tracker.viewed))
    });
    if (game.settings.get(MODULE.ID, MODULE.SETTINGS.INTRODUCTIONS)) {
      const canIntroduce = (combatant) => !Introductions.#isDue(combatant) && !playersSee(combatant, 'name');
      entries.push(
        entry('ROLLCALL.Introduce.Action', 'fa-masks-theater', canIntroduce, (combatant) => Introductions.#plan(Introductions.#group(combatant, canIntroduce))),
        entry('ROLLCALL.Introduce.Cancel', 'fa-ban', Introductions.#isDue, (combatant) => Introductions.#setFlag(Introductions.#group(combatant, Introductions.#isDue), MODULE.FLAGS.INTRODUCE, false))
      );
    }
    entries.push(
      entry('ROLLCALL.Introduce.RevealName', 'fa-signature', (combatant) => !named(combatant) && !playersSee(combatant, 'name'), setNamed(true)),
      entry('ROLLCALL.Introduce.HideName', 'fa-user-secret', named, setNamed(false))
    );
  }

  /**
   * A combatant and the matching members of its group.
   * @param {Combatant} combatant The combatant.
   * @param {Function} matches Whether another member belongs.
   * @returns {Combatant[]} Members to introduce together.
   */
  static #group(combatant, matches) {
    const adapter = getAdapter();
    const key = adapter.groupKey(combatant);
    return key ? combatant.combat.combatants.filter((other) => other === combatant || (adapter.groupKey(other) === key && matches(other))) : [combatant];
  }

  /**
   * Set a flag on combatants of one combat.
   * @param {Combatant[]} combatants The combatants.
   * @param {string} flag Flag key.
   * @param {boolean} value The value.
   * @returns {Promise<Combatant[]>} The updated combatants.
   */
  static #setFlag(combatants, flag, value) {
    return combatants[0].combat.updateEmbeddedDocuments(
      'Combatant',
      combatants.map(({ id }) => ({ _id: id, [`flags.${MODULE.ID}.${flag}`]: value }))
    );
  }

  /**
   * Plan introductions, starting at once for combatants whose turn it already is.
   * @param {Combatant[]} combatants Combatants of one combat.
   */
  static async #plan(combatants) {
    await Introductions.#setFlag(combatants, MODULE.FLAGS.INTRODUCE, true);
    await Introductions.#introduceActive(combatants[0].combat);
    const waiting = combatants.filter(Introductions.#isDue);
    if (waiting.length) {
      const names = game.i18n.getListFormatter().format([...new Set(waiting.map(({ name }) => name))]);
      ui.notifications.info('ROLLCALL.Introduce.Planned', { format: { names } });
    }
  }

  /**
   * Introduce the combatant whose turn it is, with its group, if they are due.
   * @param {Combat} combat The combat.
   */
  static async #introduceActive(combat) {
    if (!combat.started || !combat.combatant) return;
    const due = Introductions.#group(combat.combatant, Introductions.#isDue).filter(Introductions.#isDue);
    if (due.length) await Introductions.#introduce(due);
  }

  /**
   * Show combatants, play their cards and reveal their names.
   * @param {Combatant[]} combatants Combatants of one combat.
   */
  static async #introduce(combatants) {
    const { combat } = combatants[0];
    const updates = combatants.map(({ id }) => ({ _id: id, hidden: false, [`flags.${MODULE.ID}.${MODULE.FLAGS.INTRODUCE}`]: 'playing' }));
    await combat.updateEmbeddedDocuments('Combatant', updates, { rollCallIntroduce: true });
    await new Promise((resolve) => setTimeout(resolve, Introductions.#FLIP));
    const present = combatants.filter(({ id }) => combat.combatants.has(id));
    if (!present.length || !game.combats.has(combat.id)) return;
    await Introductions.#finish(present);
  }

  /**
   * Make introduced combatants' names known and end their introduction.
   * @param {Combatant[]} combatants Combatants of one combat.
   * @returns {Promise<Combatant[]>} The updated combatants.
   */
  static #finish(combatants) {
    const flags = { [MODULE.FLAGS.NAMED]: true, [MODULE.FLAGS.INTRODUCE]: false };
    return combatants[0].combat.updateEmbeddedDocuments(
      'Combatant',
      combatants.map(({ id }) => ({ _id: id, flags: { [MODULE.ID]: flags } }))
    );
  }

  /** Finish introductions a reload cut short. */
  static #resume() {
    if (!game.user.isGM) return;
    for (const combat of game.combats) {
      const playing = combat.combatants.filter((combatant) => combatant.getFlag(MODULE.ID, MODULE.FLAGS.INTRODUCE) === 'playing');
      if (playing.length) Introductions.#finish(playing);
    }
  }

  /** Play one card per name introduced just now. */
  static #play() {
    const groups = Map.groupBy([...Introductions.#introduced], (combatant) => combatant.name);
    Introductions.#introduced.clear();
    for (const members of groups.values()) {
      const [combatant, ...others] = members;
      const release = () => members.forEach(releaseName);
      if (!combatant.visible) {
        release();
        continue;
      }
      const chips = others.length ? [`×${others.length + 1}`] : [];
      announce({
        variant: 'intro',
        title: _loc('ROLLCALL.Introduce.Subtitle'),
        name: combatant.name,
        mask: maskedName(combatant),
        chips,
        img: combatantArt(combatant),
        glow: false,
        wait: true,
        stale: () => combatant.hidden || !game.combats.get(combatant.combat.id)?.combatants.has(combatant.id),
        onShow: (overlay) => {
          setTimeout(release, Introductions.#FLIP);
          overlay.querySelector('.rc-deal-flip').addEventListener('animationstart', (event) => event.target === event.currentTarget && playSound(MODULE.SETTINGS.SOUND_INTRODUCTION));
        }
      }).finally(release);
    }
  }
}
