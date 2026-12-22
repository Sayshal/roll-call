import { adapterFor, getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { asDocument, onlineOwners } from '../../utils/combat.mjs';
import { addTokenTool } from '../../utils/core-actions.mjs';
import { displayName } from '../../utils/privacy.mjs';
import { cachedSetting, onSettingChange, suiteEnabled } from '../../utils/settings.mjs';
import { themeColor } from '../../utils/theme.mjs';
import { computeCover, OBSTACLE_TYPE } from './engine.mjs';

/**
 * Cover regions: a region behaviour giving up to a set level of cover to lines that cross the region.
 */
class CoverObstacle extends foundry.data.regionBehaviors.RegionBehaviorType {
  /** @inheritdoc */
  static LOCALIZATION_PREFIXES = ['ROLLCALL.Cover.Obstacle'];

  /** @inheritdoc */
  static defineSchema() {
    const { NumberField } = foundry.data.fields;
    return {
      level: new NumberField({ required: true, initial: 1, choices: () => getAdapter().coverLevels })
    };
  }
}

/** Theme colour of each kind of debug line. */
const LINE_COLORS = { open: '--roll-call-ok', creature: '--roll-call-warn', wall: '--roll-call-danger' };

/** The GM's view of the lines behind cover, to the hovered token and their targets. */
class CoverLines {
  /** @type {PIXI.Graphics|null} Tested lines. */
  static #lines = null;

  /** @type {Token|null} Hovered token. */
  static #hovered = null;

  /** Redraw on hovering, targeting, selecting and moving. */
  static register() {
    const update = foundry.utils.debounce(CoverLines.#draw, 30);
    Hooks.on('hoverToken', (token, hovered) => {
      if (hovered) CoverLines.#hovered = token;
      else if (CoverLines.#hovered === token) CoverLines.#hovered = null;
      update();
    });
    Hooks.on('targetToken', (user) => user === game.user && update());
    Hooks.on('refreshToken', (_token, flags) => flags.refreshPosition && CoverLines.#lines && update());
    for (const hook of ['controlToken', 'canvasReady', 'deleteToken', 'combatStart', 'deleteCombat']) Hooks.on(hook, update);
    onSettingChange([MODULE.SETTINGS.COVER_DEBUG, MODULE.SETTINGS.COVER_COMBAT_ONLY], update);
  }

  /** Redraw the lines when the setting is on. */
  static #draw() {
    if (!canvas.ready) return;
    if (CoverLines.#lines && !CoverLines.#lines.destroyed) CoverLines.#lines.destroy();
    CoverLines.#lines = null;
    const attacker = Cover.attacker();
    if (!game.user.isGM || !attacker || !Cover.active() || !cachedSetting(MODULE.SETTINGS.COVER_DEBUG)) return;
    const tokens = new Set(game.user.targets);
    if (CoverLines.#hovered) tokens.add(CoverLines.#hovered);
    tokens.delete(attacker);
    CoverLines.#lines = canvas.interface.addChild(new PIXI.Graphics());
    Object.assign(CoverLines.#lines, { zIndex: 255, eventMode: 'none' });
    for (const token of tokens) if (!token.destroyed && token.visible && token.actor) CoverLines.#trace(attacker, token);
  }

  /**
   * Draw the lines from the attacker's best point to a token, coloured by what stops them.
   * @param {Token} attacker The attacking token.
   * @param {Token} token The token.
   */
  static #trace(attacker, token) {
    const trace = [];
    computeCover(attacker.document, token.document, { trace });
    for (const { a, b, blocked } of trace) {
      CoverLines.#lines
        .lineStyle({ width: 3 * canvas.dimensions.uiScale, color: themeColor(LINE_COLORS[blocked]), alpha: 0.9 })
        .moveTo(a.x, a.y)
        .lineTo(b.x, b.y);
    }
  }
}

/** Automatic cover: puts the system's cover on targets, and on dnd5e works it out on attacks and Dexterity saves. */
export class Cover {
  /** @type {object|null} ATLAS relay carrying status changes to the primary GM. */
  static #relay = null;

  /** @type {WeakMap<object, object[]>} Cover rows of each roll being set up, by its roll configuration. */
  static #pending = new WeakMap();

  /** @type {Promise<void>} Cover changes still being applied. */
  static #queue = Promise.resolve();

  /**
   * Register the region behaviour, and the roll and targeting hooks when the Cover suite is on.
   * @param {object} atlas The module's ATLAS relay.
   */
  static register(atlas) {
    if (!adapterFor(game.system.id).provides.cover) return;
    CONFIG.RegionBehavior.dataModels[OBSTACLE_TYPE] = CoverObstacle;
    CONFIG.RegionBehavior.typeIcons[OBSTACLE_TYPE] = 'fa-solid fa-shield-halved';
    if (!suiteEnabled(MODULE.SUITES.COVER)) return;
    CoverLines.register();
    Cover.#relay = atlas;
    Hooks.on('renderRollConfigurationDialog', Cover.#onRenderDialog);
    addTokenTool('rollCallClearCover', 'ROLLCALL.Cover.Clear', 'fa-solid fa-shield-slash', () => Cover.clear());
    Hooks.on(MODULE.RELAY.COVER, Cover.#onApply);
    Hooks.on('dnd5e.preRollAttackV2', Cover.#onAttack);
    Hooks.on('dnd5e.preRollSavingThrowV2', Cover.#onSave);
    Hooks.on('targetToken', Cover.#onTarget);
    Hooks.on('controlToken', () => !Cover.#turn() && Cover.#refreshTargets());
    Hooks.on('refreshToken', Cover.#onRefreshToken);
    Hooks.on('updateCombat', (combat, changed) => ('turn' in changed || 'round' in changed) && Cover.#onTurn(combat));
    Hooks.on('combatStart', () => Cover.#syncTurn());
    Hooks.on('deleteCombat', (combat) => ATLAS.isPrimaryGM && Cover.clear(new Set([canvas.scene, ...combat.combatants.map(({ token }) => token?.parent)].filter(Boolean))));
    Hooks.on('renderChatMessageHTML', Cover.#onRenderMessage);
    Hooks.on('canvasReady', () => {
      if (Cover.#midiCovers() && ATLAS.isPrimaryGM) Cover.clear();
    });
    onSettingChange(['midi-qol.ConfigSettings'], () => Cover.#midiCovers() && ATLAS.isPrimaryGM && Cover.clear(game.scenes));
  }

  /**
   * Whether cover can be asked for right now: the Cover suite is on, and combat is running when the setting wants one.
   * @returns {boolean} Whether it can.
   */
  static get enabled() {
    return !!getAdapter().provides.cover && suiteEnabled(MODULE.SUITES.COVER) && Cover.active();
  }

  /**
   * Cover a target has from an attacker.
   * A point is an area's origin: it gives no cover when the world's areas ignore it.
   * @param {Token|TokenDocument|object} attacker Attacking token, or a point `{ x, y, elevation }`.
   * @param {Token|TokenDocument} target Target token.
   * @param {object} [options] Engine options.
   * @param {Token|TokenDocument} [options.attacker] The token whose area starts at the point.
   * @returns {{cover: number, bonus: number}} Level 0 to 3, and the AC and Dexterity save bonus.
   */
  static getCover(attacker, target, { attacker: owner, ...options } = {}) {
    const { TokenDocument } = foundry.documents;
    const from = asDocument(attacker);
    const to = asDocument(target);
    const isToken = from instanceof TokenDocument;
    const none = { cover: 0, bonus: 0 };
    if (!from || !(to instanceof TokenDocument) || !to.actor || to.parent !== canvas.scene) return none;
    if (isToken ? from.parent !== canvas.scene : from instanceof foundry.abstract.Document) return none;
    const caster = isToken ? from : (asDocument(owner) ?? null);
    if (!isToken && Cover.#areaIgnoresCover(from, caster)) return none;
    let cover = computeCover(from, to, { ...options, caster });
    cover = Math.min(cover + (Number(to.actor.getFlag(MODULE.ID, MODULE.FLAGS.COVER_BONUS)) || 0), 3);
    if (cover < 3 && caster?.actor?.getFlag(MODULE.ID, MODULE.FLAGS.IGNORES_COVER)) cover = 0;
    return { cover, bonus: getAdapter().coverBonus[cover] ?? 0 };
  }

  /**
   * Whether an area starting at a point ignores cover.
   * @param {{x: number, y: number}} point The area's origin.
   * @param {TokenDocument|null} caster The token that made it.
   * @returns {boolean} Whether it does.
   */
  static #areaIgnoresCover({ x, y }, caster) {
    const ignores = game.settings.get(MODULE.ID, MODULE.SETTINGS.COVER_IGNORE_AREAS);
    if (ignores !== 'ranged' || !caster) return ignores !== 'none';
    const { width, height } = caster.getSize();
    return !new PIXI.Rectangle(caster.x, caster.y, width, height).contains(x, y);
  }

  /**
   * Whether Midi-QOL works out cover itself.
   * @returns {boolean} Whether it does.
   */
  static #midiCovers() {
    if (!game.modules.get('midi-qol')?.active) return false;
    const provider = game.settings.get('midi-qol', 'ConfigSettings')?.optionalRules?.coverCalculation;
    return !!game.modules.get(provider)?.active;
  }

  /**
   * A cover level's name.
   * @param {number} cover Level 0 to 3.
   * @returns {string} The name.
   */
  static label(cover) {
    return _loc(cover ? getAdapter().coverLevels[cover] : 'ROLLCALL.Cover.None');
  }

  /**
   * Cover for several targets.
   * @param {Token|TokenDocument|object} attacker Attacking token, or a point.
   * @param {Array<Token|TokenDocument>} targets Targets.
   * @param {object} [options] As `getCover`.
   * @returns {Array<{token: TokenDocument, cover: number, bonus: number}>} One result per target.
   */
  static getCoverForTargets(attacker, targets, options) {
    return [...targets].map((target) => ({ token: asDocument(target), ...Cover.getCover(attacker, target, options) }));
  }

  /**
   * Whether cover is worked out right now.
   * @returns {boolean} Whether it is.
   */
  static active() {
    return !game.settings.get(MODULE.ID, MODULE.SETTINGS.COVER_COMBAT_ONLY) || !!game.combats.active?.started;
  }

  /**
   * Add cover to each target of an attack: the AC shown on the card, and the target's status.
   * @param {object} config Roll configuration; `subject` is the attack activity.
   * @param {object} _dialog Dialog configuration.
   * @param {object} message Message configuration, with the card's targets.
   */
  static #onAttack(config, _dialog, message) {
    const activity = config.subject;
    const attacker = activity?.actor?.getActiveTokens()[0];
    const targets = message?.data?.system?.targets;
    if (!Cover.active() || Cover.#midiCovers() || !attacker || !targets?.length) return;
    const { coverBonus } = getAdapter();
    const rows = [];
    const single = targets.length === 1 && config.target != null;
    for (const descriptor of targets) {
      const token = fromUuidSync(descriptor.token);
      if (!token?.actor) continue;
      const { cover } = Cover.getCover(attacker, token);
      const byHand = Cover.#handApplied(token.actor);
      const apply = (level) => {
        if (byHand) return;
        descriptor.ac = level === 3 ? null : token.actor.system.attributes.ac.value - (token.actor.coverBonus ?? 0) + coverBonus[level];
        if (single) config.target = descriptor.ac ?? undefined;
      };
      rows.push({ token, suggested: cover, cover, byHand, apply });
      apply(cover);
    }
    Cover.#setUp(config, message, rows);
    Cover.#send(rows.map(({ token, cover }) => ({ token: token.uuid, cover })));
  }

  /**
   * Keep a roll's cover rows for its dialog, and note them on its message.
   * @param {object} config Roll configuration.
   * @param {object} message Message configuration.
   * @param {object[]} rows Each target with its cover and how to apply another level.
   */
  static #setUp(config, message, rows) {
    Cover.#pending.set(config, rows);
    const record = () => {
      const targets = rows.filter(({ cover, suggested }) => cover || cover !== suggested).map(({ token, cover, suggested }) => ({ token: token.uuid, cover, suggested }));
      if (message?.data) foundry.utils.setProperty(message.data, `flags.${MODULE.ID}.${MODULE.FLAGS.COVER}`, { targets });
    };
    for (const row of rows) row.record = record;
    record();
  }

  /**
   * Show the cover Roll Call worked out in the roll window, with a choice to change it.
   * @param {foundry.applications.api.ApplicationV2} app The roll window.
   * @param {HTMLElement} html Its element.
   */
  static #onRenderDialog(app, html) {
    const rows = (Cover.#pending.get(app.config) ?? []).filter(({ token, byHand }) => !byHand && (game.user.isGM || !token.hidden));
    const mode = game.settings.get(MODULE.ID, MODULE.SETTINGS.COVER_HINTS);
    if (!rows.length || mode === 'never' || (mode === 'cover' && !rows.some((row) => row.suggested)) || html.querySelector('.rc-cover-dialog')) return;
    const { createFormGroup, createSelectInput } = foundry.applications.fields;
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'rc-cover-dialog';
    fieldset.append(Object.assign(document.createElement('legend'), { textContent: _loc('ROLLCALL.Cover.Name') }));
    const options = [0, 1, 2, 3].map((level) => ({ value: String(level), label: Cover.label(level) }));
    for (const row of rows) {
      const input = createSelectInput({ value: String(row.cover), options });
      input.addEventListener('change', () => {
        row.cover = Number(input.value);
        row.apply(row.cover);
        row.record();
        Cover.#send([{ token: row.token.uuid, cover: row.cover }]);
      });
      fieldset.append(createFormGroup({ label: row.token.combatant ? displayName(game.user, row.token.combatant) : row.token.name, input }));
    }
    const anchor = html.querySelector('[data-application-part="configuration"]');
    anchor.append(fieldset);
    if (app.position.height !== 'auto') app.setPosition({ height: 'auto' });
  }

  /**
   * Add cover to a Dexterity save.
   * @param {object} config Roll configuration; `subject` is the saving actor.
   * @param {object} _dialog Dialog configuration.
   * @param {object} message Message configuration; `data.system.origin` is the card the save was rolled from.
   */
  static #onSave(config, _dialog, message) {
    const actor = config.subject;
    const token = actor?.getActiveTokens()[0];
    if (config.ability !== 'dex' || !token || !Cover.active() || Cover.#midiCovers()) return;
    const card = canvas.tokens.get(game.messages.get(message?.data?.system?.origin)?.speaker.token);
    const turn = game.combat?.combatant?.token?.object;
    const area = Cover.#areaOrigin(token);
    const ignored = area && Cover.#areaIgnoresCover(area.center ?? area, area.document ?? null);
    const source = area ?? [card, turn].find((candidate) => candidate && candidate !== token);
    if (!source || Cover.#handApplied(actor)) return;
    const cover = ignored ? 0 : Cover.getCover(source, token).cover;
    const { coverBonus } = getAdapter();
    const apply = (level) => {
      for (const roll of config.rolls ?? []) {
        roll.parts ??= [];
        roll.data ??= {};
        if (!roll.parts.includes('@cover') && coverBonus[level]) roll.parts.push('@cover');
        roll.data.cover = coverBonus[level];
      }
    };
    apply(cover);
    Cover.#setUp(config, message, [{ token: token.document, suggested: cover, cover, byHand: false, apply }]);
  }

  /**
   * Origin of the newest system area that contains the token.
   * @param {Token} token The token.
   * @returns {Token|{x: number, y: number, elevation: number}|null} The origin.
   */
  static #areaOrigin(token) {
    const point = { ...token.center, elevation: token.document.elevation };
    const area = (canvas.scene?.regions.contents ?? []).findLast((region) => region.flags.dnd5e?.item && region.testPoint(point));
    if (!area) return null;
    const attached = area.attachment?.token?.object;
    if (attached) return attached === token ? null : attached;
    const { x, y } = area.shapes[0];
    const bottom = area.elevation?.bottom;
    return { x, y, elevation: Number.isFinite(bottom) ? bottom : token.document.elevation };
  }

  /**
   * Whether an actor has a cover status Roll Call did not apply.
   * @param {Actor} actor The actor.
   * @returns {boolean} Whether it has.
   */
  static #handApplied(actor) {
    return getAdapter()
      .coverDocuments(actor)
      .some((document) => !document.getFlag(MODULE.ID, MODULE.FLAGS.COVER));
  }

  /**
   * Send cover changes to the primary GM.
   * @param {{token: string, cover: number}[]} changes Token uuids and levels.
   */
  static #send(changes) {
    if (!changes.length) return;
    if (ATLAS.isPrimaryGM) Cover.#onApply(changes);
    else Cover.#relay.broadcast(MODULE.RELAY.COVER, changes);
  }

  /**
   * Roll Call's cover on an actor.
   * @param {Actor} actor The actor.
   * @returns {Document[]} Its cover effects or items.
   */
  static #ours(actor) {
    return getAdapter()
      .coverDocuments(actor)
      .filter((document) => document.getFlag(MODULE.ID, MODULE.FLAGS.COVER));
  }

  /**
   * Set each token's cover status to its level. Primary GM only.
   * @param {{token: string, cover: number}[]} changes Token uuids and levels.
   */
  static #onApply(changes) {
    if (!ATLAS.isPrimaryGM) return;
    Cover.#queue = Cover.#queue.then(() => Cover.#apply(changes)).catch((error) => ATLAS.log(1, 'Applying cover failed:', error));
  }

  /**
   * Apply cover changes in order, one batch at a time, so overlapping batches never add cover twice.
   * @param {{token: string, cover: number}[]} changes Token uuids and levels.
   */
  static async #apply(changes) {
    const adapter = getAdapter();
    for (const { token: uuid, cover } of changes) {
      const actor = fromUuidSync(uuid)?.actor;
      if (!actor) continue;
      const ours = Cover.#ours(actor);
      if (ours.length === 1 && cover && ours[0].getFlag(MODULE.ID, MODULE.FLAGS.COVER) === cover) continue;
      if (ours.length)
        await actor.deleteEmbeddedDocuments(
          adapter.coverDocumentName,
          ours.map((document) => document.id),
          { animate: false }
        );
      if (!cover || Cover.#handApplied(actor)) continue;
      const data = await adapter.coverData(cover);
      foundry.utils.setProperty(data, `flags.${MODULE.ID}.${MODULE.FLAGS.COVER}`, cover);
      await actor.createEmbeddedDocuments(adapter.coverDocumentName, [data], { animate: false, keepId: true });
    }
  }

  /**
   * Remove Roll Call's cover statuses, after any changes still being applied. GM only.
   * @param {Scene[]|Set<Scene>|Map<string, Scene>} [scenes] Scenes to clear, defaulting to the viewed one.
   */
  static clear(scenes = canvas.scene ? [canvas.scene] : []) {
    if (!game.user.isGM) return;
    const tokens = [...scenes].flatMap((scene) => scene.tokens.filter((token) => token.actor && Cover.#ours(token.actor).length));
    Cover.#send(tokens.map((token) => ({ token: token.uuid, cover: 0 })));
  }

  /**
   * The token this user attacks from: the one they have selected, else their character's.
   * @returns {Token|null} Attacker.
   */
  static attacker() {
    return canvas.tokens.controlled[0] ?? game.user.character?.getActiveTokens()[0] ?? null;
  }

  /**
   * The combatant whose turn it is in the active, started combat, when its token is on the viewed scene.
   * @returns {Combatant|null} The combatant.
   */
  static #turn() {
    const combat = game.combats.active;
    const token = combat?.started && combat.combatant?.token;
    return token && token.parent === canvas.scene ? combat.combatant : null;
  }

  /**
   * The user whose targets set cover on a combatant's turn: an active player who owns it, else the active GM.
   * @param {Combatant} combatant The combatant.
   * @returns {User|null} The user.
   */
  static #turnUser(combatant) {
    return (combatant.actor && onlineOwners(combatant.actor)[0]) ?? ATLAS.primaryGM;
  }

  /**
   * React to this user's targeting: in combat only the turn's user sets cover, otherwise each user sets their own.
   * @param {User} user The targeting user.
   * @param {Token} token The token.
   */
  static #onTarget(user, token) {
    if (user !== game.user) return;
    if (Cover.#turn()) Cover.#syncTurn();
    else Cover.#refreshTargets([token]);
  }

  /**
   * Take the last turn's cover away as the turn changes. Primary GM only.
   * @param {Combat} combat The combat.
   */
  static #onTurn(combat) {
    Cover.#syncTurn();
    const { combatant } = combat;
    if (!ATLAS.isPrimaryGM || !combat.active || !combatant?.token || (Cover.#turn() && Cover.#turnUser(combatant) === game.user)) return;
    Cover.clear([combatant.token.parent]);
  }

  /** @type {Set<string>} Uuids of the tokens this client last gave cover to. */
  static #covered = new Set();

  /**
   * On a combatant's turn, give cover to the tokens its user targets.
   */
  static #syncTurn = foundry.utils.debounce(() => {
    const combatant = Cover.#turn();
    if (!combatant || Cover.#turnUser(combatant) !== game.user || !Cover.active() || Cover.#midiCovers()) return;
    const from = combatant.token;
    const targets = new Set(Array.from(game.user.targets, (token) => token.document));
    const changes = [];
    for (const token of from.parent.tokens) {
      if (!token.actor) continue;
      if (token !== from && targets.has(token)) changes.push({ token: token.uuid, cover: Cover.getCover(from, token).cover });
      else if (Cover.#covered.has(token.uuid) || Cover.#ours(token.actor).length) changes.push({ token: token.uuid, cover: 0 });
    }
    Cover.#covered = new Set(changes.filter(({ cover }) => cover).map(({ token }) => token));
    Cover.#send(changes);
  }, 100);

  /**
   * Give each of this user's targets its cover from their attacker.
   * @param {Token[]} [tokens] Tokens to update, defaulting to this user's targets.
   */
  static #refreshTargets(tokens = [...game.user.targets]) {
    if (Cover.#midiCovers()) return;
    const attacker = Cover.attacker();
    const changes = [];
    for (const token of tokens) {
      if (!token.actor) continue;
      if (game.user.targets.has(token)) {
        const cover = attacker && attacker !== token && Cover.active() ? Cover.getCover(attacker, token).cover : 0;
        changes.push({ token: token.document.uuid, cover });
      } else if (!token.targeted.size) changes.push({ token: token.document.uuid, cover: 0 });
    }
    Cover.#send(changes);
  }

  /** Recheck this user's targets shortly after a token moves. */
  static #recheck = foundry.utils.debounce(() => Cover.#refreshTargets(), 250);

  /**
   * Recheck this user's targets shortly after any token moves.
   * @param {Token} _token The refreshed token.
   * @param {object} flags Refresh flags.
   */
  static #onRefreshToken(_token, flags) {
    if (!flags.refreshPosition) return;
    if (Cover.#turn()) Cover.#syncTurn();
    else if (game.user.targets.size) Cover.#recheck();
  }

  /**
   * Say on an attack card which targets had cover; players see none for hidden targets.
   * @param {ChatMessage} message The rendered message.
   * @param {HTMLElement} html The message element.
   */
  static #onRenderMessage(message, html) {
    const data = message.getFlag(MODULE.ID, MODULE.FLAGS.COVER);
    const content = data && html.querySelector('.message-content');
    if (!content) return;
    const targets = data.targets.map(({ token, ...rest }) => ({ target: fromUuidSync(token), ...rest })).filter(({ target }) => target && (game.user.isGM || !target.hidden));
    const byLevel = Map.groupBy(
      targets.filter(({ cover }) => cover),
      ({ cover }) => cover
    );
    const lines = [...byLevel].map(([cover, entries]) => {
      const names = entries.map(({ target }) => foundry.utils.escapeHTML(target.combatant ? displayName(game.user, target.combatant) : target.name));
      const label = Cover.label(cover);
      const text = names.length === 1 ? _loc('ROLLCALL.Cover.Has', { name: names[0], cover: label }) : _loc('ROLLCALL.Cover.Many', { count: names.length, cover: label });
      const tooltip = names.length > 1 ? ` data-tooltip="${foundry.utils.escapeHTML(names.join(', '))}"` : '';
      return `<p class="rc-cover-note"${tooltip}><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> ${text}</p>`;
    });
    if (game.user.isGM && game.settings.get(MODULE.ID, MODULE.SETTINGS.COVER_CHANGE_MARKER)) {
      for (const { target, cover, suggested } of targets) {
        if (suggested == null || cover === suggested) continue;
        const name = foundry.utils.escapeHTML(target.name);
        lines.push(
          `<p class="rc-cover-note is-changed"><i class="fa-solid fa-pen" aria-hidden="true"></i> ${_loc('ROLLCALL.Cover.Changed', { name, from: Cover.label(suggested), to: Cover.label(cover) })}</p>`
        );
      }
    }
    content.insertAdjacentHTML('afterend', lines.join(''));
  }
}
