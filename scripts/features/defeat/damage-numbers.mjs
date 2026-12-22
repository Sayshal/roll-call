import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { fightingCombatants } from '../../utils/combat.mjs';
import { registerHealthWatcher } from '../../utils/health.mjs';
import { canSee } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { themeColor } from '../../utils/theme.mjs';

/** @type {Object<string, string>} Theme colour of each kind of number. */
const COLORS = { critical: '--roll-call-secondary', damage: '--roll-call-danger', healing: '--roll-call-ok', temp: '--roll-call-temp' };

/** @type {number} How much larger a critical hit's text is. */
const CRIT_SCALE = 1.35;

/** Floating damage and healing numbers during an encounter. */
export class DamageNumbers {
  /** Draw and filter numbers, when the setting is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.CANVAS_AIDS) || game.settings.get(MODULE.ID, MODULE.SETTINGS.DAMAGE_NUMBERS) === 'off') return;
    registerHealthWatcher();
    Hooks.once('ready', () => getAdapter().filterDamageNumbers((actor) => DamageNumbers.#draws(actor)));
    Hooks.on(MODULE.HOOKS.HEALTH_CHANGE, DamageNumbers.#onHealthChange);
  }

  /**
   * What this user sees when an actor's health changes.
   * @param {Actor} actor The actor.
   * @returns {string|null} `number`, `word`, `none`, or null outside a started combat.
   */
  static #shows(actor) {
    const [combatant] = fightingCombatants(actor);
    if (!combatant) return null;
    if (!combatant.visible || getAdapter().hidesDamage(actor)) return 'none';
    return canSee(game.user, combatant, 'health') ? 'number' : 'word';
  }

  /**
   * Whether Roll Call replaces the system's number for an actor.
   * @param {Actor} actor The actor.
   * @returns {boolean} Whether the system's number is held back.
   */
  static #draws(actor) {
    const shows = DamageNumbers.#shows(actor);
    if (!shows) return false;
    return shows !== 'number' || !getAdapter().provides.damageNumbers || game.settings.get(MODULE.ID, MODULE.SETTINGS.DAMAGE_NUMBERS) === 'rollcall';
  }

  /**
   * Float a number or word over each of the actor's visible tokens.
   * @param {Actor} actor The actor.
   * @param {{delta: number, tempDelta: number, after: {max: number}, critical: boolean}} change The health change.
   */
  static #onHealthChange(actor, { delta, tempDelta, after, critical }) {
    if (!canvas.ready || !DamageNumbers.#draws(actor)) return;
    const shows = DamageNumbers.#shows(actor);
    if (shows === 'none') return;
    const struck = delta < 0 ? 'damage' : !delta && tempDelta < 0 ? 'temp' : null;
    const line = (kind, amount) => {
      const crit = critical && kind === struck;
      return { kind, crit, text: `${amount.signedString()}${crit ? '!' : ''}`, share: Math.abs(amount) / (after.max || 1) };
    };
    const lines = [];
    if (shows === 'number') {
      if (delta) lines.push(line(delta < 0 ? 'damage' : 'healing', delta));
      if (tempDelta) lines.push(line('temp', tempDelta));
    } else if (struck) lines.push({ kind: 'damage', text: _loc(critical ? 'ROLLCALL.Numbers.CriticalHit' : 'ROLLCALL.Numbers.Hit'), crit: critical, share: 0.25 });
    else if (delta > 0) lines.push({ kind: 'healing', text: _loc('ROLLCALL.Numbers.Healed'), crit: false, share: 0.25 });
    for (const token of actor.getActiveTokens(true)) if (token.isVisible && !token.document.isSecret) lines.forEach((entry, index) => DamageNumbers.#float(token, entry, index));
  }

  /**
   * Float one line of text off a token: damage falls, healing and temporary health rise.
   * @param {Token} token The token.
   * @param {{kind: string, text: string, share: number, crit: boolean}} line What to show.
   * @param {number} index Place in the stack.
   */
  static #float(token, { kind, text, share, crit }, index) {
    const { BOTTOM, TOP, CENTER } = CONST.TEXT_ANCHOR_POINTS;
    const scale = (crit ? CRIT_SCALE : 1) / canvas.stage.scale.x;
    canvas.interface.createScrollingText(token.center, text, {
      anchor: CENTER,
      direction: kind === 'damage' ? BOTTOM : TOP,
      distance: token.h * (1 + index * 0.4),
      duration: 2200,
      jitter: 0.25,
      fill: themeColor(crit ? COLORS.critical : COLORS[kind]),
      fontSize: (25 + 29 * Math.min(1, share)) * scale,
      fontWeight: '900',
      stroke: '#000000',
      strokeThickness: 5 * scale
    });
  }
}
