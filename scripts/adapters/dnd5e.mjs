import { baseAdapter, naturalD20, pip } from './base.mjs';

/** @type {WeakMap<Actor, object>} Attacker and amount of damage being applied on this client, by target, until the health update reads it. */
const pendingSources = new WeakMap();

/** @type {WeakMap<Actor, string|null>} Type of the largest part of the damage last calculated for an actor. */
const mainTypes = new WeakMap();

/** System status ids by cover level. */
const COVER_STATUSES = { 1: 'coverHalf', 2: 'coverThreeQuarters', 3: 'coverTotal' };

/** @type {object} dnd5e 6.0 overrides; unlisted members fall back to the base adapter. */
export const dnd5eAdapter = {
  id: 'dnd5e',

  /**
   * Whether an actor is a vehicle.
   * @param {Actor} actor The token's actor.
   * @returns {boolean} Vehicle state.
   */
  isVehicle(actor) {
    return actor?.type === 'vehicle';
  },

  /**
   * An actor's speed for a core movement action; crawling and jumping use walking speed.
   * @param {Actor} actor The token's actor.
   * @param {string} action Core movement action id.
   * @returns {{value: number, units: string}|null} Speed, or null when the actor has none for it.
   */
  movementSpeed(actor, action) {
    const movement = actor?.system.attributes?.movement;
    const value = movement?.[['crawl', 'jump'].includes(action) ? 'walk' : action];
    return value ? { value, units: movement.units ?? '' } : null;
  },

  /** Skip turn recovery for actor-less combatants, and note who applied damage. */
  setup() {
    Hooks.on('dnd5e.combatRecovery', (combatant) => (combatant.actor ? undefined : false));
    Hooks.on('dnd5e.calculateDamage', (actor, damages) => {
      mainTypes.set(actor, damages.reduce((top, part) => (part.value > (top?.value ?? 0) ? part : top), null)?.type ?? null);
    });
    Hooks.on('dnd5e.preApplyDamage', (actor, amount, _updates, options) => {
      const message = options.origin ?? options.originatingMessage;
      const source = message ? ChatMessage.getSpeakerActor(message.speaker) : null;
      const item = message?.getAssociatedItem?.();
      const weapon = item ? `${item.name} ${item.system.identifier ?? ''}` : null;
      const critical = !!message?.rolls.some((roll) => (!('d20' in roll) || roll.d20) && roll.isCritical);
      pendingSources.set(actor, { source, amount, type: mainTypes.get(actor) ?? null, weapon, critical, undo: !!options.midiUndo });
    });
  },

  /**
   * Hit points, temporary hit points and effective maximum.
   * @param {Actor} actor The actor.
   * @returns {{value: number, temp: number, max: number}|null} Values, or null when the actor has no HP.
   */
  healthValues(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp ? { value: hp.value ?? 0, temp: hp.temp ?? 0, max: hp.effectiveMax ?? hp.max ?? 0 } : null;
  },

  /**
   * Update paths that mean an actor's health changed.
   * @returns {string[]} Paths relative to the actor.
   */
  healthPaths() {
    return ['system.attributes.hp'];
  },

  /**
   * Details of the chat card the damage was applied from, read once.
   * @param {Actor} actor The changed actor.
   * @param {object} options Update options.
   * @returns {{source: Actor|null, amount: number, type: string|null, weapon: string|null, critical: boolean, undo: boolean}|{undo: boolean}|null} Damage details.
   */
  damageSource(actor, options) {
    const damage = pendingSources.get(actor) ?? null;
    pendingSources.delete(actor);
    return options.midiUndo || options.isUndo ? { ...damage, undo: true } : damage;
  },

  /**
   * Call back when damage left over after 0 HP reaches the hit point maximum.
   * @param {Function} callback Receives the actor and `{ overflow, max }`.
   */
  onMassiveDamage(callback) {
    Hooks.on('dnd5e.preApplyDamage', (actor, amount) => {
      const hp = actor.system.attributes?.hp;
      if (!hp || amount <= 0) return;
      const overflow = amount - (hp.value + (hp.temp ?? 0));
      if (overflow < hp.effectiveMax) return;
      const pending = pendingSources.get(actor);
      if (pending) pending.massive = true;
      callback(actor, { overflow, max: hp.effectiveMax });
    });
  },

  /**
   * Add exhaustion levels, clamped to the system's maximum.
   * @param {Actor} actor The actor.
   * @param {number} levels Levels to add.
   * @returns {Promise<number>|null} The new level, or null when already at the maximum.
   */
  async addExhaustion(actor, levels) {
    const current = actor.system.attributes?.exhaustion;
    if (current == null) return null;
    const level = Math.min(current + levels, CONFIG.DND5E.conditionTypes.exhaustion.levels);
    if (level === current) return null;
    await actor.update({ 'system.attributes.exhaustion': level });
    return level;
  },

  /**
   * Saves, ability checks, skills, tools, death saves and hit dice, then plain dice.
   * @returns {{label: string, format: (string|undefined), options: Object<string, string>}[]} Groups of type ids and labels.
   */
  requestTypes() {
    const { abilities, skills, tools } = CONFIG.DND5E;
    const options = (entries, kind) => Object.fromEntries(Object.entries(entries).map(([key, config]) => [`${kind}:${key}`, config.label]));
    const toolLabel = (key) => dnd5e.documents.Trait.keyLabel(`tool:${key}`) || key;
    return [
      { label: 'ROLLCALL.Request.Type.Saves', format: 'ROLLCALL.Request.Type.SaveName', options: options(abilities, 'save') },
      { label: 'ROLLCALL.Request.Type.Checks', format: 'ROLLCALL.Request.Type.CheckName', options: options(abilities, 'check') },
      { label: 'ROLLCALL.Request.Type.Skills', options: options(skills, 'skill') },
      { label: 'ROLLCALL.Request.Type.Tools', options: Object.fromEntries(Object.keys(tools).map((key) => [`tool:${key}`, toolLabel(key)])) },
      { label: 'ROLLCALL.Request.Type.Other', options: { death: 'ROLLCALL.Request.Type.DeathSave', hitdie: 'DND5E.HitDie' } },
      ...baseAdapter.requestTypes()
    ];
  },

  /**
   * Grapple, Shove and Escape under the 2014 or 2024 rules.
   * @returns {{id: string, label: string, a: string[], b: string[], outcome: object|null, dc?: object}[]} Presets.
   */
  contestPresets() {
    const resist = ['skill:ath', 'skill:acr'];
    if (game.settings.get('dnd5e', 'rulesVersion') !== 'legacy') {
      const saves = ['save:str', 'save:dex'];
      const grappler = (side) => ({ side, value: (actor) => 8 + (actor.system.abilities?.str?.mod ?? 0) + (actor.system.attributes?.prof ?? 0) });
      return [
        { id: 'grapple', label: 'ROLLCALL.Contest.Preset.Grapple', a: [], b: saves, dc: grappler('A'), outcome: { status: 'grappled', target: 'failed' } },
        { id: 'shove', label: 'ROLLCALL.Contest.Preset.Shove', a: [], b: saves, dc: grappler('A'), outcome: { status: 'prone', target: 'failed' } },
        { id: 'escape', label: 'ROLLCALL.Contest.Preset.Escape', a: resist, b: [], dc: grappler('B'), outcome: { status: 'grappled', target: 'passed', remove: true } }
      ];
    }
    return [
      { id: 'grapple', label: 'ROLLCALL.Contest.Preset.Grapple', a: ['skill:ath'], b: resist, outcome: { status: 'grappled', target: 'B' } },
      { id: 'shove', label: 'ROLLCALL.Contest.Preset.Shove', a: ['skill:ath'], b: resist, outcome: { status: 'prone', target: 'B' } },
      { id: 'escape', label: 'ROLLCALL.Contest.Preset.Escape', a: resist, b: ['skill:ath'], outcome: { status: 'grappled', target: 'A', remove: true } }
    ];
  },

  /**
   * Save, ability check or skill bonus.
   * @param {Actor} actor The actor.
   * @param {string} type Request type id.
   * @returns {number|null} Bonus.
   */
  requestBonus(actor, type) {
    const [kind, key] = type.split(':');
    const { abilities, skills } = actor.system;
    const tool = kind === 'tool' && (actor.system.tools?.[key]?.total ?? abilities?.[CONFIG.DND5E.tools[key]?.ability]?.mod);
    return { save: abilities?.[key]?.save?.value, check: abilities?.[key]?.mod, skill: skills?.[key]?.total, tool }[kind] ?? null;
  },

  /**
   * The actor's challenge rating.
   * @param {Actor} actor The actor.
   * @returns {number|null} Challenge rating, or null when it has none.
   */
  challenge(actor) {
    return actor?.system.details?.cr ?? null;
  },

  /**
   * The actor's XP value.
   * @param {Actor} actor The actor.
   * @returns {number} XP.
   */
  xpValue(actor) {
    return actor?.system.details?.xp?.value ?? 0;
  },

  /**
   * Keep the actors the system's award window can give XP to: the primary party's members, else the users' characters.
   * @param {string[]} ids Actor ids.
   * @returns {string[]} The ids the award window lists.
   */
  awardRecipients(ids) {
    const party = game.actors.party;
    const listed = new Set((party ? party.system.transferDestinations : game.users.map((user) => user.character).filter(Boolean)).map((actor) => actor.id));
    return ids.filter((id) => listed.has(id));
  },

  /** @inheritdoc */
  canAwardXP() {
    return game.settings.get('dnd5e', 'levelingMode') !== 'noxp';
  },

  /**
   * Open the system's award window with XP and the actors to receive it.
   * @param {{xp: number, destinations: string[]}} award XP and actor ids.
   * @returns {foundry.applications.api.ApplicationV2|undefined} The window.
   */
  openAward({ xp, destinations }) {
    const app = new dnd5e.applications.Award({ award: { xp, savedDestinations: new Set(destinations), each: false } });
    app.render({ force: true });
    return app;
  },

  /** @type {string} Document type cover is applied as. */
  coverDocumentName: 'ActiveEffect',

  /** @type {Object<number, number>} Bonus to AC and to Dexterity saves against areas by cover level. */
  coverBonus: { 0: 0, 1: 2, 2: 5, 3: 0 },

  /**
   * Cover on an actor however it was applied: the system's cover statuses.
   * @param {Actor} actor The actor.
   * @returns {ActiveEffect[]} Cover effects.
   */
  coverDocuments(actor) {
    return actor.effects.filter((effect) => Object.values(COVER_STATUSES).some((id) => effect.statuses.has(id)));
  },

  /**
   * The system's cover status at a level.
   * @param {number} level 1 to 3.
   * @returns {Promise<object>} Active Effect data.
   */
  async coverData(level) {
    return (await ActiveEffect.implementation.fromStatusEffect(COVER_STATUSES[level])).toObject();
  },

  /**
   * Stealth against passive Perception.
   * @returns {{type: string, observerLabel: string, cardLabel: string, observerValue: Function}} Stealth request.
   */
  stealthRequest() {
    return { type: 'skill:ste', observerLabel: 'DND5E.PassivePerception', cardLabel: 'ROLLCALL.Contest.Passive', observerValue: (actor) => actor.system.skills?.prc?.passive };
  },

  /**
   * The save and DC of a save activity's chat card.
   * @param {ChatMessage} message The message.
   * @returns {{type: string, dc: number, flavor: string, item: string|null}|null} Save request.
   */
  saveRequestFromMessage(message) {
    if (message.type !== 'usage') return null;
    const activity = message.getAssociatedActivity?.({ scaled: true });
    const ability = activity?.type === 'save' ? activity.save.ability.first() : null;
    if (!ability || activity.save.dc.value == null) return null;
    return { type: `save:${ability}`, dc: activity.save.dc.value, flavor: activity.item?.name ?? '', item: activity.item?.uuid ?? null };
  },

  /**
   * The item and total of a damage roll message.
   * @param {ChatMessage} message The message.
   * @returns {{item: string, total: number, formula: string, rolls: Roll[]}|null} Damage, or null when the message is not an item's damage roll.
   */
  damageRoll(message) {
    if (message.type !== 'damage') return null;
    const item = message.getAssociatedItem?.()?.uuid;
    return item ? { item, total: message.rolls.reduce((sum, roll) => sum + roll.total, 0), formula: message.rolls.map((roll) => roll.formula).join(' + '), rolls: message.rolls } : null;
  },

  /**
   * Send the system's check and save request links to a callback.
   * @param {Function} open Receives the request options.
   */
  interceptRequestLinks(open) {
    document.addEventListener(
      'click',
      (event) => {
        const link = event.target.closest('[data-action="postRequest"]');
        const data = link?.closest('.roll-link-group')?.dataset;
        if (!data || data.tool) return;
        const split = (value) => (value ?? '').split(/[|,/]/).filter(Boolean);
        const types = data.skill ? split(data.skill).map((skill) => `skill:${skill}`) : split(data.ability).map((ability) => `${data.type === 'save' ? 'save' : 'check'}:${ability}`);
        if (!types.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        open({ types, dc: Number.isNumeric(data.dc) ? Number(data.dc) : null }, event);
      },
      true
    );
  },

  /**
   * Send activity card Save and Check buttons to a callback instead of rolling them.
   * @param {Function} open Receives the request options and the click.
   */
  interceptCardRolls(open) {
    document.addEventListener(
      'click',
      (event) => {
        const button = event.target.closest('.chat-message [data-action="rollSave"], .chat-message [data-action="rollCheck"]');
        const { ability, dc, skill, tool } = button?.dataset ?? {};
        if (!ability || tool || !(ability in CONFIG.DND5E.abilities)) return;
        const message = game.messages.get(button.closest('[data-message-id]').dataset.messageId);
        const activity = message?.getAssociatedActivity?.({ scaled: true });
        const save = button.dataset.action === 'rollSave';
        event.preventDefault();
        event.stopImmediatePropagation();
        open(
          {
            types: [save ? `save:${ability}` : skill ? `skill:${skill}` : `check:${ability}`],
            dc: Number.isNumeric(dc) ? Number(dc) : ((save ? activity?.save : activity?.check)?.dc.value ?? null),
            flavor: activity?.item?.name ?? '',
            origin: { message: message?.id, item: activity?.item?.uuid ?? null }
          },
          event
        );
      },
      true
    );
  },

  /**
   * Apply a save's damage by type, so resistances and vulnerabilities count: full on a fail, half on a pass.
   * @param {Actor} actor The actor.
   * @param {TokenDocument|null} _token The row's token.
   * @param {number} amount Damage in the card's box.
   * @param {{passed: boolean}} row The row's result.
   * @param {object[]|null} rolls The damage rolls' data, when the box still holds their total.
   * @returns {Promise<Actor>} The update.
   */
  applySaveDamage(actor, _token, amount, row, rolls) {
    if (!rolls) return actor.applyDamage(row.passed ? Math.floor(amount / 2) : amount);
    const damages = dnd5e.dice
      .aggregateDamageRolls(
        rolls.map((data) => Roll.fromData(data)),
        { respectProperties: true }
      )
      .map((roll) => ({
        value: Math.max(0, roll.total) * (roll.options.type in CONFIG.DND5E.healingTypes ? -1 : 1),
        type: roll.options.type,
        properties: new Set(roll.options.properties ?? [])
      }));
    return actor.applyDamage(damages, { multiplier: row.passed ? 0.5 : 1, isDelta: true });
  },

  /**
   * Hide a damage roll's apply tray.
   * @param {HTMLElement} html The rendered message.
   */
  hideDamageApply(html) {
    html.classList.add('rc-hide-damage-apply');
  },

  /**
   * The token a target pill names, unless it stands for several.
   * @param {HTMLElement} element The element holding the name.
   * @returns {string|undefined} Its uuid, when the card says.
   */
  namedUuid(element) {
    const options = element.localName === 'option' ? [element] : (element.closest('target-pill')?.querySelectorAll('option') ?? []);
    return options.length === 1 ? options[0].value : baseAdapter.namedUuid(element);
  },

  /**
   * Tokens recorded as targets on an activity card.
   * @param {ChatMessage} message The item card.
   * @returns {TokenDocument[]} The targeted tokens.
   */
  cardTargets(message) {
    return (message.system?.targets ?? []).map((target) => fromUuidSync(target.token)).filter(Boolean);
  },

  /**
   * Hide a save or check activity card's recorded targets, which track the system's own results.
   * @param {ChatMessage} message The message.
   * @param {HTMLElement} html The rendered message.
   */
  hideCardResults(message, html) {
    const activity = message.type === 'usage' ? message.getAssociatedActivity?.() : null;
    if (['save', 'check'].includes(activity?.type)) html.classList.add('rc-hide-card-results');
  },

  /**
   * Death saves while at 0 HP and neither stable nor dead: the system's own test, and the Stable and Dead statuses.
   * @param {Actor} actor The actor.
   * @returns {string|null} `death`, or null.
   */
  dyingType(actor) {
    const { hp, death } = actor?.system.attributes ?? {};
    const settled = actor?.statuses.has('stable') || actor?.statuses.has('dead');
    return hp?.value === 0 && death && death.success < 3 && death.failure < 3 && !settled ? 'death' : null;
  },

  /**
   * Whether an actor has the ability, skill or death saves a type needs.
   * @param {Actor} actor The actor.
   * @param {string} type Request type id.
   * @returns {boolean} Whether it can roll it.
   */
  canRequest(actor, type) {
    const [kind, key] = type.split(':');
    const system = actor.system;
    const checks = {
      save: () => system.abilities?.[key],
      check: () => system.abilities?.[key],
      skill: () => system.skills?.[key],
      tool: () => system.abilities,
      death: () => system.attributes?.death,
      hitdie: () => system.attributes?.hd?.value > 0
    };
    return checks[kind] ? !!checks[kind]() : baseAdapter.canRequest(actor, type);
  },

  /**
   * Roll through the system's own save, check, skill or death save, without posting its message.
   * @param {Actor} actor The rolling actor.
   * @param {string} type Request type id.
   * @param {object} [options] Roll options.
   * @param {number|null} [options.dc] The DC.
   * @param {boolean} [options.fastForward] Skip the roll dialog.
   * @param {boolean} [options.advantage] Roll with advantage. Left out, the system and other modules decide.
   * @param {boolean} [options.disadvantage] Roll with disadvantage. Left out, the system and other modules decide.
   * @param {string} [options.rollMode] Message mode of the request, for modules that show the dice themselves.
   * @param {object|null} [options.rollConfig] Extra roll configuration.
   * @returns {Promise<Roll|null>} The evaluated roll, or null when cancelled.
   */
  async requestRoll(actor, type, { dc = null, fastForward = false, advantage, disadvantage, rollMode, rollConfig } = {}) {
    const [kind, key] = type.split(':');
    const config = {
      ...foundry.utils.deepClone(rollConfig ?? {}),
      ...(advantage !== undefined && { advantage }),
      ...(disadvantage !== undefined && { disadvantage }),
      ...(dc != null && kind !== 'death' && { target: dc })
    };
    const dialog = { configure: !fastForward };
    const message = { create: false, ...(rollMode && { rollMode }) };
    const methods = {
      save: () => actor.rollSavingThrow({ ...config, ability: key }, dialog, message),
      check: () => actor.rollAbilityCheck({ ...config, ability: key }, dialog, message),
      skill: () => actor.rollSkill({ ...config, skill: key }, dialog, message),
      tool: () => actor.rollToolCheck({ ...config, tool: key }, dialog, message),
      death: () => actor.rollDeathSave(config, dialog, message),
      hitdie: () => actor.rollHitDie({}, dialog, message)
    };
    if (!methods[kind]) return baseAdapter.requestRoll(actor, type);
    const rolls = await methods[kind]();
    return rolls?.[0] ?? null;
  },

  /**
   * Pass or fail against the DC, with natural 20s and 1s on d20 rolls.
   * @param {Roll} roll The roll.
   * @param {number|null} dc The DC.
   * @param {string} type Request type id.
   * @returns {{passed: boolean|null, degree: null, natural: string|null}} Outcome.
   */
  rollOutcome(roll, dc, type) {
    const target = type === 'death' ? 10 : dc;
    const natural = roll.isCritical ? 'high' : roll.isFumble ? 'low' : null;
    return { passed: target == null ? null : roll.total >= target, degree: null, natural, ...(type === 'death' && { settled: roll.options.rollCallSettled ?? null }) };
  },

  /**
   * Call back when an actor becomes stable or stops being stable.
   * A roll that settles the death saves carries the outcome and the tally it reached in its options.
   * @param {Function} callback Receives the actor and whether it is stable.
   */
  onStable(callback) {
    Hooks.on('dnd5e.rollDeathSave', ([roll], { subject, outcome }) => {
      const stable = outcome === 'stable';
      if (!stable && outcome !== 'death') return;
      const { success, failure } = subject.system.attributes.death;
      roll.options.rollCallSettled = { label: `EFFECT.DND5E.Status${stable ? 'Stable' : 'Dead'}`, passed: stable, success: stable ? 3 : success, failure: stable ? failure : 3 };
      if (stable) callback(subject, true);
    });
    Hooks.on('dnd5e.applyDamage', (actor, amount) => {
      if (amount > 0) callback(actor, false);
    });
    Hooks.on('updateActor', (actor, changes, _options, userId) => {
      const { hp, death } = changes.system?.attributes ?? {};
      if (userId === game.user.id && (hp?.value > 0 || death?.failure > 0)) callback(actor, false);
    });
  },

  /** @type {string[]} Request types that set their own target. */
  noDCTypes: ['death', 'hitdie'],

  /** @type {{label: string, icon: string, path: string}[]} Default roll bar stats. */
  barStats: [
    { label: 'DND5E.ArmorClass', icon: 'fa-solid fa-shield-halved', path: 'system.attributes.ac.value' },
    { label: 'DND5E.PassivePerception', icon: 'fa-solid fa-eye', path: 'system.skills.prc.passive' },
    { label: 'DND5E.SpellDC', icon: 'fa-solid fa-wand-sparkles', path: 'system.attributes.spell.dc' }
  ],

  /**
   * Death saves of a character at 0 HP.
   * @param {Actor} actor The actor.
   * @returns {string|null} Text, or null when the actor is not down.
   */
  downedLabel(actor) {
    const hp = actor?.system.attributes?.hp;
    const death = actor?.system.attributes?.death;
    if (actor?.type !== 'character' || !hp || hp.value > 0 || !death) return null;
    return `${_loc('ROLLCALL.RollBar.Down')} ${'●'.repeat(death.success)}${'○'.repeat(Math.max(3 - death.success, 0))} ${'✕'.repeat(death.failure)}`.trim();
  },

  /** @type {string} Sheet elements that show death save successes and failures. */
  deathTallySelector: '[data-prop^="system.attributes.death"]',

  /**
   * Death save successes and failures.
   * @param {Actor} actor The actor.
   * @returns {{success: number, failure: number}|null} The tally.
   */
  deathTally(actor) {
    const death = actor?.system.attributes?.death;
    return death ? { success: death.success, failure: death.failure } : null;
  },

  /**
   * Whether a message is a death saving throw.
   * @param {ChatMessage} message The message about to be created.
   * @returns {boolean} Whether it is.
   */
  isDeathSave(message) {
    return message.type === 'save' && message.system.type === 'death';
  },

  /**
   * The system's HP percentage as a 0..1 fraction, the same value dnd5e compares against its bloodied threshold.
   * @param {Actor} actor The combatant's actor.
   * @returns {number|null} Fraction, or null when the actor has no max HP.
   */
  healthFraction(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp?.effectiveMax ? hp.pct / 100 : null;
  },

  /**
   * Current and effective max hit points.
   * @param {Actor} actor The combatant's actor.
   * @returns {{value: number, max: number}|null} Hit points, or null when the actor has no max HP.
   */
  healthPool(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp?.effectiveMax ? { value: Math.clamp(hp.value, 0, hp.effectiveMax), max: hp.effectiveMax } : null;
  },

  /**
   * Temporary hit points as a 0..1 fraction of effective max.
   * @param {Actor} actor The combatant's actor.
   * @returns {number|null} Fraction, or null when the actor has none.
   */
  tempFraction(actor) {
    const hp = actor?.system.attributes?.hp;
    return hp?.effectiveMax && hp.temp ? Math.clamp(hp.temp / hp.effectiveMax, 0, 1) : null;
  },

  /**
   * Initiative without the dex tiebreak decimal.
   * @param {Combatant} combatant The combatant.
   * @returns {number|null} Display value.
   */
  initiativeLabel(combatant) {
    return combatant.initiative == null ? null : Math.floor(combatant.initiative);
  },

  /**
   * Roll initiative through the system, with advantage or disadvantage and without the dialog when asked.
   * @param {Combatant} combatant The combatant.
   * @param {object} [options] Roll options.
   * @param {boolean} [options.advantage] Roll with advantage.
   * @param {boolean} [options.disadvantage] Roll with disadvantage.
   * @param {boolean} [options.fastForward] Skip the dialog.
   * @returns {Promise} The roll result.
   */
  rollInitiative(combatant, { advantage, disadvantage, fastForward } = {}) {
    const modes = { ...(advantage && { advantage }), ...(disadvantage && { disadvantage }) };
    return combatant.actor?.rollInitiativeDialog(modes, { configure: !fastForward }) ?? baseAdapter.rollInitiative(combatant);
  },

  /**
   * Key of the core group, or of the system's virtual group of same-creature combatants sharing an initiative.
   * @param {Combatant} combatant The combatant.
   * @returns {string|null} Group key, or null when ungrouped.
   */
  groupKey(combatant) {
    return combatant.getGroupingKey();
  },

  /**
   * Same-creature unlinked tokens of one disposition, when the system groups initiative rolls.
   * @param {TokenDocument} token The token.
   * @returns {string|null} Group key, or null when the token rolls alone.
   */
  tokenGroupKey(token) {
    return dnd5e.settings.initiativeGroupRoll ? token.getGroupingKey() : null;
  },

  /**
   * Name of the core group or the system tracker group.
   * @param {Combatant} combatant The combatant.
   * @returns {string|null} Group name, or null when ungrouped.
   */
  groupLabel(combatant) {
    if (combatant.group) return combatant.group.name;
    const key = combatant.getGroupingKey();
    const members = key && combatant.combat.createGroups().get(key)?.combatants;
    return members ? (CONFIG.ui.combat.getGroupName?.(members) ?? null) : null;
  },

  /**
   * Creatures summoned by an actor.
   * @param {Actor} actor The summoner.
   * @returns {Actor[]} Summoned actors.
   */
  summons(actor) {
    return actor?.summonedCreatures.filter(Boolean) ?? [];
  },

  /**
   * Creatures summoned by a combatant's actor.
   * @param {Actor} actor The summoner.
   * @returns {Actor[]} Summoned actors.
   */
  lineSummons(actor) {
    if (!actor?.isToken) return this.summons(actor);
    const summoned = actor.token.parent.tokens.map((token) => token.actor).filter((other) => other?.getFlag('dnd5e', 'summon.origin')?.startsWith(`${actor.uuid}.`));
    return [...new Set(summoned)];
  },

  /**
   * Legendary actions left and their maximum.
   * @param {Actor} actor The combatant's actor.
   * @returns {{value: number, max: number}|null} Counts, or null when the actor has none.
   */
  legendaryActions(actor) {
    const legact = actor?.system.resources?.legact;
    return legact?.max ? { value: legact.value, max: legact.max } : null;
  },

  /**
   * Spend legendary actions, or restore them with a negative count.
   * @param {Actor} actor The actor.
   * @param {number} count Actions to spend.
   * @returns {Promise<Actor>} The update.
   */
  spendLegendary(actor, count) {
    const { spent, max } = actor.system.resources.legact;
    return actor.update({ 'system.resources.legact.spent': Math.clamp(spent + count, 0, max) });
  },

  /**
   * Lair action initiative count under the legacy rules.
   * @param {Actor} actor The combatant's actor.
   * @returns {number|null} Initiative count, or null when it takes none.
   */
  lairInitiative(actor) {
    const lair = actor?.system.resources?.lair;
    const rules = actor?.system.source?.rules || (dnd5e.settings.rulesVersion === 'modern' ? '2024' : '2014');
    return rules === '2014' && lair?.initiative ? lair.initiative : null;
  },

  /**
   * Defence, saves, damage and condition traits, legendary and magic lines for the combat tab drawer.
   * @param {Actor} actor The actor.
   * @returns {object[]} Lines.
   */
  rowDetail(actor) {
    const system = actor?.system;
    if (!system?.abilities) return [];
    const { attributes, abilities, traits, resources, skills } = system;
    const config = CONFIG.DND5E;
    const labelOf = (entry) => (typeof entry === 'string' ? entry : (entry?.label ?? entry?.name));
    const senses = Object.entries(attributes.senses?.ranges ?? {})
      .filter(([, range]) => range)
      .map(([key, range]) => pip(_loc(labelOf(config.senses[key]) ?? key), range, _loc(labelOf(config.senses[key]) ?? key), { icon: 'fa-eye-low-vision' }));
    const defence = [
      pip(null, attributes.ac?.value, _loc('DND5E.ArmorClass'), { icon: 'fa-shield-halved' }),
      pip(null, skills?.prc?.passive, _loc('DND5E.PassivePerception'), { icon: 'fa-eye' }),
      ...senses
    ].filter((entry) => entry.value != null);
    const saves = Object.entries(abilities).map(([key, ability]) =>
      pip(config.abilities[key]?.abbreviation?.toUpperCase() ?? key.toUpperCase(), dnd5e.utils.formatModifier(ability.save?.value ?? ability.mod), _loc(config.abilities[key]?.label ?? key), {
        css: ability.save?.prof?.multiplier || ability.proficient ? 'is-proficient' : null
      })
    );
    const typeList = (trait, labels) => [...(traits?.[trait]?.value ?? [])].map((key) => pip(_loc(labelOf(labels[key]) ?? key), null, _loc(labelOf(labels[key]) ?? key)));
    const damageTypes = { ...config.damageTypes, ...config.healingTypes };
    const lines = [
      { id: 'defence', label: _loc('ROLLCALL.Tab.Detail.Defence'), pips: defence },
      { id: 'saves', label: _loc('ROLLCALL.Tab.Detail.Saves'), pips: saves },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.Resistant'), pips: typeList('dr', damageTypes) },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.Immune'), pips: typeList('di', damageTypes) },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.Vulnerable'), pips: typeList('dv', damageTypes) },
      { id: 'traits', label: _loc('ROLLCALL.Tab.Detail.ConditionImmune'), pips: typeList('ci', config.conditionTypes) }
    ];
    const legendary = [];
    const dots = (value, max) => Array.from({ length: max }, (_, index) => index < value);
    if (resources?.legact?.max) legendary.push(pip(_loc('ROLLCALL.Tab.Detail.Actions'), null, _loc('DND5E.LegendaryAction.Label'), { dots: dots(resources.legact.value, resources.legact.max) }));
    if (resources?.legres?.max) legendary.push(pip(_loc('ROLLCALL.Tab.Detail.Resist'), null, _loc('DND5E.LegendaryResistance.Label'), { dots: dots(resources.legres.value, resources.legres.max) }));
    const lair = this.lairInitiative(actor);
    if (lair) legendary.push(pip(_loc('ROLLCALL.Tab.Detail.Lair'), lair, _loc('ROLLCALL.Tab.Detail.LairTitle')));
    lines.push({ id: 'legendary', label: _loc('ROLLCALL.Tab.Detail.Legendary'), pips: legendary });
    const magic = [];
    if (attributes.spellcasting) {
      magic.push(pip(_loc('ROLLCALL.Tab.Detail.Dc'), attributes.spell?.dc, _loc('DND5E.SpellDC')));
      magic.push(pip(_loc('ROLLCALL.Tab.Detail.Attack'), dnd5e.utils.formatModifier(attributes.spell?.attack ?? 0), _loc('ROLLCALL.Tab.Detail.AttackTitle')));
    }
    const [concentrating] = actor.concentration?.effects ?? [];
    if (concentrating) {
      const spell = concentrating.getFlag('dnd5e', 'item')?.data?.name ?? actor.concentration.items.first()?.name ?? concentrating.name;
      magic.push(
        pip(spell, dnd5e.utils.formatModifier(abilities.con?.save?.value ?? 0), _loc('ROLLCALL.Tab.Detail.ConcentrationTitle'), {
          icon: 'fa-head-side-brain',
          prefix: config.abilities.con?.abbreviation?.toUpperCase()
        })
      );
    }
    lines.push({ id: 'magic', label: _loc('ROLLCALL.Tab.Detail.Magic'), pips: magic });
    return lines.filter((line) => line.pips.length);
  },

  /**
   * Apply damage or healing with the system's own method.
   * @param {Actor} actor The actor.
   * @param {number} amount Damage; negative heals.
   * @returns {Promise<Actor>} The updated actor.
   */
  applyHealthChange(actor, amount) {
    return actor.applyDamage(amount);
  },

  /**
   * The system's creature types.
   * @returns {Object<string, string>} Labels by type id.
   */
  creatureTypes() {
    return Object.fromEntries(Object.entries(CONFIG.DND5E.creatureTypes).map(([id, { label }]) => [id, label]));
  },

  /**
   * A creature's type, from the stat block or the character's species.
   * @param {Actor} actor The actor.
   * @returns {string|null} Type id.
   */
  creatureTypeId(actor) {
    return actor?.system.details?.type?.value || null;
  },

  /**
   * Natural 20s and 1s on attack, save, check and death save cards; initiative doesn't count.
   * @param {ChatMessage} message The message.
   * @returns {string|null} `high`, `low` or null.
   */
  d20Moment(message) {
    return ['attack', 'save', 'check'].includes(message.type) && !message.getFlag('core', 'initiativeRoll') ? naturalD20(message.rolls[0]) : null;
  },

  /** @inheritdoc */
  d20Use(message) {
    return message.type === 'save' && message.system.type === 'death' ? 'death' : message.type;
  },

  /**
   * Hostile XP against the summed thresholds of the characters in the encounter.
   * @param {Combat} combat The combat.
   * @returns {{id: string, label: string, tooltip: string}|null} Difficulty, or null without characters or hostiles.
   */
  encounterDifficulty(combat) {
    const living = combat.combatants.filter((combatant) => combatant.actor && !combatant.isDefeated);
    const levels = living.filter((combatant) => combatant.actor.type === 'character').map((combatant) => combatant.actor.system.details.level);
    const hostiles = living.filter((combatant) => combatant.actor.type === 'npc' && combatant.token?.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE);
    if (!levels.length || !hostiles.length) return null;
    const [low, moderate, high] = levels.reduce((sums, level) => (CONFIG.DND5E.ENCOUNTER_DIFFICULTY[level] ?? [0, 0, 0]).map((value, index) => sums[index] + value), [0, 0, 0]);
    const xp = hostiles.reduce((sum, combatant) => sum + this.xpValue(combatant.actor), 0);
    const id = xp <= low ? 'low' : xp <= moderate ? 'moderate' : 'high';
    return { id, label: _loc(`ROLLCALL.Tab.Difficulty.${id.capitalize()}`), tooltip: _loc('ROLLCALL.Tab.Difficulty.Tooltip', { xp: xp.toLocaleString(game.i18n.lang), low, moderate, high }) };
  },

  /**
   * Critical hits on attack messages and saving throws rolled against a DC.
   * @param {ChatMessage} message The message.
   * @returns {{critical: boolean, save: boolean|null}|null} Outcome.
   */
  messageOutcome(message) {
    const roll = message.rolls[0];
    if (!roll) return null;
    if (message.type === 'attack') return { critical: !!roll.isCritical, save: null };
    if (message.type === 'save' && Number.isNumeric(roll.options.target)) return { critical: false, save: roll.total >= roll.options.target };
    return null;
  },

  provides: {
    advantage: true,
    autoDefeat: true,
    bigMoments: true,
    cover: true,
    coverRolls: true,
    damageNumbers: true,
    deathSaves: true,
    exhaustion: true,
    groupedTokens: true,
    groupRoll: true,
    legendaryActions: true,
    massiveDamage: true,
    requestLinks: true,
    summons: true
  },

  detailLabels: 'dnd5e',

  defeatedHint: 'ROLLCALL.Settings.DefeatedNpcs.HintDowned',

  tracks: { damageSource: true, criticals: true, saves: true, overkill: true }
};
