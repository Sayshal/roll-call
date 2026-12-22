import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { formatClock } from '../../utils/clock.mjs';
import { isDown } from '../../utils/combat.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { isEnemy, partyWon } from '../../utils/sides.mjs';
import { buildRecap, RECAP_AWARDS, RECAP_STATS, registerStats } from './stats.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { createFontAwesomeIcon } = foundry.applications.fields;

/** @type {Object<string, string>} Font Awesome icon per award. */
const ICONS = {
  MostDamage: 'fa-hand-fist',
  MostKills: 'fa-skull',
  MostHealing: 'fa-heart',
  DamageSponge: 'fa-shield',
  MostCrits: 'fa-crosshairs',
  MostNat20: 'fa-dice-d20',
  MostNat1: 'fa-dice-one',
  SaveRecord: 'fa-shield-halved',
  QuickestTurns: 'fa-gauge-high',
  LongestTurns: 'fa-hourglass-half',
  HeaviestHit: 'fa-burst',
  BarelyStanding: 'fa-heart-crack',
  LastHit: 'fa-flag-checkered',
  FirstBlood: 'fa-droplet',
  NotDeadYet: 'fa-heart-pulse',
  Overkill: 'fa-bolt',
  Untouched: 'fa-feather',
  ClutchHeal: 'fa-hand-holding-medical',
  GiantSlayer: 'fa-dragon',
  GlassCannon: 'fa-explosion',
  DoubleDown: 'fa-skull-crossbones',
  Bodyguard: 'fa-user-shield',
  SpeedDemon: 'fa-stopwatch',
  SnakeEyes: 'fa-dice'
};

/**
 * A number as text in the user's language.
 * @param {number} value The number.
 * @returns {string} Text.
 */
function localNumber(value) {
  return value.toLocaleString(game.i18n.lang);
}

/**
 * A held award value as text.
 * @param {*} value Raw value.
 * @param {string} kind `number`, `time`, `hp`, `ratio` or `none`.
 * @returns {string} Text.
 */
function formatValue(value, kind) {
  if (value == null || kind === 'none') return '';
  if (kind === 'time') return formatClock(value);
  if (kind === 'hp') return _loc('ROLLCALL.Recap.HP', { hp: value });
  if (kind === 'ratio') return `${value[0]}/${value[1]}`;
  return localNumber(value);
}

/**
 * An award as a tile.
 * @param {string} id Award id.
 * @param {object[]} holders Holders from the recap.
 * @returns {object} Tile.
 */
function tile(id, holders) {
  const values = new Set(holders.map((holder) => formatValue(holder.value, holder.kind)));
  return {
    id,
    label: `ROLLCALL.Recap.Award.${id}`,
    tooltip: [_loc(`ROLLCALL.Recap.Hint.${id}`), ...holders.map((holder) => [holder.name, formatValue(holder.value, holder.kind)].filter(Boolean).join(': '))]
      .map((line) => `<p>${foundry.utils.escapeHTML(line)}</p>`)
      .join(''),
    icon: ICONS[id],
    holders,
    names: holders.map((holder) => holder.name).join(', '),
    value: values.size === 1 ? [...values][0] : ''
  };
}

/**
 * The recap as this user reads it: the GM sees the real names Privacy masked.
 * @param {object} recap The stored recap.
 * @returns {object} The recap to show.
 */
function viewerRecap(recap) {
  const real = recap.realNames;
  if (!game.user.isGM || foundry.utils.isEmpty(real ?? {})) return recap;
  const named = (holder) => ({ ...holder, name: real[holder.id] ?? holder.name });
  return { ...recap, players: recap.players.map(named), awards: Object.fromEntries(Object.entries(recap.awards).map(([id, holders]) => [id, holders.map(named)])) };
}

/**
 * The awards to feature: the GM's picks in list order, then the rest, keeping only earned ones.
 * @param {object} awards Earned awards by id.
 * @param {string} setting Setting holding the picks.
 * @param {number} count How many to feature.
 * @returns {string[]} Award ids.
 */
function featured(awards, setting, count) {
  const picked = game.settings.get(MODULE.ID, setting);
  const order = [...RECAP_AWARDS.filter((id) => picked.has(id)), ...RECAP_AWARDS.filter((id) => !picked.has(id))];
  return order.filter((id) => awards[id]).slice(0, count);
}

/**
 * Open the system's award window; once XP lands on the party, mark the recap awarded for players to see.
 * @param {ChatMessage} message The recap.
 */
function awardXP(message) {
  const xp = message.getFlag(MODULE.ID, MODULE.FLAGS.RECAP).xp;
  const adapter = getAdapter();
  const earned = () => xp.destinations.reduce((sum, id) => sum + adapter.xpValue(game.actors.get(id)), 0);
  const before = earned();
  const app = adapter.openAward({ xp: xp.total, destinations: xp.destinations });
  app?.addEventListener('close', () => earned() > before && message.update({ [`flags.${MODULE.ID}.${MODULE.FLAGS.RECAP}.xp.awarded`]: true }));
}

/**
 * The XP block of a recap: total, how it splits, and the GM's award button until it is given.
 * @param {object|null} xp The award.
 * @returns {{total: string, split: string, canAward: boolean}|null} XP view, or null when there is none or players may not see it yet.
 */
function xpView(xp) {
  if (!xp || (!game.user.isGM && !xp.awarded)) return null;
  const split = xp.awarded ? 'ROLLCALL.Recap.Awarded' : xp.destinations.length === 1 ? 'ROLLCALL.Recap.SplitOne' : 'ROLLCALL.Recap.Split';
  return {
    total: _loc('ROLLCALL.Recap.XP', { xp: localNumber(xp.total) }),
    split: _loc(split, { count: xp.destinations.length, each: localNumber(xp.each) }),
    canAward: game.user.isGM && !xp.awarded
  };
}

/**
 * How long an encounter ran, as text.
 * @param {number} rounds Rounds fought.
 * @param {number|null} [elapsed] Milliseconds, when a clock ran.
 * @returns {string} Text.
 */
export function lengthLabel(rounds, elapsed) {
  const label = _loc(rounds === 1 ? 'ROLLCALL.Recap.Round' : 'ROLLCALL.Recap.Rounds', { rounds });
  return elapsed == null ? label : `${label}, ${formatClock(elapsed)}`;
}

/**
 * Title and the round and time line of a recap.
 * @param {object} recap The recap.
 * @returns {{title: string, meta: string}} Heading.
 */
function heading(recap) {
  return { title: recap.title, meta: lengthLabel(recap.rounds, recap.elapsed) };
}

/**
 * A stat cell as text.
 * @param {string} column Stat id.
 * @param {*} value Raw value.
 * @returns {string} Text.
 */
function cellText(column, value) {
  if (value == null) return { turn: '', saves: '0/0' }[column] ?? '0';
  if (column === 'turn') return formatClock(value);
  if (column === 'saves') return `${value[0]}/${value[1]}`;
  return localNumber(value);
}

/**
 * A stat value as a number to rank by, higher first.
 * @param {string} column Stat id.
 * @param {*} value Raw value.
 * @returns {number} Sort key.
 */
function rankKey(column, value) {
  if (value == null) return -Infinity;
  if (column === 'saves') return value[0] / value[1];
  return column === 'turn' ? -value : value;
}

/** The full recap of one encounter: spotlights, every player's stats and the achievements. */
class RecapWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * Open on one recap card.
   * @param {ChatMessage} message The recap card.
   */
  constructor(message) {
    super({ id: `${MODULE.ID}-recap-${message.id}` });
    this.message = message;
  }

  /** @inheritdoc */
  static DEFAULT_OPTIONS = {
    classes: ['roll-call', 'rc-recap-window'],
    window: { title: 'ROLLCALL.Recap.Title', icon: 'fa-solid fa-trophy', resizable: true },
    position: { width: 860, height: 'auto' },
    actions: { award: RecapWindow.#onAward }
  };

  /** @inheritdoc */
  static PARTS = { body: { template: MODULE.TEMPLATES.RECAP.WINDOW, scrollable: [''] } };

  /** @inheritdoc */
  async _prepareContext() {
    const recap = viewerRecap(this.message.getFlag(MODULE.ID, MODULE.FLAGS.RECAP));
    const escape = foundry.utils.escapeHTML;
    const columns = recap.columns.map((id) => ({
      id,
      label: `ROLLCALL.Recap.Stat.${id}`,
      leaders: new Set((recap.awards[RECAP_STATS.find((stat) => stat.id === id).award] ?? []).map((holder) => holder.id)),
      ranked: recap.players.toSorted((a, b) => rankKey(id, b.values[id]) - rankKey(id, a.values[id]))
    }));
    const ranking = (column, player) => {
      const rows = column.ranked.map(
        (other) => `<li${other === player ? ' class="is-self"' : ''}><span>${escape(other.name)}</span><strong>${cellText(column.id, other.values[column.id])}</strong></li>`
      );
      return `<div class="rc-recap-rank"><span>${_loc(column.label)}</span><ol>${rows.join('')}</ol></div>`;
    };
    return {
      ...heading(recap),
      xp: xpView(recap.xp),
      spotlights: recap.spotlights.map((id) => tile(id, recap.awards[id])),
      columns,
      players: recap.players.map((player) => ({
        name: player.name,
        img: player.img,
        cells: columns.map((column) => ({
          text: cellText(column.id, player.values[column.id]),
          lead: column.leaders.has(player.id),
          zero: !player.values[column.id],
          ranking: ranking(column, player)
        }))
      })),
      achievements: recap.achievements.map((id) => ({ ...tile(id, recap.awards[id] ?? []), earned: !!recap.awards[id] }))
    };
  }

  /**
   * Award the encounter's XP.
   * @this {RecapWindow}
   */
  static #onAward() {
    awardXP(this.message);
  }
}

/** Encounter statistics, the recap card posted when an encounter ends, and its full window. */
export class Recap {
  /** @type {RecapWindow|null} The open recap window. */
  static #window = null;

  /** Keep statistics and listen for encounters ending when the Encounter suite is on. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.ENCOUNTER) || !game.settings.get(MODULE.ID, MODULE.SETTINGS.ENCOUNTER_STATS)) return;
    registerStats();
    Hooks.on('deleteCombat', Recap.#postRecap);
    Hooks.on('renderChatMessageHTML', Recap.#onRender);
    Hooks.on('updateChatMessage', (message) => Recap.#window?.message === message && Recap.#window.rendered && Recap.#window.render());
  }

  /**
   * Post the recap card for everyone when a started encounter ends. Primary GM only.
   * @param {Combat} combat The deleted combat.
   * @param {object} options Deletion options; `rollCallVictory` marks a win the GM declared.
   * @returns {Promise<ChatMessage>|undefined} The card.
   */
  static async #postRecap(combat, options) {
    if (!ATLAS.isPrimaryGM || !combat.started) return;
    const party = combat.combatants.filter((combatant) => combatant.hasPlayerOwner && combatant.actor);
    const lost = !!party.length && party.every(isDown);
    const won = !!options.rollCallVictory || partyWon(combat);
    const recap = buildRecap(combat, won);
    recap.title = won ? 'ROLLCALL.Recap.Victory' : lost ? 'ROLLCALL.Recap.Defeat' : 'ROLLCALL.Recap.Title';
    recap.xp = won ? Recap.#xp(combat, party) : null;
    recap.tiles = featured(recap.awards, MODULE.SETTINGS.RECAP_CHAT_AWARDS, 6);
    recap.spotlights = featured(recap.awards, MODULE.SETTINGS.RECAP_SPOTLIGHTS, 3);
    const content = await foundry.applications.handlebars.renderTemplate(MODULE.TEMPLATES.RECAP.CARD, { ...heading(recap), tiles: recap.tiles.map((id) => tile(id, recap.awards[id])) });
    return ChatMessage.create({ content, speaker: { alias: _loc('ROLLCALL.Recap.Title') }, flags: { [MODULE.ID]: { [MODULE.FLAGS.RECAP]: recap } } });
  }

  /**
   * The XP the defeated enemies are worth and who shares it, when the system awards XP and the setting is on.
   * @param {Combat} combat The ended combat.
   * @param {Combatant[]} party The player-owned combatants.
   * @returns {{total: number, each: number, destinations: string[], awarded: boolean}|null} The award.
   */
  static #xp(combat, party) {
    const adapter = getAdapter();
    if (!adapter.canAwardXP() || !game.settings.get(MODULE.ID, MODULE.SETTINGS.AWARD_XP)) return null;
    const enemies = combat.combatants.filter((combatant) => isEnemy(combatant) && isDown(combatant));
    const total = enemies.reduce((sum, combatant) => sum + adapter.xpValue(combatant.actor), 0);
    const destinations = adapter.awardRecipients([...new Set(party.map((combatant) => combatant.actor.id))]);
    return total > 0 && destinations.length ? { total, each: Math.floor(total / destinations.length), destinations, awarded: false } : null;
  }

  /**
   * Frame the recap as a Roll Call card, add the XP footer and wire the award and view buttons.
   * @param {ChatMessage} message The rendered message.
   * @param {HTMLElement} html The message element.
   */
  static #onRender(message, html) {
    const recap = message.getFlag(MODULE.ID, MODULE.FLAGS.RECAP);
    const view = recap && html.querySelector('.rc-recap .rc-recap-view');
    if (!view) return;
    html.classList.add('roll-call', 'rc-card-message');
    view.addEventListener('click', () => Recap.open(message));
    const shown = viewerRecap(recap);
    if (shown !== recap && recap.tiles)
      html.querySelectorAll('.rc-recap-tiles > li').forEach((item, index) => {
        const { names, tooltip } = tile(recap.tiles[index], shown.awards[recap.tiles[index]]);
        item.dataset.tooltipHtml = tooltip;
        item.querySelector('.rc-recap-holder strong').textContent = names;
      });
    const xp = xpView(recap.xp);
    if (!xp) return;
    const footer = document.createElement('footer');
    footer.className = 'rc-recap-xp';
    footer.innerHTML = `<div><span class="rc-sec rc-recap-sec">${_loc('ROLLCALL.Recap.Experience')}</span><strong>${xp.total}</strong></div><span class="rc-recap-split">${xp.split}</span>`;
    if (xp.canAward) {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'rc-recap-award rc-btn-primary' });
      button.append(createFontAwesomeIcon('star'), _loc('ROLLCALL.Recap.AwardXP'));
      button.addEventListener('click', () => awardXP(message));
      view.after(button);
    }
    view.parentElement.before(footer);
  }

  /**
   * Show a recap in the window, reusing it when it is already open.
   * @param {ChatMessage} message The recap.
   */
  static open(message) {
    if (Recap.#window?.message !== message) {
      Recap.#window?.close();
      Recap.#window = new RecapWindow(message);
    }
    Recap.#window.render({ force: true });
  }
}
