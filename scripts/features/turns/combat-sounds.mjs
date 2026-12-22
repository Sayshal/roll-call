import { MODULE } from '../../constants.mjs';
import { playSound } from '../../utils/announce.mjs';
import { playCombatSound } from '../../utils/core-actions.mjs';
import { onSettingChange, suiteEnabled } from '../../utils/settings.mjs';

/** Theme key Roll Call adds to core's combat sound themes. */
const THEME = 'rollCall';

/** @type {Object<string, string>} Core combat cue names by the setting that holds each cue's file. */
const CUES = {
  [MODULE.SETTINGS.SOUND_YOUR_TURN]: 'yourTurn',
  [MODULE.SETTINGS.SOUND_NEXT_UP]: 'nextUp',
  [MODULE.SETTINGS.SOUND_START_ENCOUNTER]: 'startEncounter'
};

/** Sound settings whose path may hold a wildcard. */
const SOUNDS = [
  ...Object.keys(CUES),
  MODULE.SETTINGS.SOUND_ROUND,
  MODULE.SETTINGS.SOUND_REQUEST,
  MODULE.SETTINGS.SOUND_BOSS_DEFEATED,
  MODULE.SETTINGS.SOUND_INTRODUCTION,
  MODULE.SETTINGS.SOUND_NAT20,
  MODULE.SETTINGS.SOUND_NAT1,
  MODULE.SETTINGS.SOUND_VICTORY
];

/** The GM's combat cue files as a core combat theme, plus a round sound on every device. */
export class CombatSounds {
  /** @type {Set<string>} Combats this client began, where core already played the start cue. */
  static #started = new Set();

  /** Build the theme and hook round changes. */
  static register() {
    Hooks.once('ready', () => {
      if (!game.user.isGM) return;
      CombatSounds.#resolve();
      onSettingChange(SOUNDS, CombatSounds.#resolve);
    });
    if (!suiteEnabled(MODULE.SUITES.REMINDERS)) return;
    Hooks.once('ready', CombatSounds.#syncTheme);
    onSettingChange([MODULE.SETTINGS.SOUND_FILES], CombatSounds.#syncTheme);
    Hooks.on('combatStart', (combat) => CombatSounds.#started.add(combat.id));
    Hooks.on('combatTurnChange', CombatSounds.#onTurnChange);
  }

  /** Expand each sound path, wildcards included, into file lists. GM only. */
  static async #resolve() {
    const files = {};
    for (const key of SOUNDS) {
      const path = game.settings.get(MODULE.ID, key);
      files[key] = path?.includes('*') ? await CombatSounds.#browse(path) : [path].filter(Boolean);
    }
    if (!foundry.utils.equals(files, game.settings.get(MODULE.ID, MODULE.SETTINGS.SOUND_FILES))) await game.settings.set(MODULE.ID, MODULE.SETTINGS.SOUND_FILES, files);
  }

  /**
   * Files matching a wildcard path, looked up in user data first and then in core's public folder.
   * @param {string} path Wildcard path.
   * @returns {Promise<string[]>} Matching files.
   */
  static async #browse(path) {
    for (const source of ['data', 'public']) {
      const result = await CONFIG.ux.FilePicker.browse(source, path, { wildcard: true }).catch(() => null);
      if (result?.files.length) return result.files;
    }
    return [];
  }

  /** Add, update or remove the Roll Call theme from the resolved sound files. */
  static #syncTheme() {
    const files = game.settings.get(MODULE.ID, MODULE.SETTINGS.SOUND_FILES);
    const theme = { label: 'ROLLCALL.Sounds.Theme' };
    for (const [key, cue] of Object.entries(CUES)) if (files[key]?.length) theme[cue] = files[key];
    if (Object.keys(theme).length > 1) CONFIG.Combat.sounds[THEME] = theme;
    else delete CONFIG.Combat.sounds[THEME];
  }

  /**
   * Play the start cue and the round sound.
   * @param {Combat} combat The combat whose turn changed.
   * @param {{round: number}} prior The previous round and turn.
   * @param {{round: number}} current The new round and turn.
   */
  static #onTurnChange(combat, prior, current) {
    if (!combat.active || !combat.started || current.round <= prior.round) return;
    if (prior.round < 1) {
      if (!CombatSounds.#started.delete(combat.id)) playCombatSound(combat, 'startEncounter');
      return;
    }
    playSound(MODULE.SETTINGS.SOUND_ROUND);
  }
}
