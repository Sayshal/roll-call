import { MODULE } from '../constants.mjs';
import { baseAdapter, naturalD20, pip } from './base.mjs';

/** @type {Map<string, object>} Attacker of damage being applied on this client, by target uuid. */
const pendingSources = new Map();

/** DC by level, from level -1 to 25. */
const LEVEL_DCS = [13, 14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];

/** @type {object|null} The cover effect's data, read once. */
let coverSource = null;

/** The cover effect's choice by cover level. */
const COVER_CHOICES = { 1: { bonus: 1, level: 'lesser' }, 2: { bonus: 2, level: 'standard' }, 3: { bonus: 4, level: 'greater' } };

/** Request dialog presets as the system's DC adjustments. */
const DC_ADJUSTMENTS = { easy: -2, normal: 0, hard: 2, 'very-hard': 5 };

/**
 * The system's roll context on a chat message. pf2e and sf2e each keep it under their own id.
 * @param {ChatMessage} message The message.
 * @returns {object|undefined} Roll context, when the message has one.
 */
function rollContext(message) {
  return message.flags[game.system.id]?.context;
}

/**
 * The save and DC behind a card's save button.
 * @param {HTMLElement} [button] The button.
 * @param {ChatMessage} [message] The card.
 * @returns {{save: string, dc: number|null}|null} Save, or null when the button asks for none.
 */
function buttonSave(button, message) {
  const area = button?.dataset.action === 'roll-area-save';
  const save = area ? 'reflex' : button?.dataset.save;
  const dc = area ? message && rollContext(message)?.dc?.value : button?.dataset.dc;
  return save in CONFIG.PF2E.saves ? { save, dc: Number.isNumeric(dc) ? Number(dc) : null } : null;
}

/** @type {object} pf2e and sf2e overrides; unlisted members fall back to the base adapter. */
export const pf2eAdapter = {
  id: 'pf2e',

  /** Note whose item damage is being applied, and keep cover effects from showing floating text. */
  setup() {
    const effectClass = CONFIG.PF2E.Item.documentClasses.effect;
    const handleChange = effectClass?.prototype.handleChange;
    if (handleChange)
      effectClass.prototype.handleChange = function (change) {
        if (!this.getFlag(MODULE.ID, MODULE.FLAGS.COVER)) handleChange.call(this, change);
      };
    const patched = new Set();
    for (const actorClass of Object.values(CONFIG.PF2E.Actor.documentClasses)) {
      let proto = actorClass.prototype;
      while (proto && !Object.hasOwn(proto, 'applyDamage')) proto = Object.getPrototypeOf(proto);
      if (!proto || patched.has(proto)) continue;
      patched.add(proto);
      const applyDamage = proto.applyDamage;
      proto.applyDamage = function (options = {}) {
        const source = options.item?.actor;
        const type = options.damage?.instances?.reduce((top, part) => (part.total > (top?.total ?? 0) ? part : top), null)?.type ?? null;
        if (source) pendingSources.set(this.uuid, { source, amount: null, type, weapon: `${options.item.name} ${options.item.slug ?? ''}`, critical: options.damage?.options?.degreeOfSuccess === 3 });
        else pendingSources.delete(this.uuid);
        return applyDamage.call(this, options);
      };
    }
  },

  /**
   * The actor whose item dealt the damage being written, read once.
   * @param {Actor} actor The changed actor.
   * @param {object} options The update's options; the system marks its own undo there.
   * @returns {{source: Actor, amount: null, type: string|null, weapon: string|null, critical: boolean}|{undo: boolean}|null} Damage details.
   */
  damageSource(actor, options) {
    const source = pendingSources.get(actor.uuid) ?? null;
    pendingSources.delete(actor.uuid);
    return options.damageUndo ? { undo: true } : source;
  },

  /**
   * Critical successes on attack rolls and saving throw outcomes.
   * @param {ChatMessage} message The message.
   * @returns {{critical: boolean, save: boolean|null}|null} Outcome.
   */
  messageOutcome(message) {
    const context = rollContext(message);
    if (context?.type === 'attack-roll') return { critical: context.outcome === 'criticalSuccess', save: null };
    if (context?.type === 'saving-throw' && context.outcome) return { critical: false, save: ['success', 'criticalSuccess'].includes(context.outcome) };
    return null;
  },

  /**
   * Percent chance a check reaches at least a success.
   * @param {number} bonus The check's modifier.
   * @param {number} dc The DC.
   * @returns {number} Chance from 0 to 100.
   */
  passChance(bonus, dc) {
    return Array.fromRange(20, 1).filter((die) => pf2eAdapter.degreeOf(die + bonus, dc, die) >= 2).length * 5;
  },

  /**
   * Level-based DCs at the party's level: the active party's members, else the actors being asked, else level 1.
   * @param {Actor[]} [actors] The actors being asked to roll.
   * @returns {{label: string, dc: number}[]} Presets.
   */
  dcPresets(actors = []) {
    const members = game.actors.party?.members?.filter((actor) => actor.isOfType?.('character'));
    const levels = (members?.length ? members : actors).map((actor) => actor.level).filter(Number.isFinite);
    const level = Math.clamp(levels.length ? Math.round(levels.reduce((sum, value) => sum + value, 0) / levels.length) : 1, -1, 25);
    const base = LEVEL_DCS[level + 1] - (game.pf2e?.settings?.variants?.pwol?.enabled ? Math.max(level, 0) : 0);
    return Object.entries(DC_ADJUSTMENTS).map(([key, step]) => ({ label: _loc(CONFIG.PF2E.dcAdjustments[key]).titleCase(), dc: base + step }));
  },

  /**
   * Roll one combatant's initiative through the system's check, rolled twice for advantage or disadvantage.
   * @param {Combatant} combatant The combatant.
   * @param {object} [options] Roll options.
   * @param {boolean} [options.advantage] Keep the higher of two rolls.
   * @param {boolean} [options.disadvantage] Keep the lower of two rolls.
   * @param {boolean} [options.fastForward] Skip the system's roll dialog.
   * @returns {Promise<Combat>} The combat.
   */
  rollInitiative(combatant, { advantage, disadvantage, fastForward } = {}) {
    const rollTwice = advantage ? 'keep-higher' : disadvantage ? 'keep-lower' : false;
    return combatant.combat.rollInitiative([combatant.id], { skipDialog: !!fastForward, rollTwice });
  },

  /**
   * Whether an actor is a vehicle.
   * @param {Actor} actor The token's actor.
   * @returns {boolean} Vehicle state.
   */
  isVehicle(actor) {
    return actor?.type === 'vehicle';
  },

  /**
   * An actor's speed for a core movement action, in feet; walking, crawling and jumping use land speed.
   * @param {Actor} actor The token's actor.
   * @param {string} action Core movement action id.
   * @returns {{value: number, units: string}|null} Speed, or null when the actor has none for it.
   */
  movementSpeed(actor, action) {
    const value = actor?.system.movement?.speeds?.[['walk', 'crawl', 'jump'].includes(action) ? 'land' : action]?.value;
    return value ? { value, units: 'ft' } : null;
  },

  /**
   * Current hit points as a 0..1 fraction of max.
   * @param {Actor} actor The combatant's actor.
   * @returns {number|null} Fraction, or null when the actor has no max HP.
   */
  healthFraction(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp?.max ? Math.clamp(hp.value / hp.max, 0, 1) : null;
  },

  /**
   * Current and max hit points.
   * @param {Actor} actor The combatant's actor.
   * @returns {{value: number, max: number}|null} Hit points, or null when the actor has no max HP.
   */
  healthPool(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp?.max ? { value: Math.clamp(hp.value, 0, hp.max), max: hp.max } : null;
  },

  /**
   * Temporary hit points as a 0..1 fraction of max.
   * @param {Actor} actor The combatant's actor.
   * @returns {number|null} Fraction, or null when the actor has none.
   */
  tempFraction(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp?.max && hp.temp ? Math.clamp(hp.temp / hp.max, 0, 1) : null;
  },

  /**
   * Initiative without the system's tie-break decimal.
   * @param {Combatant} combatant The combatant.
   * @returns {number|null} Display value.
   */
  initiativeLabel(combatant) {
    return combatant.initiative == null ? null : Math.floor(combatant.initiative);
  },

  /**
   * The actor's level.
   * @param {Actor} actor The actor.
   * @returns {number|null} Level, or null when it has none.
   */
  challenge(actor) {
    return actor?.level ?? null;
  },

  /**
   * Hit points, temporary hit points and maximum.
   * @param {Actor} actor The actor.
   * @returns {{value: number, temp: number, max: number}|null} Values, or null when the actor has no HP.
   */
  healthValues(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp ? { value: hp.value ?? 0, temp: hp.temp ?? 0, max: hp.max ?? 0 } : null;
  },

  /**
   * Update paths that mean an actor's health changed.
   * @returns {string[]} Paths relative to the actor.
   */
  healthPaths() {
    return ['system.attributes.hp'];
  },

  /**
   * Perception, saves and skills, then plain dice.
   * @returns {{label: string, options: Object<string, string>}[]} Groups of type ids and labels.
   */
  requestTypes() {
    const options = (entries, kind) => Object.fromEntries(Object.entries(entries).map(([key, config]) => [`${kind}:${key}`, config.label ?? config]));
    return [
      { label: 'ROLLCALL.Request.Type.Other', options: { perception: 'PF2E.PerceptionLabel', recovery: 'PF2E.Check.Specific.Recovery' } },
      { label: 'ROLLCALL.Request.Type.Saves', format: 'ROLLCALL.Request.Type.SaveName', options: options(CONFIG.PF2E.saves, 'save') },
      { label: 'ROLLCALL.Request.Type.Skills', options: options(CONFIG.PF2E.skills, 'skill') },
      ...baseAdapter.requestTypes()
    ];
  },

  /**
   * Perception, save or skill modifier.
   * @param {Actor} actor The actor.
   * @param {string} type Request type id.
   * @returns {number|null} Modifier.
   */
  requestBonus(actor, type) {
    const [kind, key] = type.split(':');
    return { perception: actor.perception, save: actor.saves?.[key], skill: actor.skills?.[key] }[kind]?.mod ?? null;
  },

  /**
   * Recovery checks while dying.
   * @param {Actor} actor The actor.
   * @returns {string|null} `recovery`, or null.
   */
  dyingType(actor) {
    return actor?.system.attributes?.dying?.value > 0 ? 'recovery' : null;
  },

  /**
   * Whether an actor has the statistic a type needs.
   * @param {Actor} actor The actor.
   * @param {string} type Request type id.
   * @returns {boolean} Whether it can roll it.
   */
  canRequest(actor, type) {
    const [kind, key] = type.split(':');
    const statistic = { perception: () => actor.perception, save: () => actor.saves?.[key], skill: () => actor.skills?.[key], recovery: () => actor.rollRecovery }[kind];
    return statistic ? !!statistic() : baseAdapter.canRequest(actor, type);
  },

  /**
   * Roll the actor's statistic without posting its message.
   * @param {Actor} actor The rolling actor.
   * @param {string} type Request type id.
   * @param {object} [options] Roll options.
   * @param {number|null} [options.dc] The DC.
   * @param {boolean} [options.fastForward] Skip the roll dialog.
   * @returns {Promise<Roll|null>} The evaluated roll, or null when cancelled.
   */
  async requestRoll(actor, type, { dc = null, fastForward = false } = {}) {
    const [kind, key] = type.split(':');
    if (kind === 'recovery') {
      const { recoveryDC, value } = actor.system.attributes.dying;
      const roll = (await actor.rollRecovery()) ?? null;
      if (roll) roll.options.rollCallDC = recoveryDC + value;
      return roll;
    }
    const statistic = { perception: actor.perception, save: actor.saves?.[key], skill: actor.skills?.[key] }[kind];
    if (!statistic) return baseAdapter.requestRoll(actor, type);
    return (await statistic.roll({ dc: dc == null ? undefined : { value: dc }, skipDialog: fastForward, createMessage: false })) ?? null;
  },

  /**
   * The system's degree of success, and natural 20s and 1s.
   * @param {Roll} roll The roll.
   * @param {number|null} dc The DC.
   * @returns {{passed: boolean|null, degree: number|null, natural: string|null}} Outcome.
   */
  rollOutcome(roll, dc) {
    const natural = naturalD20(roll);
    const die = { high: 20, low: 1 }[natural] ?? null;
    const degree = roll.options?.degreeOfSuccess ?? pf2eAdapter.degreeOf(roll.total, roll.options?.rollCallDC ?? dc, die);
    if (degree == null) return { passed: null, degree: null, natural };
    return { passed: degree >= 2, degree, natural };
  },

  /**
   * The system's degree of success rule.
   * @param {number} total Roll total.
   * @param {number|null} dc The DC.
   * @param {number|null} die The d20 result, when the roll has one.
   * @returns {number|null} Degree 0 to 3, or null without a DC.
   */
  degreeOf(total, dc, die) {
    if (dc == null) return null;
    const degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total > dc - 10 ? 1 : 0;
    const step = die === 20 ? 1 : die === 1 ? -1 : 0;
    return Math.clamp(degree + step, 0, 3);
  },

  /**
   * Spend one hero point for a reroll.
   * @param {Actor} actor The actor.
   * @returns {Promise<boolean>} Whether a point was spent.
   */
  async spendReroll(actor) {
    const points = actor.system.resources?.heroPoints?.value ?? 0;
    if (points < 1) return false;
    await actor.update({ 'system.resources.heroPoints.value': points - 1 });
    return true;
  },

  /**
   * Stealth against Perception DC.
   * @returns {{type: string, observerLabel: string, cardLabel: string, observerValue: Function, tieHides: boolean}} Stealth request.
   */
  stealthRequest() {
    return { type: 'skill:stealth', observerLabel: 'ROLLCALL.Contest.PerceptionDC', cardLabel: 'ROLLCALL.Request.DC', observerValue: (actor) => actor.perception?.dc?.value, tieHides: true };
  },

  /**
   * The save and DC of a message's inline save link.
   * @param {ChatMessage} message The message.
   * @param {HTMLElement} html The rendered message.
   * @returns {{type: string, dc: number, flavor: string}|null} Save request.
   */
  saveRequestFromMessage(message, html) {
    const button = html.querySelector('[data-action="spell-save"][data-save][data-dc], [data-action="roll-area-save"]');
    const { pf2Check, pf2Dc } = html.querySelector('[data-pf2-check][data-pf2-dc]')?.dataset ?? {};
    const linked = pf2Check in CONFIG.PF2E.saves && Number.isNumeric(pf2Dc) ? { save: pf2Check, dc: Number(pf2Dc) } : null;
    const found = button ? buttonSave(button, message) : linked;
    if (found?.dc == null) return null;
    return { type: `save:${found.save}`, dc: found.dc, flavor: message.item?.name ?? '', item: message.item?.uuid ?? null };
  },

  /**
   * The item and total of a damage roll message.
   * @param {ChatMessage} message The message.
   * @returns {{item: string, total: number, formula: string, rolls: Roll[]}|null} Damage, or null when the message is not an item's damage roll.
   */
  damageRoll(message) {
    if (rollContext(message)?.type !== 'damage-roll' || !message.item) return null;
    const roll = message.rolls[0];
    return { item: message.item.uuid, total: roll?.total ?? 0, formula: roll?.formula ?? '', rolls: roll ? [roll] : [] };
  },

  /**
   * The opponent's token on a check card's target line, which gives only its name.
   * @param {HTMLElement} element The element holding the name.
   * @returns {string|undefined} Its uuid, when the card says.
   */
  namedUuid(element) {
    if (!element.closest('.target-dc')) return baseAdapter.namedUuid(element);
    const message = game.messages.get(element.closest('[data-message-id]')?.dataset.messageId);
    const { target, origin } = (message && rollContext(message)) ?? {};
    return [target, origin].find((party) => party?.token && !party.token.endsWith(`.${message.speaker.token}`))?.token;
  },

  /** @type {string[]} Request types that set their own target. */
  noDCTypes: ['recovery'],

  /** @type {{label: string, icon: string, path: string}[]} Default roll bar stats. */
  barStats: [
    { label: 'PF2E.ArmorClassShortLabel', icon: 'fa-solid fa-shield-halved', path: 'system.attributes.ac.value' },
    { label: 'PF2E.PerceptionLabel', icon: 'fa-solid fa-eye', path: 'perception.dc.value' },
    { label: 'ROLLCALL.RollBar.Stat.ClassDC', icon: 'fa-solid fa-wand-sparkles', path: 'classDC.dc.value' }
  ],

  /**
   * Whether a message is a recovery check for dying.
   * @param {ChatMessage} message The message about to be created.
   * @returns {boolean} Whether it is.
   */
  isDeathSave(message) {
    return !!rollContext(message)?.domains?.includes('dying-recovery-check');
  },

  /**
   * Defence, saves, traits and magic lines for the combat tab drawer.
   * @param {Actor} actor The actor.
   * @returns {object[]} Lines.
   */
  rowDetail(actor) {
    if (!actor?.saves) return [];
    const signed = (value) => (value >= 0 ? `+${value}` : `${value}`);
    const defence = [
      pip(null, actor.system.attributes?.ac?.value, _loc('PF2E.ArmorClassShortLabel'), { icon: 'fa-shield-halved' }),
      pip(_loc('PF2E.PerceptionLabel'), actor.perception ? signed(actor.perception.mod) : null, _loc('PF2E.PerceptionLabel'))
    ].filter((entry) => entry.value != null);
    const saves = ['fortitude', 'reflex', 'will']
      .map((key) => actor.saves[key])
      .filter(Boolean)
      .map((save) => pip(save.label, signed(save.mod), save.label));
    const iwr = (list) => (list ?? []).map((entry) => pip(entry.label ?? entry.type, null, entry.label ?? entry.type));
    const attributes = actor.attributes ?? actor.system.attributes;
    const lines = [
      { id: 'defence', label: _loc('ROLLCALL.Tab.Detail.Defence'), pips: defence },
      { id: 'saves', label: _loc('ROLLCALL.Tab.Detail.Saves'), pips: saves },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.Weak'), pips: iwr(attributes.weaknesses) },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.Resistant'), pips: iwr(attributes.resistances) },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.Immune'), pips: iwr(attributes.immunities) }
    ];
    const classDC = actor.classDC?.dc?.value ?? actor.system.attributes?.classDC?.value;
    const spellDC = actor.spellcasting?.contents?.find((entry) => entry.statistic)?.statistic?.dc?.value;
    const magic = [];
    if (classDC) magic.push(pip(_loc('ROLLCALL.Tab.Detail.ClassDc'), classDC, _loc('ROLLCALL.Tab.Detail.ClassDc')));
    if (spellDC) magic.push(pip(_loc('ROLLCALL.Tab.Detail.Dc'), spellDC, _loc('ROLLCALL.Tab.Detail.SpellDcTitle')));
    lines.push({ id: 'magic', label: _loc('ROLLCALL.Tab.Detail.Magic'), pips: magic });
    return lines.filter((line) => line.pips.length);
  },

  /**
   * Hero points on a player character.
   * @param {Actor} actor The actor.
   * @returns {{value: number, max: number}|null} Points.
   */
  heroPoints(actor) {
    const points = actor?.type === 'character' ? actor.system.resources?.heroPoints : null;
    return points ? { value: points.value ?? 0, max: points.max ?? 3 } : null;
  },

  /**
   * Dying and wounded values while dying, or wounded alone at 0 HP; a wounded character on its feet keeps its HP.
   * @param {Actor} actor The actor.
   * @returns {string|null} Text.
   */
  downedLabel(actor) {
    const { dying, wounded, hp } = actor?.system.attributes ?? {};
    if (!dying?.value && (!wounded?.value || hp?.value > 0)) return null;
    return [dying?.value && `${_loc('PF2E.ConditionTypeDying')} ${dying.value}`, wounded?.value && `${_loc('PF2E.ConditionTypeWounded')} ${wounded.value}`].filter(Boolean).join(', ');
  },

  /**
   * Apply damage or healing with the system's own method.
   * @param {Actor} actor The actor.
   * @param {number} amount Damage; negative heals.
   * @param {TokenDocument|null} token The combatant's token.
   * @returns {Promise<Actor>} The updated actor.
   */
  applyHealthChange(actor, amount, token) {
    return actor.applyDamage({ damage: amount, token: token ?? actor.getActiveTokens(false, true)[0] });
  },

  /**
   * Apply basic save damage by degree, through the damage roll when there is one so resistances and weaknesses count.
   * @param {Actor} actor The actor.
   * @param {TokenDocument|null} token The row's token.
   * @param {number} amount Damage in the card's box.
   * @param {{passed: boolean, degree: number|null}} row The row's result.
   * @param {object[]|null} rolls The damage rolls' data, when the box still holds their total.
   * @param {Item|null} item The item the save came from, while its actor still has it.
   * @returns {Promise<Actor>} The update.
   */
  applySaveDamage(actor, token, amount, row, rolls, item) {
    const multiplier = row.degree == null ? (row.passed ? 0.5 : 1) : [2, 1, 0.5, 0][row.degree];
    const damage = rolls?.length ? Roll.fromData(rolls[0]).alter(multiplier, 0) : Math.floor(amount * multiplier);
    return actor.applyDamage({ damage, token: token ?? actor.getActiveTokens(false, true)[0], item, skipIWR: !rolls?.length });
  },

  /**
   * Request options from an inline check link: secret checks roll blind, and the link's DC visibility carries over.
   * @param {HTMLElement} link The `a.inline-check` element.
   * @returns {object|null} Request options, or null when the check is not a request type.
   */
  checkLinkRequest(link) {
    const { pf2Check: check, pf2Dc: dc, pf2Traits: traits = '', pf2ShowDc: showDC } = link?.dataset ?? {};
    const type = check === 'perception' ? 'perception' : check in CONFIG.PF2E.saves ? `save:${check}` : check in CONFIG.PF2E.skills ? `skill:${check}` : null;
    if (!type) return null;
    const options = { types: [type], dc: Number.isNumeric(dc) ? Number(dc) : null, showDC: (showDC ?? 'all') === 'all' };
    if (traits.split(',').includes('secret')) options.rollMode = 'blind';
    return options;
  },

  /**
   * Send the Post prompt to chat icon of inline checks to a callback instead.
   * @param {Function} open Receives the request options and the click.
   */
  interceptRequestLinks(open) {
    document.addEventListener(
      'click',
      (event) => {
        if (!event.target.closest('[data-pf2-repost]')) return;
        const options = pf2eAdapter.checkLinkRequest(event.target.closest('a.inline-check'));
        if (!options) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        open(options, event);
      },
      true
    );
  },

  /**
   * Send spell Save buttons and inline checks in chat cards to a callback instead of rolling them.
   * @param {Function} open Receives the request options and the click.
   */
  interceptCardRolls(open) {
    document.addEventListener(
      'click',
      (event) => {
        if (event.target.closest('[data-pf2-repost]')) return;
        const element = event.target.closest('.chat-message :is([data-action="spell-save"], [data-action="roll-area-save"], a.inline-check[data-pf2-check])');
        if (!element) return;
        const message = game.messages.get(element.closest('[data-message-id]')?.dataset.messageId);
        const found = buttonSave(element, message);
        const options = found ? { types: [`save:${found.save}`], dc: found.dc } : pf2eAdapter.checkLinkRequest(element);
        if (!options) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        open({ ...options, flavor: message?.item?.name ?? '', origin: { message: message?.id, item: message?.item?.uuid ?? null } }, event);
      },
      true
    );
  },

  /**
   * The system's creature types.
   * @returns {Object<string, string>} Labels by type id.
   */
  creatureTypes() {
    return { ...CONFIG.PF2E.creatureTypes };
  },

  /**
   * The first creature-type trait of an actor.
   * @param {Actor} actor The actor.
   * @returns {string|null} Type id.
   */
  creatureTypeId(actor) {
    const types = CONFIG.PF2E.creatureTypes;
    return actor?.system.traits?.value?.find((value) => value in types) ?? null;
  },

  /**
   * Natural 20s and 1s, flat checks excluded.
   * @param {ChatMessage} message The message.
   * @returns {string|null} `high`, `low` or null.
   */
  d20Moment(message) {
    const type = rollContext(message)?.type;
    const recovery = type === 'flat-check' && !!message.actor?.system.attributes?.dying?.value;
    return recovery || ['attack-roll', 'saving-throw', 'skill-check', 'perception-check', 'check'].includes(type) ? naturalD20(message.rolls[0]) : null;
  },

  /** @inheritdoc */
  d20Use(message) {
    return { 'attack-roll': 'attack', 'saving-throw': 'save', 'flat-check': 'death' }[rollContext(message)?.type] ?? 'check';
  },

  /**
   * Whether the Secret Damage setting keeps an actor's damage from this user.
   * @param {Actor} actor The actor.
   * @returns {boolean} Whether to show nothing.
   */
  hidesDamage(actor) {
    return !game.user.isGM && !actor.hasPlayerOwner && game.settings.get(game.system.id, 'metagame_secretDamage');
  },

  /**
   * Skip the system's floating number wherever Roll Call takes over; its condition and effect text stays.
   * @param {function(Actor): boolean} suppress Whether Roll Call draws, or withholds, the number for an actor.
   */
  filterDamageNumbers(suppress) {
    const proto = CONFIG.Token.objectClass.prototype;
    const show = proto.showFloatyText;
    if (!show) return;
    proto.showFloatyText = async function (params) {
      if (typeof params === 'number' && this.actor && suppress(this.actor)) return;
      return show.call(this, params);
    };
  },

  /**
   * The system's own threat rating for the encounter.
   * @param {Combat} combat The combat.
   * @returns {{id: string, label: string, tooltip: string}|null} Difficulty, or null when the system has none.
   */
  encounterDifficulty(combat) {
    const metrics = combat.metrics;
    if (!metrics?.threat) return null;
    return {
      id: metrics.threat,
      label: _loc(`ROLLCALL.Tab.Difficulty.${metrics.threat.capitalize()}`),
      tooltip: _loc('ROLLCALL.Tab.Difficulty.Budget', { spent: metrics.budget.spent, max: metrics.budget.max, level: metrics.budget.partyLevel })
    };
  },

  /** @type {string} Document type cover is applied as. */
  coverDocumentName: 'Item',

  /** @type {Object<number, number>} Bonus to AC and to saves by cover level. */
  coverBonus: { 0: 0, 1: 1, 2: 2, 3: 4 },

  /** @type {Object<number, string>} Cover level names. */
  coverLevels: { 1: 'PF2E.SpecificRule.Cover.Lesser', 2: 'PF2E.SpecificRule.Cover.Standard', 3: 'PF2E.SpecificRule.Cover.Greater' },

  /**
   * Cover on an actor however it was applied: the system's cover effect.
   * @param {Actor} actor The actor.
   * @returns {Item[]} Cover effects.
   */
  coverDocuments(actor) {
    return actor.itemTypes.effect.filter((effect) => effect.slug === 'effect-cover');
  },

  /**
   * The system's cover effect at a level, its choice already made.
   * @param {number} level 1 to 3.
   * @returns {Promise<object>} Item data.
   */
  async coverData(level) {
    coverSource ??= (await fromUuid(`Compendium.${game.system.id}.other-effects.Item.I9lfZUiCwMiGogVi`)).toObject();
    const data = foundry.utils.deepClone(coverSource);
    delete data._id;
    data.system.rules[0].selection = COVER_CHOICES[level];
    foundry.utils.setProperty(data, `flags.${game.system.id}.rulesSelections.cover`, COVER_CHOICES[level]);
    return data;
  },

  /**
   * Whether an item is a condition or effect on its actor.
   * @param {Item} item The item.
   * @returns {boolean} Whether it is.
   */
  isCondition(item) {
    return ['condition', 'effect'].includes(item.type);
  },

  /**
   * Whether an actor is prone: the system keeps conditions as items.
   * @param {Actor} actor The actor.
   * @returns {boolean} Whether it is.
   */
  isProne(actor) {
    return !!actor?.hasCondition?.('prone');
  },

  provides: { autoDefeat: true, bigMoments: true, cover: true, damageNumbers: true, deathSaves: true, degrees: true, groupRoll: true, requestLinks: true },

  detailLabels: 'pf2e',

  settingLabels: {
    [MODULE.SETTINGS.COVER_HALF_AT]: 'ROLLCALL.Settings.CoverLesserAt',
    [MODULE.SETTINGS.COVER_THREE_QUARTERS_AT]: 'ROLLCALL.Settings.CoverStandardAt',
    [MODULE.SETTINGS.DEATH_SAVE_MODE]: 'ROLLCALL.Settings.RecoveryMode',
    [MODULE.SETTINGS.DEATH_SAVE_PROMPT]: 'ROLLCALL.Settings.RecoveryPrompt'
  },

  deathSavesLabel: 'ROLLCALL.Settings.BigMomentsRolls.Choices.recovery',

  tracks: { damageSource: true, criticals: true, saves: true }
};
