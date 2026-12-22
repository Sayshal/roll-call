import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { playSound } from '../../utils/announce.mjs';
import { asDocument } from '../../utils/combat.mjs';
import { diceOrHidden, diceRolling, holdDeathTally, holdTurns, initiativeLanded, initiativeRolling, messageDice, throwDice, withHeldTally } from '../../utils/dice.mjs';
import { canSee, maskedLabel, playersSee } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';

/**
 * Update path of a request card's flag data.
 * @param {...string} keys Keys under the request flag.
 * @returns {string} Path.
 */
export function requestPath(...keys) {
  return ['flags', MODULE.ID, MODULE.FLAGS.REQUEST, ...keys].join('.');
}

/**
 * The token behind a request row, on whichever scene it is.
 * @param {string} tokenId Row key.
 * @param {{sceneId: string|null}} row The row.
 * @returns {TokenDocument|undefined} The token.
 */
export function rowToken(tokenId, row) {
  return game.scenes.get(row.sceneId)?.tokens.get(tokenId);
}

/**
 * The actor behind a request row: its token's, else the stored one.
 * @param {string} tokenId Row key.
 * @param {{sceneId: string|null, actorUuid: string}} row The row.
 * @returns {Actor|null} The actor.
 */
export function rowActor(tokenId, row) {
  return rowToken(tokenId, row)?.actor ?? fromUuidSync(row.actorUuid);
}

/**
 * A status effect's display name.
 * @param {string} id Status id.
 * @returns {string} Name.
 */
export function statusName(id) {
  return _loc(CONFIG.statusEffects.find((effect) => effect.id === id)?.name ?? id);
}

/**
 * A token document from the forms the API accepts.
 * @param {TokenDocument|Token|string} token Token, or its id or uuid.
 * @returns {TokenDocument|null|undefined} The document.
 */
function tokenDocument(token) {
  if (typeof token === 'string') return canvas.scene?.tokens.get(token) ?? fromUuidSync(token);
  return asDocument(token);
}

/** @type {string[]} Bar groups in display order: the party, then each disposition. */
export const BAR_GROUPS = ['party', 'FRIENDLY', 'NEUTRAL', 'HOSTILE', 'SECRET'];

/**
 * The bar group a token sits in.
 * @param {TokenDocument} token The token.
 * @returns {string} `party` or a disposition key.
 */
export function barGroup(token) {
  if (token.actor?.hasPlayerOwner) return 'party';
  return Object.keys(CONST.TOKEN_DISPOSITIONS).find((key) => CONST.TOKEN_DISPOSITIONS[key] === token.disposition);
}

/**
 * Tokens on the viewed scene the bar lists, grouped.
 * @returns {TokenDocument[]} Members.
 */
export function barMembers() {
  const seen = new Set();
  const dispositions = new Set(game.settings.get(MODULE.ID, MODULE.SETTINGS.ROLL_BAR_DISPOSITIONS));
  const listed = (canvas.scene?.tokens ?? []).filter((token) => {
    const include = token.getFlag(MODULE.ID, MODULE.FLAGS.BAR_INCLUDE);
    if (!token.actor || include === 'exclude') return false;
    const party = token.actor.hasPlayerOwner;
    if (include !== 'include' && !party && !dispositions.has(String(token.disposition))) return false;
    const key = party || token.actorLink ? token.actor.id : token.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const rank = (token) => BAR_GROUPS.indexOf(barGroup(token));
  return listed.sort((a, b) => rank(a) - rank(b));
}

/**
 * The party tokens on the bar.
 * @returns {TokenDocument[]} Party members.
 */
export function partyTokens() {
  return barMembers().filter((token) => barGroup(token) === 'party');
}

/** Group roll requests: one chat card per request whose flags the primary GM keeps, and the public API around it. */
export class Requests {
  /** @type {object|null} ATLAS relay carrying player rolls to the primary GM. */
  static #relay = null;

  /** @type {Promise} Row writes so far; each waits for the previous one. */
  static #written = Promise.resolve();

  /** @type {Map<string, object>} Rows as they were before their 3D dice started rolling. */
  static #rolling = new Map();

  /** @type {Map<string, Promise<void>>} 3D dice still rolling here, by the id rows sharing one roll carry. */
  static #thrown = new Map();

  /**
   * Listen for relayed rolls and row updates.
   * @param {object} atlas The module's ATLAS relay.
   */
  static register(atlas) {
    Requests.#relay = atlas;
    Hooks.on(MODULE.RELAY.REQUEST_ROLL, Requests.#onRelayedRoll);
    Hooks.on('updateChatMessage', Requests.#onUpdateMessage);
    Hooks.on('createChatMessage', Requests.#onCreateMessage);
    Hooks.on('updateCombatant', Requests.#onUpdateCombatant);
    Hooks.on('deleteCombat', (combat) => Requests.#keepMasks(combat, combat.combatants.contents));
    Hooks.on('deleteCombatant', (combatant) => Requests.#keepMasks(combatant.parent, [combatant]));
  }

  /**
   * Store the masked names of leaving combatants on their request card rows. Primary GM only.
   * @param {Combat} combat The encounter.
   * @param {Combatant[]} combatants The leaving combatants.
   */
  static #keepMasks(combat, combatants) {
    if (!ATLAS.isPrimaryGM) return;
    const maskOf = (tokenId, row) => {
      const combatant = combatants.find((entry) => entry.id === row.combatantId || (entry.tokenId === tokenId && entry.sceneId === row.sceneId));
      if (!combatant) return row.mask ?? null;
      return playersSee(combatant, 'name') ? null : maskedLabel(combatant);
    };
    const updates = [];
    for (const message of game.messages) {
      const request = Requests.data(message);
      if (!request || message._stats.createdTime < combat._stats.createdTime) continue;
      const changes = {};
      for (const [tokenId, row] of Object.entries(request.rows)) {
        const mask = maskOf(tokenId, row);
        if (mask !== (row.mask ?? null)) changes[requestPath('rows', tokenId, 'mask')] = mask;
      }
      const observers = (request.observers ?? []).map((observer) => ({ ...observer, mask: maskOf(observer.tokenId, observer) }));
      if (observers.some(({ mask }, index) => mask !== (request.observers[index].mask ?? null))) changes[requestPath('observers')] = observers;
      if (!foundry.utils.isEmpty(changes)) updates.push({ _id: message.id, ...changes });
    }
    if (updates.length) ChatMessage.updateDocuments(updates);
  }

  /**
   * The masked name a row kept from its encounter, for viewers it was hidden from.
   * @param {{actorUuid: string, mask: (string|null|undefined)}} row The row.
   * @returns {string|null} Masked name, or null when this user may see the real one.
   */
  static keptMask(row) {
    return game.user.isGM || fromUuidSync(row.actorUuid)?.isOwner ? null : (row.mask ?? null);
  }

  /**
   * Whether request cards work in this world: the Roll Bar suite is on, or an initiative mode needs them.
   * @returns {boolean} Whether they do.
   */
  static get enabled() {
    return !!Requests.#relay;
  }

  /** @type {string} Type id of an initiative row, rolled through the combat rather than the actor. */
  static INITIATIVE = 'initiative';

  /** @type {Object<string, {advantage: boolean, disadvantage: boolean}>} What each row mode passes to the roll. */
  static #MODES = {
    advantage: { advantage: true, disadvantage: false },
    disadvantage: { advantage: false, disadvantage: true },
    normal: { advantage: false, disadvantage: false }
  };

  /**
   * Ask for initiative from combatants, adding rows to the combat's open initiative card when there is one.
   * @param {Combat} combat The combat.
   * @param {Combatant[]} combatants Combatants to roll.
   * @returns {Promise<ChatMessage|null>} The card.
   */
  static async requestInitiative(combat, combatants) {
    if (!game.user.isGM) return null;
    const rows = Object.fromEntries(
      combatants
        .filter((combatant) => combatant.initiative == null && combatant.actor)
        .map((combatant) => [
          combatant.tokenId ?? combatant.id,
          {
            actorUuid: combatant.actor.uuid,
            sceneId: combatant.sceneId ?? null,
            npc: !combatant.hasPlayerOwner,
            type: Requests.INITIATIVE,
            combatId: combat.id,
            combatantId: combatant.id,
            total: null
          }
        ])
    );
    if (!Object.keys(rows).length) return null;
    const open = game.messages.contents.findLast((message) => {
      const request = Requests.data(message);
      return request?.combatId === combat.id && !Requests.isComplete(message);
    });
    if (open) return open.update({ [requestPath('rows')]: rows });
    const request = { types: [Requests.INITIATIVE], combatId: combat.id, dc: null, showDC: false, flavor: '', rollMode: 'public', silent: false, rows };
    return Requests.#post(request);
  }

  /**
   * Run a card write after the ones before it. A failed write is logged and does not stop the next.
   * @param {Function} write Does the write.
   * @returns {Promise} Settles after the write.
   */
  static #queue(write) {
    Requests.#written = Requests.#written.then(write).catch((error) => ATLAS.log(1, 'Request card update failed:', error));
    return Requests.#written;
  }

  /**
   * Fill initiative rows when their combatant gets an initiative by any route. Primary GM only.
   * @param {Combatant} combatant The combatant.
   * @param {object} changes The update.
   */
  static #onUpdateCombatant(combatant, changes) {
    if (!ATLAS.isPrimaryGM || !('initiative' in changes) || combatant.initiative == null) return;
    for (const message of game.messages.contents.slice(-50)) {
      const request = Requests.data(message);
      const entry = request?.combatId === combatant.parent.id && Object.entries(request.rows).find(([, row]) => row.combatantId === combatant.id && row.total == null);
      if (!entry) continue;
      const [tokenId] = entry;
      const changes = { type: Requests.INITIATIVE, total: getAdapter().initiativeLabel(combatant) };
      Requests.#queue(() => message.update({ [requestPath('rows', tokenId)]: changes }, { rollCallRow: tokenId, rollCallBefore: foundry.utils.deepClone(request.rows[tokenId]) }));
    }
  }

  /**
   * Whether this user may know a row is there.
   * @param {object} request The request flags.
   * @param {string} tokenId Row key.
   * @returns {boolean} Whether they may.
   */
  static knowsRow(request, tokenId) {
    const row = request.rows[tokenId];
    if (game.user.isGM || fromUuidSync(row.actorUuid)?.isOwner) return true;
    return request.rollMode !== 'self' && !rowToken(tokenId, row)?.hidden;
  }

  /**
   * A request's flag data with only the rows this user may know about.
   * @param {ChatMessage} message The card.
   * @returns {object|null} Request, or null when the message is not a request card.
   */
  static known(message) {
    const request = Requests.data(message);
    if (!request || game.user.isGM) return request;
    return { ...request, rows: Object.fromEntries(Object.entries(request.rows).filter(([tokenId]) => Requests.knowsRow(request, tokenId))) };
  }

  /**
   * A request's flag data as this device shows it.
   * @param {ChatMessage} message The card.
   * @returns {object|null} Request, or null when the message is not a request card.
   */
  static shown(message) {
    const request = Requests.known(message);
    if (!request || !Requests.#rolling.size) return request;
    return { ...request, rows: Object.fromEntries(Object.entries(request.rows).map(([tokenId, row]) => [tokenId, Requests.#rolling.get(`${message.id}.${tokenId}`) ?? row])) };
  }

  /**
   * Whether this user can read the total of a card's row.
   * @param {object} request The request flags.
   * @param {string} tokenId Row key.
   * @returns {boolean} Whether it shows.
   */
  static seesTotal(request, tokenId) {
    const row = request.rows[tokenId];
    if (row.total == null) return false;
    if (game.user.isGM || row.revealed) return true;
    const owner = !!fromUuidSync(row.actorUuid)?.isOwner;
    return !!{ public: true, gm: owner, self: owner }[request.rollMode] && !Requests.hidesTotal(request, tokenId);
  }

  /**
   * Whether this user sees an NPC's total as "?".
   * @param {object} request The request flags.
   * @param {string} tokenId Row key.
   * @returns {boolean} Whether the total is hidden.
   */
  static hidesTotal(request, tokenId) {
    const row = request.rows[tokenId];
    if (!row.npc) return false;
    if (!game.modules.get('midi-qol')?.active) {
      if (!['request', 'stealth'].includes(request.kind)) return false;
      const combatant = rowToken(tokenId, row)?.combatant;
      return combatant ? !canSee(game.user, combatant, 'name') : Requests.keptMask(row) != null;
    }
    const config = game.settings.get('midi-qol', 'ConfigSettings') ?? {};
    return !['full', 'none'].includes(config.gmAttackDisplay ?? config.hideRollDetails ?? 'none');
  }

  /**
   * A request's flag data.
   * @param {ChatMessage} message The card.
   * @returns {object|null} Request, or null when the message is not a request card.
   */
  static data(message) {
    return message?.getFlag(MODULE.ID, MODULE.FLAGS.REQUEST) ?? null;
  }

  /**
   * Label of a request type id, named through its group's format when it has one.
   * @param {string} type Type id.
   * @returns {string} Localized label.
   */
  static typeLabel(type) {
    if (type === Requests.INITIATIVE) return _loc('ROLLCALL.Request.Type.Initiative');
    for (const group of getAdapter().requestTypes()) {
      if (!(type in group.options)) continue;
      const name = _loc(group.options[type]);
      return group.format ? _loc(group.format, { name }) : name;
    }
    return type?.startsWith('dice:') ? type.slice(5) : type;
  }

  /**
   * Whether a row's actor can roll a type.
   * @param {object} row The row.
   * @param {Actor} actor The row's actor.
   * @param {string} type Request type id.
   * @returns {boolean} Whether it can.
   */
  static canRoll(row, actor, type) {
    return type === Requests.INITIATIVE ? !!row.combatantId : getAdapter().canRequest(actor, type);
  }

  /**
   * The type a row rolls when its roller picked none: its own, else the first offered one its actor can roll.
   * @param {object} request The request flags.
   * @param {object} row The row.
   * @param {Actor} actor The row's actor.
   * @returns {string} Request type id.
   */
  static #defaultType(request, row, actor) {
    if (row.type) return row.type;
    const offered = row.choices ?? request.types;
    return offered.find((type) => Requests.canRoll(row, actor, type)) ?? offered[0];
  }

  /**
   * Post a request card and wait for every row to roll.
   * @param {Array<TokenDocument|Token|string|object>} tokens Tokens, token uuids, token ids, or `{ token, advantage, disadvantage }`.
   * @param {object} [options] Request options.
   * @param {string|string[]|object|object[]} [options.types] Type ids, or Midi-style `{ type, key }` requests.
   * @param {string|string[]|object} [options.request] Alias of `types`.
   * @param {number|null} [options.dc] DC.
   * @param {boolean} [options.showDC] Whether players see the DC and pass or fail marks.
   * @param {string} [options.flavor] Header text.
   * @param {string} [options.rollMode] Message mode deciding who sees totals.
   * @param {boolean} [options.silent] Skip the request sound.
   * @param {boolean} [options.rollNpcs] Roll the NPC rows right away.
   * @param {string} [options.group] Group check rule for checks: `majority` or `average`.
   * @param {boolean} [options.death] Post as a turn's death save notice.
   * @param {string[]} [options.whisper] User ids to whisper the card to.
   * @param {string} [options.title] Heading in place of the roll names.
   * @param {string} [options.kind] `stealth` compares the totals with observers' passive scores.
   * @param {Array<TokenDocument|string>} [options.observers] Observers of a stealth request.
   * @param {{message: string, item: string}} [options.origin] Item card the request came from.
   * @param {object} [options.outcome] `{ status, target: 'failed'|'passed', remove }` once every row has rolled.
   * @param {string} [options.source] The caller's own id, repeated in the rolled hook.
   * @param {object} [options.rollConfig] Extra roll configuration for the system's roll, as plain data. dnd5e only.
   * @returns {Promise<{message: ChatMessage, results: object[], cancelled: boolean, skipped: string[]}|null>} Results once every row has rolled, or null when nothing was posted.
   */
  static async requestRoll(tokens, options = {}) {
    if (!game.user.isGM || !Requests.enabled) return null;
    const types = Requests.#normalizeTypes(options.types ?? options.request);
    const modes = new Map();
    const documents = [];
    const skipped = [];
    for (const entry of tokens) {
      const plain = !entry || typeof entry === 'string' || entry instanceof foundry.abstract.Document || entry.document || !('token' in entry);
      const given = plain ? entry : entry.token;
      const token = tokenDocument(given);
      if (!token?.actor || !types.some((type) => (type === Requests.INITIATIVE ? Requests.#unrolled(token) : getAdapter().canRequest(token.actor, type)))) {
        skipped.push(token?.uuid ?? given);
        continue;
      }
      if (!plain) modes.set(token.id, Requests.#modeOf(entry));
      documents.push(token);
    }
    if (!types.length || !documents.length) return null;
    const combat = types.includes(Requests.INITIATIVE) ? game.combat : null;
    const rows = Object.fromEntries(
      documents.map((token) => {
        const combatant = combat && Requests.#unrolled(token);
        return [
          token.id,
          Requests.#row(token, {
            type: types.length === 1 ? types[0] : null,
            mode: modes.get(token.id) ?? null,
            ...(combatant && { combatId: combat.id, combatantId: combatant.id })
          })
        ];
      })
    );
    const stealth = options.kind === 'stealth' ? getAdapter().stealthRequest() : null;
    const request = {
      kind: stealth ? 'stealth' : 'request',
      ...(combat ? { combatId: combat.id } : {}),
      observers: stealth ? Requests.#observers(documents, options.observers, stealth) : null,
      types,
      dc: Number.isNumeric(options.dc) ? Number(options.dc) : null,
      showDC: !!options.showDC,
      flavor: options.flavor ?? '',
      rollMode: Requests.#rollMode(types, options.rollMode ?? 'public'),
      silent: !!options.silent,
      group: ['majority', 'average'].includes(options.group) && !types.some((type) => type.startsWith('save:')) ? options.group : null,
      death: !!options.death,
      source: options.source ?? null,
      rollConfig: options.rollConfig ?? null,
      origin: options.origin ?? null,
      title: options.title ?? null,
      outcome: options.outcome?.status
        ? { status: options.outcome.status, target: options.outcome.target === 'passed' ? 'passed' : 'failed', remove: !!options.outcome.remove, applied: false, undone: false }
        : null,
      rows
    };
    const message = await Requests.#post(request, options.whisper);
    if (options.rollNpcs) Requests.rollAll(message, true);
    return { ...(await Requests.wait(message)), skipped };
  }

  /**
   * The message mode of a request.
   * @param {string[]} types Request type ids.
   * @param {string} asked The mode asked for.
   * @returns {string} The mode.
   */
  static #rollMode(types, asked) {
    if (!types.some((type) => ['death', 'recovery'].includes(type)) || !suiteEnabled(MODULE.SUITES.PRIVACY)) return asked;
    const forced = game.settings.get(MODULE.ID, MODULE.SETTINGS.DEATH_SAVE_MODE);
    return asked === 'public' || forced === 'blind' ? forced : asked;
  }

  /**
   * The row mode of a token entry's advantage and disadvantage.
   * @param {{advantage: boolean|undefined, disadvantage: boolean|undefined}} entry The entry.
   * @returns {string|null} `advantage`, `disadvantage`, `normal` when they cancel out, or null when neither is set.
   */
  static #modeOf({ advantage, disadvantage }) {
    if (advantage == null && disadvantage == null) return null;
    if (!!advantage === !!disadvantage) return 'normal';
    return advantage ? 'advantage' : 'disadvantage';
  }

  /**
   * A token's combatant in the active combat while it has no initiative.
   * @param {TokenDocument} token The token.
   * @returns {Combatant|null|undefined} The combatant.
   */
  static #unrolled(token) {
    const combatant = game.combat?.combatants.find((entry) => entry.tokenId === token.id);
    return combatant?.initiative == null ? combatant : null;
  }

  /**
   * A request row for a token.
   * @param {TokenDocument} token The token.
   * @param {object} data The row's own fields.
   * @returns {object} Row.
   */
  static #row(token, data) {
    return { actorUuid: token.actor.uuid, sceneId: token.parent?.id ?? null, npc: !token.actor.hasPlayerOwner, ...data, total: null };
  }

  /**
   * Create a request card.
   * @param {object} request The request flags.
   * @param {string[]} [whisper] User ids to whisper it to.
   * @returns {Promise<ChatMessage>} The card.
   */
  static #post(request, whisper = []) {
    return ChatMessage.create({
      content: '<p></p>',
      whisper,
      speaker: { alias: _loc('ROLLCALL.Request.Title') },
      flags: { [MODULE.ID]: { [MODULE.FLAGS.REQUEST]: request } }
    });
  }

  /**
   * Observers of a stealth request with their passive values.
   * @param {TokenDocument[]} sneakers Sneaking tokens.
   * @param {Array<TokenDocument|string>|undefined} given Observers passed in.
   * @param {{observerValue: Function}} stealth The adapter's stealth request.
   * @returns {{tokenId: string, actorUuid: string, sceneId: string|null, npc: boolean, passive: number}[]} Observers.
   */
  static #observers(sneakers, given, stealth) {
    const ids = new Set(sneakers.map((token) => token.id));
    const targets = [...game.user.targets].map((token) => token.document).filter((token) => !ids.has(token.id));
    const sides = new Set(sneakers.map((token) => token.disposition));
    const opponents = () => (canvas.scene?.tokens ?? []).filter((token) => token.actor && !token.actor.hasPlayerOwner && !ids.has(token.id) && !sides.has(token.disposition));
    const tokens = given?.length ? given.map(tokenDocument) : targets.length ? targets : opponents();
    return tokens
      .filter((token) => token?.actor)
      .map((token) => ({
        tokenId: token.id,
        actorUuid: token.actor.uuid,
        sceneId: token.parent?.id ?? null,
        npc: !token.actor.hasPlayerOwner,
        passive: stealth.observerValue(token.actor) ?? null
      }))
      .filter((observer) => observer.passive != null);
  }

  /**
   * Post a contest between two sides and wait for the winner. Each side's best total stands for it.
   * @param {TokenDocument|Token|string|Array} a First side: one token or several.
   * @param {TokenDocument|Token|string|Array} b Second side: one token or several.
   * @param {object} [options] Contest options.
   * @param {string|string[]} [options.typeA] First side's type id, or several for its roller to pick from.
   * @param {string|string[]} [options.typeB] Second side's type ids, defaulting to the first's.
   * @param {object} [options.outcome] Status the first side's win applies: `{ status, target: 'A'|'B', remove }`.
   * @param {string} [options.title] Card title, such as the common contest's name.
   * @param {string} [options.flavor] Header text.
   * @param {string} [options.rollMode] Message mode deciding who sees totals.
   * @param {Combat} [options.combat] The combat whose first side it decides.
   * @returns {Promise<{message: ChatMessage, winner: string|null, results: object[], cancelled: boolean}|null>} Results once both sides have rolled.
   */
  static async contestedRoll(a, b, { typeA, typeB, outcome = null, title = null, flavor = '', rollMode = 'public', combat = null } = {}) {
    if (!game.user.isGM || !Requests.enabled) return null;
    const sideA = [a]
      .flat()
      .map(tokenDocument)
      .filter((token) => token?.actor);
    const sideB = [b]
      .flat()
      .map(tokenDocument)
      .filter((token) => token?.actor && !sideA.some((other) => other.id === token.id));
    const typesA = [typeA ?? []].flat().filter(Boolean);
    const typesB = typeB == null ? typesA : [typeB].flat().filter(Boolean);
    if (!sideA.length || !sideB.length || !typesA.length || !typesB.length) return null;
    const row = (token, types, side) => Requests.#row(token, { side, type: types.length === 1 ? types[0] : null, choices: types.length > 1 ? types : null });
    const request = {
      kind: 'contest',
      ...(combat && { faceOff: combat.id }),
      title,
      types: [...new Set([...typesA, ...typesB])],
      dc: null,
      showDC: false,
      flavor,
      rollMode,
      silent: false,
      outcome: outcome?.status ? { status: outcome.status, target: outcome.target === 'A' ? 'A' : 'B', remove: !!outcome.remove, applied: false, undone: false } : null,
      rows: Object.fromEntries([...sideA.map((token) => [token.id, row(token, typesA, 'A')]), ...sideB.map((token) => [token.id, row(token, typesB, 'B')])])
    };
    const result = await Requests.wait(await Requests.#post(request));
    return { ...result, winner: Requests.winner(Requests.data(result.message)) };
  }

  /**
   * The tokens an outcome lands on: every token on a contest's target side, or a request's failed or passed rows.
   * @param {object} request The request flags.
   * @returns {{tokenId: string, actor: Actor|null}[]} Targets.
   */
  static outcomeTargets(request) {
    if (!request?.outcome) return [];
    return Object.entries(request.rows)
      .filter(([, row]) => (request.kind === 'contest' ? row.side === request.outcome.target : row.passed === (request.outcome.target === 'passed')))
      .map(([tokenId, row]) => ({ tokenId, actor: rowActor(tokenId, row) }));
  }

  /**
   * Apply an outcome once a contest's first side wins or every request row has rolled, or undo it. GM only.
   * @param {ChatMessage} message The card.
   * @param {boolean} [undo] Reverse an applied outcome.
   * @returns {Promise<ChatMessage|undefined>} The update.
   */
  static async applyOutcome(message, undo = false) {
    const request = Requests.data(message);
    const outcome = request?.outcome;
    if (!game.user.isGM || !outcome) return;
    const ready = request.kind === 'contest' ? request.rows[Requests.winner(request)]?.side === 'A' : Requests.isComplete(message);
    if (undo ? !outcome.applied : outcome.applied || outcome.undone || !ready) return;
    for (const { actor } of Requests.outcomeTargets(request)) await actor?.toggleStatusEffect(outcome.status, { active: outcome.remove === undo });
    return message.update({ [requestPath('outcome')]: { applied: !undo, undone: undo } });
  }

  /**
   * Token id of a contest's winner: the best total of the side whose best is higher, or the GM's ruling on a tie.
   * @param {object} request The request flags.
   * @returns {string|null} Winning row key, or null while unrolled or tied without a ruling.
   */
  static winner(request) {
    if (request?.kind !== 'contest') return null;
    const rows = Object.entries(request.rows);
    if (rows.some(([, row]) => row.total == null)) return null;
    const best = (side) => rows.filter(([, row]) => row.side === side).reduce((top, entry) => (!top || entry[1].total > top[1].total ? entry : top), null);
    const [bestA, bestB] = [best('A'), best('B')];
    if (bestA[1].total === bestB[1].total) return request.winner ?? null;
    return bestA[1].total > bestB[1].total ? bestA[0] : bestB[0];
  }

  /**
   * Rule a tied contest for one side. GM only.
   * @param {ChatMessage} message The card.
   * @param {string} tokenId Winning row key.
   * @returns {Promise<ChatMessage|undefined>} The outcome update.
   */
  static async rule(message, tokenId) {
    if (!game.user.isGM) return;
    await message.update({ [requestPath('winner')]: tokenId });
    return Requests.applyOutcome(message);
  }

  /**
   * Wait for a request card to finish.
   * @param {ChatMessage} message The card.
   * @returns {Promise<{message: ChatMessage, results: object[], cancelled: boolean}>} Results.
   */
  static wait(message) {
    return new Promise((resolve) => {
      if (Requests.isComplete(message)) return resolve({ message, results: Requests.results(message), cancelled: false });
      const done = Hooks.on(MODULE.HOOKS.REQUEST_COMPLETE, (finished, results) => {
        if (finished.id !== message.id) return;
        Hooks.off(MODULE.HOOKS.REQUEST_COMPLETE, done);
        Hooks.off('deleteChatMessage', gone);
        resolve({ message: finished, results, cancelled: false });
      });
      const gone = Hooks.on('deleteChatMessage', (deleted) => {
        if (deleted.id !== message.id) return;
        Hooks.off(MODULE.HOOKS.REQUEST_COMPLETE, done);
        Hooks.off('deleteChatMessage', gone);
        resolve({ message, results: Requests.results(message), cancelled: true });
      });
    });
  }

  /**
   * Type ids from the forms the API accepts.
   * @param {string|string[]|object|object[]} types Requested types.
   * @returns {string[]} Type ids.
   */
  static #normalizeTypes(types) {
    return [types ?? []]
      .flat()
      .map((type) => (typeof type === 'string' || !type?.key ? (type?.type ?? type) : `${type.type}:${type.key}`))
      .filter(Boolean);
  }

  /**
   * Rows as results, every one for a GM.
   * @param {ChatMessage} message The card.
   * @returns {object[]} One result per row this user may know about.
   */
  static results(message) {
    return Object.entries(Requests.known(message)?.rows ?? {}).map(([tokenId, row]) => ({
      tokenId,
      actorUuid: row.actorUuid,
      type: row.type,
      total: row.total,
      passed: row.passed ?? null,
      degree: row.degree ?? null,
      natural: row.natural ?? null,
      mode: row.mode ?? null,
      roll: row.roll ?? null
    }));
  }

  /**
   * Whether every row this user may know about has a result.
   * @param {ChatMessage} message The card.
   * @param {object|null} [request] Its flag data, as known or as shown.
   * @returns {boolean} Whether it is complete.
   */
  static isComplete(message, request = Requests.known(message)) {
    const rows = Object.values(request?.rows ?? {});
    return rows.length > 0 && rows.every((row) => row.total != null);
  }

  /**
   * Roll a row on this client, through the system's own roll, and send the result to the primary GM.
   * @param {ChatMessage} message The card.
   * @param {string} tokenId Row key.
   * @param {object} [options] Roll options.
   * @param {string} [options.type] Chosen type, when the request offers several.
   * @param {boolean} [options.advantage] Roll with advantage.
   * @param {boolean} [options.disadvantage] Roll with disadvantage.
   * @param {Event} [options.event] The click, whose modifier keys invert the dialog bypass.
   * @param {boolean} [options.fastForward] Skip the roll dialog regardless of the setting.
   * @returns {Promise<void>} Resolves once the roll is sent.
   */
  static async rollRow(message, tokenId, { type, advantage = false, disadvantage = false, event, fastForward } = {}) {
    const request = Requests.data(message);
    const row = request?.rows[tokenId];
    const actor = row && fromUuidSync(row.actorUuid);
    if (!actor?.isOwner || row.total != null) return;
    if (!game.users.activeGM) return ui.notifications.warn('ROLLCALL.Request.NoGM', { localize: true });
    const chosen = type ?? Requests.#defaultType(request, row, actor);
    if (!(row.choices ?? request.types).includes(chosen)) return;
    if (chosen === Requests.INITIATIVE) {
      const combatant = game.combats.get(row.combatId)?.combatants.get(row.combatantId);
      if (!combatant) return ui.notifications.warn('ROLLCALL.Request.CombatGone', { localize: true });
      return getAdapter().rollInitiative(combatant, { advantage, disadvantage, fastForward: Requests.#skipsDialog(event, fastForward) || advantage || disadvantage });
    }
    const makeRoll = () => getAdapter().requestRoll(actor, chosen, Requests.#rollOptions(request, row, { advantage, disadvantage, event, fastForward }));
    const roll = await (chosen === 'death' ? withHeldTally(actor, makeRoll) : makeRoll());
    if (!roll) return;
    Requests.#send(message, tokenId, chosen, roll, { dice: foundry.utils.randomID() });
  }

  /**
   * Options for the adapter's roll of a row: the roller's own advantage or disadvantage, else the row's mode.
   * @param {object} request The request flags.
   * @param {object} row The row.
   * @param {object} options As `rollRow`.
   * @param {boolean} [options.advantage] The roller chose advantage.
   * @param {boolean} [options.disadvantage] The roller chose disadvantage.
   * @param {Event} [options.event] The click.
   * @param {boolean} [options.fastForward] Skip the roll dialog.
   * @returns {object} Adapter options.
   */
  static #rollOptions(request, row, { advantage, disadvantage, event, fastForward }) {
    return {
      dc: request.dc,
      fastForward: Requests.#skipsDialog(event, fastForward),
      ...(advantage || disadvantage ? { advantage, disadvantage } : Requests.#MODES[row.mode]),
      rollMode: request.rollMode,
      rollConfig: request.rollConfig,
      event
    };
  }

  /**
   * Whether a roll skips the system's dialog. Modifier keys invert the setting.
   * @param {Event} [event] The click.
   * @param {boolean} [fastForward] Skip or show the dialog regardless of the setting.
   * @returns {boolean} Whether to skip.
   */
  static #skipsDialog(event, fastForward) {
    const modifier = !!(event?.shiftKey || event?.altKey || event?.ctrlKey || event?.metaKey);
    return fastForward ?? game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_BYPASS_DIALOG) !== modifier;
  }

  /**
   * Send a row's roll to the primary GM, or write it when this client is the primary GM.
   * @param {ChatMessage} message The card.
   * @param {string} tokenId Row key.
   * @param {string} type The rolled type.
   * @param {Roll} roll The roll.
   * @param {object|null} extra Reroll or grab details.
   * @returns {Promise|undefined} The write.
   */
  static #send(message, tokenId, type, roll, extra) {
    if (ATLAS.isPrimaryGM) return Requests.#onRelayedRoll(message.id, tokenId, type, roll.toJSON(), extra, { userId: game.user.id });
    Requests.#relay.broadcast(MODULE.RELAY.REQUEST_ROLL, message.id, tokenId, type, roll.toJSON(), extra);
  }

  /**
   * Reroll a rolled row and keep the new, higher or lower total. Owners get one reroll per row; GMs any number.
   * A group row rerolls once and every member keeps the same result.
   * @param {ChatMessage} message The card.
   * @param {string|string[]} tokenIds Row key, or a group's row keys.
   * @param {object} options Reroll options.
   * @param {string} options.keep `new`, `best` or `worst`.
   * @param {boolean} [options.heroPoint] Spend a hero point through the adapter and keep the new roll.
   * @returns {Promise<void>} Resolves once every member keeps the result.
   */
  static async rerollRow(message, tokenIds, { keep, heroPoint = false }) {
    const ids = [tokenIds].flat();
    const request = Requests.data(message);
    if (ids.length > 1 && !Requests.#sharesRolls(request)) {
      for (const tokenId of ids) await Requests.rerollRow(message, tokenId, { keep, heroPoint });
      return;
    }
    const row = request?.rows[ids[0]];
    const actor = row && fromUuidSync(row.actorUuid);
    if (!actor?.isOwner || !row.roll || (row.reroll && !game.user.isGM)) return;
    if (!game.users.activeGM) return ui.notifications.warn('ROLLCALL.Request.NoGM', { localize: true });
    if (heroPoint && !(await getAdapter().spendReroll?.(actor))) return ui.notifications.warn('ROLLCALL.Request.NoHeroPoints', { localize: true });
    const roll = await Roll.fromData(row.roll).reroll();
    delete roll.options.degreeOfSuccess;
    delete roll.options.rollCallSettled;
    const dice = foundry.utils.randomID();
    for (const tokenId of ids) if (request.rows[tokenId]?.roll) await Requests.#send(message, tokenId, row.type, roll, { keep: heroPoint ? 'new' : keep, heroPoint, dice });
  }

  /** @type {{message: ChatMessage, tokenId: string, ids: string[], controller: AbortController}|null} Row waiting for a grabbed chat roll. */
  static #grab = null;

  /**
   * Start or cancel pulling a chat roll into an unrolled row. GM only.
   * @param {ChatMessage} message The card.
   * @param {string|string[]} tokenIds Row key, or a group's row keys.
   */
  static grab(message, tokenIds) {
    const ids = [tokenIds].flat();
    const tokenId = ids[0];
    const same = Requests.#grab?.message === message && Requests.#grab?.tokenId === tokenId;
    Requests.#endGrab();
    if (!game.user.isGM || same) return;
    const onClick = (event) => {
      const element = event.target.closest('.chat-message[data-message-id]');
      if (!element || element.dataset.messageId === message.id) return;
      event.preventDefault();
      event.stopPropagation();
      Requests.#takeGrab(game.messages.get(element.dataset.messageId));
    };
    const onKey = (event) => event.key === 'Escape' && Requests.#endGrab();
    const controller = new AbortController();
    document.addEventListener('click', onClick, { capture: true, signal: controller.signal });
    document.addEventListener('keydown', onKey, { signal: controller.signal });
    document.body.classList.add('rc-grabbing');
    Requests.#grab = { message, tokenId, ids, controller };
    const row = Requests.data(message).rows[tokenId];
    const actorId = fromUuidSync(row.actorUuid)?.id;
    for (const element of document.querySelectorAll('.chat-message[data-message-id]')) {
      const source = game.messages.get(element.dataset.messageId);
      element.classList.toggle('rc-grab-match', !!source?.rolls.length && (source.speaker.token === tokenId || source.speaker.actor === actorId));
    }
    for (const content of document.querySelectorAll(`.chat-message[data-message-id="${message.id}"] .message-content`)) Requests.markGrab(message, content);
  }

  /**
   * Show a card's armed row while a grab waits for a chat roll.
   * @param {ChatMessage} message The card.
   * @param {HTMLElement} content The card's rendered content.
   */
  static markGrab(message, content) {
    if (Requests.#grab?.message.id !== message.id) return;
    const row = content.querySelector(`.rc-request-row[data-token-id="${Requests.#grab.tokenId}"]`);
    if (!row) return;
    row.classList.add('is-grabbing');
    const sub = row.querySelector('.rc-request-sub');
    if (sub) sub.textContent = _loc('ROLLCALL.Request.GrabHint');
    const cancel = Object.assign(document.createElement('button'), { type: 'button', className: 'rc-request-icon rc-btn-icon', innerHTML: '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' });
    cancel.dataset.rcAction = 'cancelGrab';
    cancel.dataset.tooltip = 'ATLAS.Common.Cancel';
    cancel.ariaLabel = _loc('ATLAS.Common.Cancel');
    row.querySelector('.rc-request-roll')?.replaceWith(cancel);
  }

  /** Stop grabbing. */
  static #endGrab() {
    const message = Requests.#grab?.message;
    Requests.#grab?.controller.abort();
    Requests.#grab = null;
    document.body.classList.remove('rc-grabbing');
    for (const element of document.querySelectorAll('.rc-grab-match')) element.classList.remove('rc-grab-match');
    if (message) ui.chat.updateMessage(message);
  }

  /**
   * Fill the grabbing row with a chat message's roll.
   * @param {ChatMessage} source The clicked message.
   * @returns {Promise<void>} Resolves once the grabbed rolls are sent.
   */
  static async #takeGrab(source) {
    const roll = source?.rolls[0];
    if (!roll) {
      ui.notifications.info('ROLLCALL.Request.GrabNoRoll', { localize: true });
      return;
    }
    const { message, ids } = Requests.#grab;
    Requests.#endGrab();
    const request = Requests.data(message);
    const saveCounted = getAdapter().messageOutcome(source)?.save != null;
    for (const tokenId of ids) {
      const row = request?.rows[tokenId];
      if (row && row.total == null) await Requests.#send(message, tokenId, Requests.#defaultType(request, row, fromUuidSync(row.actorUuid)), roll, { grabbed: true, saveCounted });
    }
    if (game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_DELETE_GRABBED)) source.delete();
  }

  /**
   * The 3D dice a freshly written row waits for on this client.
   * @param {ChatMessage} message The card.
   * @param {string} tokenId Row key.
   * @param {{id: string, roll: object, userId: string}|null} dice The thrown roll.
   * @returns {Promise<void>|null} Settles when they land, or null when none roll here.
   */
  static #rowDice(message, tokenId, dice) {
    const request = Requests.data(message);
    const row = request.rows[tokenId];
    if (row.type === Requests.INITIATIVE) {
      const combat = game.combats.get(row.combatId);
      const combatant = combat?.combatants.get(row.combatantId);
      return combatant && initiativeRolling(combatant) ? initiativeLanded(combatant) : null;
    }
    if (!dice || !Requests.seesTotal(request, tokenId)) return null;
    if (Requests.#thrown.has(dice.id)) return Requests.#thrown.get(dice.id);
    if (row.type === 'recovery' && !row.reroll) {
      const actor = rowActor(tokenId, row);
      const posted = game.messages.contents.findLast((entry) => getAdapter().isDeathSave(entry) && entry.speakerActor === actor);
      return posted && diceRolling(posted) ? messageDice(posted) : null;
    }
    const roll = Roll.fromData(dice.roll);
    if (!roll.dice.length || roll.dice.every((die) => die.results.every((result) => result.hidden))) return null;
    const speaker = { scene: row.sceneId, token: tokenId, actor: rowActor(tokenId, row)?.id ?? null };
    const thrown = throwDice(roll, game.users.get(dice.userId), speaker, request.rollMode !== 'public');
    if (!thrown) return null;
    Requests.#thrown.set(dice.id, thrown);
    thrown.then(() => Requests.#thrown.delete(dice.id));
    if (row.type === 'death') holdDeathTally(rowActor(tokenId, row), null, thrown);
    return thrown;
  }

  /**
   * Write a rolled row on the primary GM after checking the sender owns it.
   * @param {string} messageId Card id.
   * @param {string} tokenId Row key.
   * @param {string} type The rolled type.
   * @param {object} rollData The roll's JSON.
   * @param {object|null} extra Reroll or grab details.
   * @param {{userId: string}} meta Relay metadata.
   * @returns {Promise|undefined} The queued write.
   */
  static #onRelayedRoll(messageId, tokenId, type, rollData, extra, meta) {
    if (!ATLAS.isPrimaryGM) return;
    return Requests.#queue(async () => {
      const message = game.messages.get(messageId);
      const request = Requests.data(message);
      const row = request?.rows[tokenId];
      const user = game.users.get(meta?.userId);
      const actor = row && fromUuidSync(row.actorUuid);
      if (!actor || !user || !(row.choices ?? request.types).includes(type) || !actor.testUserPermission(user, 'OWNER')) return;
      const reroll = !!extra?.keep;
      if (reroll ? row.total == null || !row.roll || (row.reroll && !user.isGM) : row.total != null) return;
      if (extra?.grabbed && !user.isGM) return;
      let roll = Roll.fromData(rollData);
      const options = {
        rollCallRow: tokenId,
        rollCallBefore: foundry.utils.deepClone(row),
        rollCallDice: extra?.dice ? { id: extra.dice, roll: rollData, userId: user.id } : null,
        rollCallRepeat: !!extra?.grabbed,
        rollCallSaveCounted: !!extra?.saveCounted
      };
      let changes = { type, grabbed: !!extra?.grabbed };
      if (reroll) {
        const first = Roll.fromData(row.roll);
        const keepNew = { new: true, best: roll.total >= first.total, worst: roll.total <= first.total }[extra.keep];
        changes.reroll = { total: keepNew ? first.total : roll.total, keep: extra.keep, heroPoint: !!extra.heroPoint };
        if (!keepNew) {
          [roll, rollData] = [first, row.roll];
          options.rollCallRepeat = options.rollCallSaveCounted = true;
        }
      }
      changes = { ...changes, roll: rollData, total: roll.total, ...getAdapter().rollOutcome(roll, request.dc, type) };
      const moves = reroll && request.outcome?.applied;
      if (moves) await Requests.applyOutcome(message, true);
      return message.update({ [requestPath('rows', tokenId)]: changes, ...(moves && { [requestPath('outcome')]: { applied: false, undone: false } }) }, options);
    });
  }

  /**
   * Fire the rolled and complete hooks once the row is written and its dice land.
   * @param {ChatMessage} message The card.
   * @param {object} _changes The update.
   * @param {object} options Update options.
   */
  static async #onUpdateMessage(message, _changes, options) {
    const tokenId = options.rollCallRow;
    if (!tokenId || !(game.user.isGM || message.visible) || !Requests.knowsRow(Requests.data(message), tokenId)) return;
    const dice = Requests.#rowDice(message, tokenId, options.rollCallDice);
    if (dice) {
      const key = `${message.id}.${tokenId}`;
      const held = { ...(Requests.#rolling.get(key) ?? options.rollCallBefore), rolling: true };
      Requests.#rolling.set(key, held);
      const landed = diceOrHidden(dice);
      const combat = game.combats.get(Requests.data(message).faceOff);
      if (combat) holdTurns(key, combat, landed);
      await landed;
      if (Requests.#rolling.get(key) === held) Requests.#rolling.delete(key);
      if (!game.messages.has(message.id)) return;
      ui.chat.updateMessage(message);
    }
    const { rows, source } = Requests.data(message);
    Hooks.callAll(MODULE.HOOKS.REQUEST_ROLLED, message, { tokenId, source: source ?? null, repeat: !!options.rollCallRepeat, saveCounted: !!options.rollCallSaveCounted, ...rows[tokenId] });
    if (!Requests.isComplete(message) || [...Requests.#rolling.keys()].some((key) => key.startsWith(`${message.id}.`))) return;
    Hooks.callAll(MODULE.HOOKS.REQUEST_COMPLETE, message, Requests.results(message));
    if (ATLAS.isPrimaryGM) Requests.#queue(() => Requests.applyOutcome(message));
  }

  /**
   * Play the request sound for players asked to roll.
   * @param {ChatMessage} message The new message.
   */
  static #onCreateMessage(message) {
    const request = Requests.data(message);
    if (!request || request.silent || game.user.isGM) return;
    if (Object.values(request.rows).some((row) => fromUuidSync(row.actorUuid)?.isOwner)) playSound(MODULE.SETTINGS.SOUND_REQUEST);
  }

  /**
   * Set a row's pass or fail mark by hand, moving a request's outcome to match. GM only.
   * @param {ChatMessage} message The card.
   * @param {string|string[]} tokenIds Row key, or a group's row keys.
   * @returns {Promise<void>} Resolves once the outcome matches.
   */
  static async cycleMark(message, tokenIds) {
    const ids = [tokenIds].flat();
    const request = Requests.data(message);
    const row = request?.rows[ids[0]];
    if (!game.user.isGM || row?.total == null) return;
    const graded = row.degree != null;
    const order = graded ? [2, 3, 1, 0] : [true, false];
    const current = graded ? row.degree : row.passed;
    const next = order[(order.indexOf(current) + 1) % order.length];
    const changes = graded ? { degree: next, passed: next >= 2 } : { passed: next };
    const outcome = request.kind !== 'contest' && request.outcome;
    if (outcome?.applied) await Requests.applyOutcome(message, true);
    await message.update({
      ...Object.fromEntries(ids.map((tokenId) => [requestPath('rows', tokenId), changes])),
      ...(outcome ? { [requestPath('outcome')]: { applied: false, undone: false } } : {})
    });
    if (outcome) await Requests.applyOutcome(message);
  }

  /**
   * Show a blind row's total to players. GM only.
   * @param {ChatMessage} message The card.
   * @param {string|string[]} tokenIds Row key, or a group's row keys.
   * @returns {Promise<ChatMessage>|undefined} The update.
   */
  static reveal(message, tokenIds) {
    if (game.user.isGM) return message.update(Object.fromEntries([tokenIds].flat().map((tokenId) => [requestPath('rows', tokenId, 'revealed'), true])));
  }

  /**
   * Whether same-creature tokens on a card share one roll.
   * @param {object} request The request flags.
   * @returns {boolean} Whether they share one.
   */
  static #sharesRolls(request) {
    return !request.source && game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_GROUP_ROLL_ONCE);
  }

  /**
   * Key of the group a row folds into and rolls with: same-creature tokens rolling with the same advantage.
   * @param {object} request The request flags.
   * @param {string} tokenId Row key.
   * @param {object} row The row.
   * @returns {string|null} Group key, or null when the row stands alone.
   */
  static groupKey(request, tokenId, row) {
    const token = request.kind === 'contest' || request.death ? null : rowToken(tokenId, row);
    const key = token && getAdapter().tokenGroupKey(token);
    return key ? `${key}|${row.mode ?? ''}` : null;
  }

  /**
   * Make several rolls at once, or one after another.
   * @param {Function[]} rolls Each makes one roll.
   * @param {boolean} together Whether to make them at the same time.
   * @returns {Promise<void>} Resolves once every roll is sent.
   */
  static async #rollEach(rolls, together) {
    if (together) await Promise.all(rolls.map((roll) => roll()));
    else for (const roll of rolls) await roll();
  }

  /**
   * Roll a group of same-creature tokens as the GM.
   * @param {ChatMessage} message The card.
   * @param {string[]} tokenIds The group's token ids.
   * @param {object} [options] Roll options.
   * @param {boolean} [options.advantage] Roll with advantage.
   * @param {boolean} [options.disadvantage] Roll with disadvantage.
   * @param {Event} [options.event] The click, whose modifier keys invert the dialog bypass.
   * @param {boolean} [options.fastForward] Skip the roll dialog regardless of the setting.
   * @returns {Promise<void>} Resolves once each roll is sent.
   */
  static async rollGroup(message, tokenIds, { advantage = false, disadvantage = false, event, fastForward } = {}) {
    if (!game.user.isGM) return;
    const request = Requests.data(message);
    const waiting = tokenIds.filter((tokenId) => request?.rows[tokenId] && request.rows[tokenId].total == null);
    const first = request?.rows[waiting[0]];
    const actor = first && fromUuidSync(first.actorUuid);
    if (!actor) return;
    const type = Requests.#defaultType(request, first, actor);
    if (type === Requests.INITIATIVE || !Requests.#sharesRolls(request)) {
      const rolls = waiting.map((tokenId) => () => Requests.rollRow(message, tokenId, { advantage, disadvantage, event, fastForward }));
      return Requests.#rollEach(rolls, type !== Requests.INITIATIVE && Requests.#skipsDialog(event, fastForward));
    }
    const roll = await getAdapter().requestRoll(actor, type, Requests.#rollOptions(request, first, { advantage, disadvantage, event, fastForward }));
    if (!roll) return;
    const dice = foundry.utils.randomID();
    for (const tokenId of waiting) await Requests.#send(message, tokenId, type, roll, { dice });
  }

  /**
   * Roll every waiting row on a card, once per group of same-creature tokens.
   * @param {ChatMessage} message The card.
   * @param {boolean} npcsOnly Roll only rows no player owns.
   * @returns {Promise<void>} Resolves once every roll is sent.
   */
  static async rollAll(message, npcsOnly) {
    if (!game.user.isGM) return;
    const request = Requests.data(message);
    const waiting = Object.entries(request?.rows ?? {}).filter(([, row]) => row.total == null && (!npcsOnly || row.npc));
    const shared = request && Requests.#sharesRolls(request);
    const groups = Map.groupBy(waiting, ([tokenId, row]) => (shared && Requests.groupKey(request, tokenId, row)) || tokenId);
    const rolls = [...groups.values()].map((members) => {
      const ids = members.map(([tokenId]) => tokenId);
      return () => (ids.length > 1 ? Requests.rollGroup(message, ids, { fastForward: true }) : Requests.rollRow(message, ids[0], { fastForward: true }));
    });
    return Requests.#rollEach(rolls, !request?.types.includes(Requests.INITIATIVE));
  }

  /**
   * Select or target the tokens whose rows passed or failed.
   * @param {ChatMessage} message The card.
   * @param {'select'|'target'} mode Select the tokens or target them.
   * @param {boolean} passed Pick passed rows, otherwise failed ones.
   * @param {number} [degree] Pick rows of this degree of success instead.
   */
  static pickByOutcome(message, mode, passed, degree) {
    const ids = Object.entries(Requests.data(message)?.rows ?? {})
      .filter(([, row]) => (degree != null ? row.degree === degree : row.passed === passed))
      .map(([tokenId]) => tokenId)
      .filter((tokenId) => canvas.tokens.get(tokenId));
    if (mode === 'target') {
      canvas.tokens.setTargets(ids);
      return;
    }
    canvas.tokens.releaseAll();
    for (const tokenId of ids) canvas.tokens.get(tokenId).control({ releaseOthers: false });
  }
}
