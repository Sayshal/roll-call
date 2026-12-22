/**
 * The d20 a roll counts, after advantage or disadvantage, as a natural high or low.
 * @param {Roll} [roll] The roll.
 * @returns {string|null} `high` on a 20, `low` on a 1, else null.
 */
export function naturalD20(roll) {
  const die = roll?.dice.find((term) => term.faces === 20);
  const face = die?.results.find((result) => result.active)?.result;
  return { 20: 'high', 1: 'low' }[face] ?? null;
}

/**
 * One value of a combat tab drawer line.
 * @param {string|null} label Short label.
 * @param {string|number|null} value Value.
 * @param {string} title Tooltip.
 * @param {object} [extra] `icon`, `css`, `dots` or `prefix`.
 * @returns {object} The value's render data.
 */
export function pip(label, value, title, extra = {}) {
  return { label, value, title, icon: null, css: null, ...extra };
}

/**
 * Where actors keep their health: the combat tracker's resource, or the system's main token bar when none is picked.
 * Demon Lord's main bar counts damage upwards, so it isn't used.
 * @returns {string|undefined} Path relative to the actor's system data.
 */
function healthPath() {
  const main = game.system.id === 'demonlord' ? null : game.system.primaryTokenAttribute;
  return (foundry.documents.collections.CombatEncounters.settings.resource || main)?.replace(/\.value$/, '');
}

/**
 * An actor's health resource. Resources marked as counting damage upwards are left out.
 * @param {Actor} actor The actor.
 * @returns {{value: number, max: number}|null} The resource, or null when there is none.
 */
function healthResource(actor) {
  const path = healthPath();
  const resource = path ? foundry.utils.getProperty(actor?.system ?? {}, path) : null;
  return resource?.isReversed ? null : resource;
}

/** @type {object} Core-only adapter used for any system without its own adapter. */
export const baseAdapter = {
  id: 'base',

  /** Hook into the system once the adapter is chosen. */
  setup() {},

  /**
   * Current health as a 0..1 fraction from its health resource.
   * @param {Actor} actor The combatant's actor.
   * @returns {number|null} Fraction, or null when the resource is not a bar.
   */
  healthFraction(actor) {
    const resource = healthResource(actor);
    if (!resource?.max) return null;
    return Math.clamp(resource.value / resource.max, 0, 1);
  },

  /**
   * Current and max health from its health resource.
   * @param {Actor} actor The combatant's actor.
   * @returns {{value: number, max: number}|null} Health, or null when the resource is not a bar.
   */
  healthPool(actor) {
    const resource = healthResource(actor);
    return resource?.max ? { value: Math.clamp(resource.value, 0, resource.max), max: resource.max } : null;
  },

  /**
   * Temporary health as a 0..1 fraction of max, drawn over the health bar.
   * @param {Actor} _actor The combatant's actor.
   * @returns {number|null} Fraction, or null when the system has no temporary health.
   */
  tempFraction(_actor) {
    return null;
  },

  /**
   * Initiative value to display.
   * @param {Combatant} combatant The combatant.
   * @returns {number|null} Display value.
   */
  initiativeLabel(combatant) {
    return combatant.initiative;
  },

  /**
   * Roll initiative for one combatant.
   * @param {Combatant} combatant The combatant.
   * @param {object} [_options] Roll options (advantage, disadvantage, fastForward), for systems that take them.
   * @returns {Promise<Combat>} The updated combat.
   */
  rollInitiative(combatant, _options) {
    return combatant.combat.rollInitiative([combatant.id]);
  },

  /**
   * Key shared by the members of a combatant's group, used to stack them on one dock card.
   * @param {Combatant} combatant The combatant.
   * @returns {string|null} Group key, or null when ungrouped.
   */
  groupKey(combatant) {
    return combatant.group?.id ?? null;
  },

  /**
   * Send the save and check buttons on the system's item cards to a callback instead of rolling them.
   * @param {Function} _open Receives the request options and the click.
   */
  interceptCardRolls(_open) {},

  /**
   * Apply a save's damage for a row's result: full on a fail, half on a pass.
   * @param {Actor} actor The actor.
   * @param {TokenDocument|null} token The row's token.
   * @param {number} amount Damage in the card's box.
   * @param {{passed: boolean, degree: number|null}} row The row's result.
   * @param {object[]|null} _rolls The damage rolls' data, when the box still holds their total.
   * @param {Item|null} _item The item the save came from, while its actor still has it.
   * @returns {Promise} The update.
   */
  applySaveDamage(actor, token, amount, row, _rolls, _item) {
    return this.applyHealthChange(actor, row.passed ? Math.floor(amount / 2) : amount, token);
  },

  /**
   * Restore an actor's health read earlier with healthValues, marked as an undo.
   * @param {Actor} actor The actor.
   * @param {{value: number, temp: number}} values Saved health.
   * @returns {Promise<Actor>} The update.
   */
  restoreHealth(actor, { value, temp }) {
    const [path] = this.healthPaths();
    const update = { [`${path}.value`]: value };
    if ('temp' in foundry.utils.getProperty(actor, path)) update[`${path}.temp`] = temp;
    return actor.update(update, { rollCallUndo: true });
  },

  /**
   * Hide the system's damage application controls on a damage roll Roll Call applies instead.
   * @param {HTMLElement} _html The rendered message.
   */
  hideDamageApply(_html) {},

  /**
   * The token or actor a piece of a chat card names.
   * @param {HTMLElement} element The element holding the name.
   * @returns {string|undefined} Its uuid, when the card says.
   */
  namedUuid(element) {
    return element.closest('[data-uuid]')?.dataset.uuid;
  },

  /**
   * Tokens an item card's user targeted when it was posted.
   * @param {ChatMessage} _message The item card.
   * @returns {TokenDocument[]} The targeted tokens.
   */
  cardTargets(_message) {
    return [];
  },

  /**
   * Hide the system's per-target roll results on an item card whose rolls Roll Call takes over.
   * @param {ChatMessage} _message The message.
   * @param {HTMLElement} _html The rendered message.
   */
  hideCardResults(_message, _html) {},

  /**
   * Key shared by tokens that roll as one group, the way the system groups initiative.
   * @param {TokenDocument} _token The token.
   * @returns {string|null} Group key, or null when the token rolls alone.
   */
  tokenGroupKey(_token) {
    return null;
  },

  /**
   * Name of the group a combatant belongs to, shown on its dock card.
   * @param {Combatant} combatant The combatant.
   * @returns {string|null} Group name, or null when ungrouped.
   */
  groupLabel(combatant) {
    return combatant.group?.name ?? null;
  },

  /**
   * End every turn through an index, the way core's next turn does.
   * @param {Combat} combat The combat.
   * @param {number} last Index of the last turn to end.
   * @returns {Promise<Combat>} The updated combat.
   */
  endTurnsThrough(combat, last) {
    const skip = combat.settings.skipDefeated;
    const next = combat.turns.findIndex((combatant, index) => index > last && !(skip && combatant.isDefeated));
    if (next < 0) return combat.nextRound();
    const updateData = { round: combat.round, turn: next };
    const updateOptions = { direction: 1, worldTime: { delta: combat.getTimeDelta(combat.round, combat.turn, combat.round, next) } };
    Hooks.callAll('combatTurn', combat, updateData, updateOptions);
    return combat.update(updateData, updateOptions);
  },

  /**
   * Rewind to an earlier turn, or to the previous round when the index is negative.
   * @param {Combat} combat The combat.
   * @param {number} first Index of the turn to rewind to.
   * @returns {Promise<Combat>} The updated combat.
   */
  rewindTurnsTo(combat, first) {
    if (first < 0) return combat.previousRound();
    const updateData = { round: combat.round, turn: first };
    const updateOptions = { direction: -1, worldTime: { delta: combat.getTimeDelta(combat.round, combat.turn, combat.round, first) } };
    Hooks.callAll('combatTurn', combat, updateData, updateOptions);
    return combat.update(updateData, updateOptions);
  },

  /**
   * Creatures summoned by an actor.
   * @param {Actor} _actor The summoner.
   * @returns {Actor[]} Summoned actors.
   */
  summons(_actor) {
    return [];
  },

  /**
   * Creatures summoned by a combatant's actor, for the lines on the canvas.
   * @param {Actor} _actor The summoner.
   * @returns {Actor[]} Summoned actors.
   */
  lineSummons(_actor) {
    return [];
  },

  /**
   * Whether a combatant counts as defeated.
   * @param {Combatant} combatant The combatant.
   * @returns {boolean} Defeated state.
   */
  isDefeated(combatant) {
    return combatant.isDefeated;
  },

  /**
   * Legendary actions left and their maximum.
   * @param {Actor} _actor The combatant's actor.
   * @returns {{value: number, max: number}|null} Counts, or null when the actor has none.
   */
  legendaryActions(_actor) {
    return null;
  },

  /**
   * Spend legendary actions, or restore them with a negative count.
   * @param {Actor} _actor The actor.
   * @param {number} _count Actions to spend.
   */
  spendLegendary(_actor, _count) {},

  /**
   * Initiative count at which a creature takes lair actions.
   * @param {Actor} _actor The combatant's actor.
   * @returns {number|null} Initiative count, or null when it takes none.
   */
  lairInitiative(_actor) {
    return null;
  },

  /**
   * Whether an actor is a vehicle, which the movement lock never blocks.
   * @param {Actor} _actor The token's actor.
   * @returns {boolean} Vehicle state.
   */
  isVehicle(_actor) {
    return false;
  },

  /**
   * An actor's speed for a core movement action.
   * @param {Actor} _actor The token's actor.
   * @param {string} _action Core movement action id.
   * @returns {{value: number, units: string}|null} Speed, or null when unknown.
   */
  movementSpeed(_actor, _action) {
    return null;
  },

  /**
   * Current, temporary and maximum health from its health resource.
   * @param {Actor} actor The actor.
   * @returns {{value: number, temp: number, max: number}|null} Values, or null when the actor has none.
   */
  healthValues(actor) {
    const resource = healthResource(actor);
    if (!Number.isNumeric(resource?.value)) return null;
    return { value: resource.value, temp: resource.temp ?? 0, max: resource.max ?? 0 };
  },

  /**
   * Update paths that mean an actor's health changed.
   * @returns {string[]} Paths relative to the actor.
   */
  healthPaths() {
    const path = healthPath();
    return path ? [`system.${path}`] : [];
  },

  /**
   * Who caused a health change about to be written on this client.
   * @param {Actor} _actor The changed actor.
   * @param {object} _options The update's options.
   * @returns {object|null} Damage details, or null when the system doesn't say.
   */
  damageSource(_actor, _options) {
    return null;
  },

  /**
   * What a chat message's roll means for encounter statistics.
   * @param {ChatMessage} _message The message.
   * @returns {{critical: boolean, save: boolean|null}|null} Critical hit and save result, or null.
   */
  messageOutcome(_message) {
    return null;
  },

  /**
   * Call back when damage would kill outright under the massive damage rule.
   * @param {Function} _callback Receives the actor and `{ overflow, max }`.
   */
  onMassiveDamage(_callback) {},

  /**
   * Call back when death saves make an actor stable without the system recording it, and when that ends.
   * @param {Function} _callback Receives the actor and whether it is stable.
   */
  onStable(_callback) {},

  /**
   * Add exhaustion levels to an actor.
   * @param {Actor} _actor The actor.
   * @param {number} _levels Levels to add.
   * @returns {Promise<number|null>|null} The new level, or null when nothing was added.
   */
  addExhaustion(_actor, _levels) {
    return null;
  },

  /**
   * Whether chat message data is a death save or the system's equivalent.
   * @param {ChatMessage} _message The message about to be created.
   * @returns {boolean} Whether it is.
   */
  isDeathSave(_message) {
    return false;
  },

  /**
   * Roll types a request can ask for, in labelled groups.
   * @returns {{label: string, options: Object<string, string>}[]} Groups of type ids and labels.
   */
  requestTypes() {
    const sizes = [2, 4, 6, 8, 10, 12, 20, 100];
    return [{ label: 'ROLLCALL.Request.Type.Dice', options: Object.fromEntries(sizes.map((size) => [`dice:1d${size}`, `d${size}`])) }];
  },

  /**
   * The bonus an actor adds to a d20 roll of a requested type, or null when it has none.
   * @param {Actor} _actor The actor.
   * @param {string} _type Request type id.
   * @returns {number|null} Bonus.
   */
  requestBonus(_actor, _type) {
    return null;
  },

  /**
   * Common contests the contest dialog offers: each side's rolls and the status the first side's win applies.
   * @returns {{id: string, label: string, a: string[], b: string[], outcome: object|null}[]} Presets.
   */
  contestPresets() {
    return [];
  },

  /**
   * The item and total of a damage roll message.
   * @param {ChatMessage} _message The message.
   * @returns {{item: string, total: number, formula: string, rolls: Roll[]}|null} Damage, or null when the system reads none.
   */
  damageRoll(_message) {
    return null;
  },

  /**
   * Percent chance a d20 plus a bonus meets a DC.
   * @param {number} bonus The roll's bonus.
   * @param {number} dc The DC.
   * @returns {number} Chance from 0 to 100.
   */
  passChance(bonus, dc) {
    return Math.clamp(21 - (dc - bonus), 0, 20) * 5;
  },

  /**
   * DC presets the request dialog offers.
   * @param {Actor[]} [_actors] The actors being asked to roll.
   * @returns {{label: string, dc: number}[]} Presets.
   */
  dcPresets(_actors) {
    return [
      { label: 'ROLLCALL.Request.Easy', dc: 10 },
      { label: 'ROLLCALL.Request.Medium', dc: 15 },
      { label: 'ROLLCALL.Request.Hard', dc: 20 },
      { label: 'ROLLCALL.Request.VeryHard', dc: 25 },
      { label: 'ROLLCALL.Request.NearlyImpossible', dc: 30 }
    ];
  },

  /**
   * How dangerous an actor is on the system's own scale, such as challenge rating or level.
   * @param {Actor} _actor The actor.
   * @returns {number|null} Rating, or null when the system or the actor has none.
   */
  challenge(_actor) {
    return null;
  },

  /**
   * Experience an actor is worth when defeated.
   * @param {Actor} _actor The actor.
   * @returns {number} XP.
   */
  xpValue(_actor) {
    return 0;
  },

  /**
   * Whether the system can hand out experience for an encounter.
   * @returns {boolean} Whether it can.
   */
  canAwardXP() {
    return false;
  },

  /**
   * Keep the actors the system can give experience to.
   * @param {string[]} ids Actor ids.
   * @returns {string[]} The ids it can.
   */
  awardRecipients(ids) {
    return ids;
  },

  /**
   * Open the system's own window for awarding experience.
   * @param {{xp: number, destinations: string[]}} _award XP and actor ids.
   * @returns {foundry.applications.api.ApplicationV2|undefined} The window.
   */
  openAward(_award) {},

  /**
   * Stealth vs passive Perception preset, or null when the system has none.
   * @returns {{type: string, observerLabel: string, cardLabel: string, observerValue: Function, tieHides: boolean}|null} Stealth request, or null.
   */
  stealthRequest() {
    return null;
  },

  /**
   * The save an item's chat card asks for, or null.
   * @param {ChatMessage} _message The message.
   * @param {HTMLElement} _html The rendered message.
   * @returns {{type: string, dc: number, flavor: string, item: string|null}|null} Save request.
   */
  saveRequestFromMessage(_message, _html) {
    return null;
  },

  /**
   * Take over the system's own roll request links, when it has any.
   * @param {Function} _open Receives the request options.
   */
  interceptRequestLinks(_open) {},

  /**
   * The request type a dying character rolls to stay alive.
   * @param {Actor} _actor The actor.
   * @returns {string|null} Type id, or null when the actor is not dying or the system has no such roll.
   */
  dyingType(_actor) {
    return null;
  },

  /**
   * Whether an actor can roll a requested type.
   * @param {Actor} _actor The actor.
   * @param {string} type Request type id.
   * @returns {boolean} Whether it can.
   */
  canRequest(_actor, type) {
    return type.startsWith('dice:');
  },

  /**
   * Roll a requested type for an actor without posting a message.
   * @param {Actor} actor The rolling actor, whose data fills a custom formula.
   * @param {string} type Request type id.
   * @param {object} [_options] Roll options.
   * @returns {Promise<Roll|null>} The evaluated roll, or null when cancelled.
   */
  async requestRoll(actor, type, _options) {
    const [kind, ...rest] = type.split(':');
    const formula = rest.join(':');
    return kind === 'dice' && Roll.validate(formula) ? new Roll(formula, actor?.getRollData() ?? {}).evaluate() : null;
  },

  /**
   * Whether a roll meets a DC, and any natural highs or lows on it.
   * @param {Roll} roll The roll.
   * @param {number|null} dc The DC.
   * @param {string} _type Request type id.
   * @returns {{passed: boolean|null, degree: number|null, natural: string|null}} Outcome; `degree` 0–3 where the system grades successes.
   */
  rollOutcome(roll, dc, _type) {
    return { passed: dc == null ? null : roll.total >= dc, degree: null, natural: null };
  },

  /** @type {{label: string, icon: string, path: string}[]} Default roll bar stats: label, Font Awesome icon and data path from the actor. */
  barStats: [],

  /** @type {string[]} Request types that set their own target, so the request's DC does not apply. */
  noDCTypes: [],

  /**
   * Lines of a combatant's GM detail drawer in the combat tab.
   * @param {Actor} _actor The actor.
   * @returns {{id: string, label: string, pips: {label: string, value: string|number|null, title: string, icon: string|null, css: string|null}[]}[]} Lines, `id` matching a Row Detail Lines key.
   */
  rowDetail(_actor) {
    return [];
  },

  /**
   * Hero points for a player character row.
   * @param {Actor} _actor The actor.
   * @returns {{value: number, max: number}|null} Points, or null when the system has none.
   */
  heroPoints(_actor) {
    return null;
  },

  /**
   * Whether an item is a condition on its actor, for systems that keep conditions as items.
   * @param {Item} _item The item.
   * @returns {boolean} Whether it is.
   */
  isCondition(_item) {
    return false;
  },

  /**
   * Text that replaces a downed character's health on its row.
   * @param {Actor} _actor The actor.
   * @returns {string|null} Text, or null when not downed.
   */
  downedLabel(_actor) {
    return null;
  },

  /**
   * Death save successes and failures, for systems that count them.
   * @param {Actor} _actor The actor.
   * @returns {{success: number, failure: number}|null} The tally.
   */
  deathTally(_actor) {
    return null;
  },

  /**
   * Apply damage, or healing with a negative amount, through the system.
   * @param {Actor} actor The actor.
   * @param {number} amount Damage; negative heals.
   * @param {TokenDocument|null} _token The combatant's token.
   * @returns {Promise<Actor>|undefined} The updated actor, or nothing when it has no health.
   */
  applyHealthChange(actor, amount, _token) {
    const values = this.healthValues(actor);
    if (!values) return;
    const [path] = this.healthPaths();
    return actor.update({ [`${path}.value`]: Math.clamp(values.value - amount, 0, values.max || Infinity) });
  },

  /**
   * The system's creature types.
   * @returns {Object<string, string>} Labels by type id, empty when the system has none.
   */
  creatureTypes() {
    return {};
  },

  /**
   * An actor's creature type id, one of `creatureTypes`.
   * @param {Actor} _actor The actor.
   * @returns {string|null} Type id, or null when it has none.
   */
  creatureTypeId(_actor) {
    return null;
  },

  /**
   * Creature type shown in the combat tab's type filter.
   * @param {Actor} actor The actor.
   * @returns {string|null} Localized type, or null when the system has none.
   */
  creatureType(actor) {
    const id = this.creatureTypeId(actor);
    return id ? _loc(this.creatureTypes()[id] ?? id) : null;
  },

  /**
   * Whether a chat message holds an attack, save, check or death save that came up a natural 20 or 1.
   * @param {ChatMessage} _message The message.
   * @returns {string|null} `high`, `low` or null.
   */
  d20Moment(_message) {
    return null;
  },

  /**
   * What a chat message's d20 was rolled for.
   * @param {ChatMessage} _message The message.
   * @returns {string|null} `attack`, `death`, `save`, `check` or null.
   */
  d20Use(_message) {
    return null;
  },

  /**
   * Whether the system's own settings keep an actor's damage from this user.
   * @param {Actor} _actor The actor.
   * @returns {boolean} Whether to show nothing.
   */
  hidesDamage(_actor) {
    return false;
  },

  /**
   * Skip the system's floating damage number where Roll Call draws its own.
   * @param {function(Actor): boolean} suppress Whether Roll Call draws, or withholds, the number for an actor.
   */
  filterDamageNumbers(suppress) {
    const proto = CONFIG.Actor.documentClass.prototype;
    const display = proto._displayTokenEffect;
    if (!display) return;
    proto._displayTokenEffect = function (changes) {
      if (!suppress(this)) return display.call(this, changes);
      const key = changes.hp < 0 ? 'damage' : changes.hp > 0 ? 'healing' : changes.temp ? 'temp' : null;
      const tokens = this.isToken ? [this.token] : this.getActiveTokens(true, true);
      for (const token of tokens) if (key && token.object?.visible && token.hasDynamicRing) token.flashRing(key);
    };
  },

  /**
   * The current encounter's difficulty, shown to the GM in the combat tab head.
   * @param {Combat} _combat The combat.
   * @returns {{id: string, label: string, tooltip: string}|null} Difficulty, or null when the system has none.
   */
  encounterDifficulty(_combat) {
    return null;
  },

  /**
   * Whether an actor is prone.
   * @param {Actor} actor The actor.
   * @returns {boolean} Whether it is.
   */
  isProne(actor) {
    return !!actor?.statuses.has('prone');
  },

  /** @type {string|null} Sheet elements that show death save successes and failures. */
  deathTallySelector: null,

  /** @type {string|null} Document type cover is applied as, `ActiveEffect` or `Item`. */
  coverDocumentName: null,

  /** @type {Object<number, string>} Cover level names. */
  coverLevels: { 1: 'ROLLCALL.Cover.Half', 2: 'ROLLCALL.Cover.ThreeQuarters', 3: 'ROLLCALL.Cover.Total' },

  /** @type {Object<number, number>} Bonus to AC and to saves against area effects by cover level. */
  coverBonus: {},

  /**
   * Cover on an actor however it was applied.
   * @param {Actor} _actor The actor.
   * @returns {Document[]} Cover effects or items.
   */
  coverDocuments(_actor) {
    return [];
  },

  /**
   * The document that gives cover at a level.
   * @param {number} _level 1 to 3.
   * @returns {Promise<object|null>} Document data, or null when the system has none.
   */
  async coverData(_level) {
    return null;
  },

  /** @type {Function|null} Spend the actor's reroll point; null when the system has none. */
  spendReroll: null,

  /**
   * What Roll Call can rely on in this system; each entry shows or hides the matching feature.
   * - `advantage`: rolls take advantage.
   * - `autoDefeat`: the system marks the defeated itself.
   * - `bigMoments`: d20 rolls in chat can be read.
   * - `cover`: cover can be applied.
   * - `coverRolls`: cover is worked out inside attack and save rolls.
   * - `damageNumbers`: the system draws its own numbers.
   * - `deathSaves`: there is a roll to stay alive.
   * - `degrees`: rolls have degrees of success.
   * - `exhaustion`, `legendaryActions`, `massiveDamage`, `summons`: the system has them.
   * - `groupRoll`: own group initiative stays off.
   * - `groupedTokens`: same-creature tokens roll as one.
   * - `requestLinks`: the system's roll requests can be replaced.
   * @type {Object<string, boolean>}
   */
  provides: {},

  /** @type {string|null} Row Detail Lines labels for this system, or null. */
  detailLabels: null,

  /** @type {string|null} Hint key for the Defeated NPCs setting, when the system has its own way to mark them. */
  defeatedHint: null,

  /** @type {Object<string, string>} Lang key prefixes for settings this system words differently. */
  settingLabels: {},

  /** @type {string} Lang key naming the system's rolls to stay alive. */
  deathSavesLabel: 'ROLLCALL.Settings.BigMomentsRolls.Choices.death',

  /** @type {Object<string, boolean>} Encounter statistics the system gives data for. */
  tracks: {}
};
