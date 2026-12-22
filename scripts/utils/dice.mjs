import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';

/** @type {number} How long a result waits for its dice to show up at all, in milliseconds. */
const NO_DICE_TIMEOUT = 1000;

/** @type {Map<string, object|null>} Initiative rolls by id, null once landed. */
const initiativeRolls = new Map();

/** @type {Map<string, ChatMessage>} Initiative messages whose dice are rolling, by id. */
const initiativeMessages = new Map();

/** @type {Map<string, string>} Roll id of each combatant this client is rolling initiative for. */
const ownRolls = new Map();

/** @type {WeakMap<Combat, string[]>} Combatant ids in the order last drawn with every die down. */
const settledOrders = new WeakMap();

/** @type {Map<string, {tally: object, timer: number}>} Death save tallies from before a roll still on the table, by actor uuid. */
const heldTallies = new Map();

/** @type {Set<string>} Uuids of the actors rolling a death save on a request card from this client. */
const deathRolls = new Set();

/**
 * Whether results wait for 3D dice on this device: Dice So Nice shows them here and holds back chat messages.
 * @returns {boolean} Whether they do.
 */
function waitsForDice() {
  return !!game.dice3d?.isEnabled() && !game.settings.get('dice-so-nice', 'immediatelyDisplayChatMessages');
}

/**
 * Whether a message's 3D dice are still rolling here.
 * @param {ChatMessage} message The message.
 * @returns {boolean} Whether they are.
 */
export function diceRolling(message) {
  return !!message._dice3danimating && waitsForDice();
}

/**
 * Wait for a message's 3D dice to land here, or for a throw nobody has made yet to be deleted with its message.
 * @param {ChatMessage} message The message.
 * @returns {Promise<boolean>} Settles when its result may show, with false when the throw was never made.
 */
export async function messageDice(message) {
  if (!game.dice3d) return true;
  let hook;
  let thrown = true;
  const deleted = new Promise((resolve) => {
    hook = Hooks.on('deleteChatMessage', ({ id }) => {
      const state = id === message.id && message.getFlag('dice-so-nice', 'interactiveThrow')?.state;
      if (!state) return;
      thrown = state !== 'pending';
      resolve();
    });
  });
  await Promise.race([game.dice3d.waitFor3DAnimationByMessageID(message.id), deleted]);
  Hooks.off('deleteChatMessage', hook);
  return thrown;
}

/**
 * Throw 3D dice on this device only, for a roll without a chat message. A tab in the background throws none.
 * @param {Roll} roll The roll.
 * @param {User} user Whose dice they are.
 * @param {object} speaker Chat speaker of the roller.
 * @param {boolean} secret Whether some users can't see the roll.
 * @returns {Promise<void>|null} Settles when they land, or null when this device shows none.
 */
export function throwDice(roll, user, speaker, secret) {
  if (!game.dice3d?.isEnabled() || document.hidden) return null;
  return game.dice3d
    .showForRoll(roll, user, false, null, false, null, speaker, { ghost: false, secret: secret && game.settings.get('dice-so-nice', 'hide3dDiceOnSecretRolls') })
    .then(() => {})
    .catch((error) => ATLAS.log(1, '3D dice failed:', error));
}

/**
 * Wait for dice before going on with the encounter.
 * @param {Promise<void>} dice Settles when the dice land.
 * @returns {Promise<void>} Settles then, or when the tab goes to the background.
 */
export function diceOrHidden(dice) {
  if (document.hidden) return Promise.resolve();
  let onChange;
  const hidden = new Promise((resolve) => {
    onChange = () => resolve();
    document.addEventListener('visibilitychange', onChange);
  });
  return Promise.race([dice, hidden]).finally(() => document.removeEventListener('visibilitychange', onChange));
}

/**
 * Whether initiative dice are still rolling here, for a combatant or its group, or for anyone in a combat.
 * @param {Combatant|Combat} document The combatant or combat.
 * @returns {boolean} Whether they are.
 */
export function initiativeRolling(document) {
  const rolls = [...initiativeRolls.values()].filter(Boolean);
  if (!rolls.length) return false;
  if (document instanceof Combat) return rolls.some((roll) => roll.combat === document);
  const ids = [document.id, ...[...(document.group?.members ?? [])].map((member) => member.id)];
  return rolls.some((roll) => ids.some((id) => roll.combatants.has(id)));
}

/**
 * Wait for initiative dice to land here, for a combatant and its group, or for everyone in a combat.
 * @param {Combatant|Combat} document The combatant or combat.
 * @returns {Promise<void>} Settles when the result may show.
 */
export function initiativeLanded(document) {
  if (!initiativeRolling(document)) return Promise.resolve();
  return diceOrHidden(
    new Promise((resolve) => {
      const hook = Hooks.on(MODULE.HOOKS.INITIATIVE_SHOWN, () => {
        if (initiativeRolling(document)) return;
        Hooks.off(MODULE.HOOKS.INITIATIVE_SHOWN, hook);
        resolve();
      });
    })
  );
}

/**
 * Whether a round started elsewhere while this device still rolls its initiative.
 * @param {Combat|null|undefined} combat The combat.
 * @returns {boolean} Whether it did.
 */
export function turnHeld(combat) {
  return [...initiativeRolls.values()].some((roll) => roll && roll.combat === combat && roll.round !== combat.round);
}

/**
 * Treat other dice that decide who acts first as initiative, and hold a combat's turn until they land.
 * @param {string} id Id of the throw.
 * @param {Combat} combat The combat.
 * @param {Promise<void>} dice Settles when they land.
 */
export function holdTurns(id, combat, dice) {
  initiativeRolls.set(id, { combat, round: null, combatants: new Set(), messages: new Set(), timer: 0 });
  dice.then(() => releaseInitiative(id));
}

/**
 * Wait for a combat's initiative dice before starting a round.
 * @param {Combat} combat The combat.
 * @returns {Promise<void>} Settles when the round may start.
 */
export function finishInitiative(combat) {
  const throws = game.dice3d?.pendingThrows;
  if (throws)
    for (const message of game.messages) {
      if (!message.getFlag('core', 'initiativeRoll') || message.getFlag('dice-so-nice', 'interactiveThrow')?.state !== 'pending') continue;
      if (combat.combatants.some((combatant) => rolledFor(message, combatant))) throws.forceResolvePending(message.id);
    }
  return initiativeLanded(combat);
}

/**
 * A combat's display order, kept as it was while initiative dice roll.
 * @param {Combat} combat The combat.
 * @param {Combatant[]} order Its order now.
 * @returns {Combatant[]} The order to show.
 */
export function settledOrder(combat, order) {
  if (!initiativeRolling(combat)) {
    settledOrders.set(
      combat,
      order.map((combatant) => combatant.id)
    );
    return order;
  }
  const before = (settledOrders.get(combat) ?? combat.combatants.map((combatant) => combatant.id)).map((id) => combat.combatants.get(id)).filter(Boolean);
  return [...before, ...order.filter((combatant) => !before.includes(combatant))];
}

/**
 * Death save successes and failures, as they stood before a save whose dice are still rolling.
 * @param {Actor} actor The actor.
 * @returns {{success: number, failure: number}|null} The tally.
 */
export function shownDeathTally(actor) {
  return heldTallies.get(actor?.uuid)?.tally ?? getAdapter().deathTally(actor);
}

/**
 * Keep showing a death save tally from before a roll.
 * @param {Actor} actor The actor.
 * @param {object|null} tally The tally.
 * @param {Promise<void>} [dice] Settles when the dice land. Without it the tally shows again unless dice follow.
 */
export function holdDeathTally(actor, tally, dice) {
  if (!waitsForDice()) return;
  const earlier = heldTallies.get(actor.uuid);
  clearTimeout(earlier?.timer);
  const held = { tally: earlier?.tally ?? tally };
  if (!held.tally) return;
  heldTallies.set(actor.uuid, held);
  const release = () => {
    if (heldTallies.get(actor.uuid) !== held) return;
    heldTallies.delete(actor.uuid);
    ui.combat?.render();
  };
  if (dice) dice.then(release);
  else held.timer = setTimeout(release, NO_DICE_TIMEOUT);
}

/**
 * Roll a death save without a chat message, and have every client keep the tally from before it until the dice land.
 * @param {Actor} actor The actor.
 * @param {Function} roll Makes the roll.
 * @returns {Promise<Roll|null>} The roll.
 */
export async function withHeldTally(actor, roll) {
  deathRolls.add(actor.uuid);
  try {
    return await roll();
  } finally {
    deathRolls.delete(actor.uuid);
  }
}

/**
 * Let an initiative roll show.
 * @param {string} id Its id.
 */
function releaseInitiative(id) {
  const roll = initiativeRolls.get(id);
  if (!roll) return;
  clearTimeout(roll.timer);
  initiativeRolls.set(id, null);
  if (game.combats.has(roll.combat.id)) roll.combat._updateTurnMarkers();
  Hooks.callAll(MODULE.HOOKS.INITIATIVE_SHOWN, roll.combat);
  ui.combat?.render();
}

/**
 * Whether an initiative message is a combatant's.
 * @param {ChatMessage} message The message.
 * @param {Combatant} combatant The combatant.
 * @returns {boolean} Whether it is.
 */
function rolledFor({ speaker }, combatant) {
  return speaker.token ? speaker.token === combatant.tokenId : !!speaker.actor && speaker.actor === combatant.actorId;
}

/**
 * Hold back an initiative rolled with 3D dice.
 * @param {Combatant} combatant The updated combatant.
 * @param {object} changes The update.
 * @param {object} options Update options, holding the roll's id.
 */
function onUpdateCombatant(combatant, changes, options) {
  if (changes.initiative == null || !waitsForDice()) return;
  const messages = [...initiativeMessages.values()].filter((message) => rolledFor(message, combatant));
  const id = options.rollCallInitiative ?? messages[0]?.id;
  if (!id || initiativeRolls.get(id) === null) return;
  if (!initiativeRolls.has(id))
    initiativeRolls.set(id, {
      combat: combatant.parent,
      round: combatant.parent.round,
      combatants: new Set(),
      messages: new Set(),
      timer: messages.length ? 0 : setTimeout(releaseInitiative, NO_DICE_TIMEOUT, id)
    });
  const roll = initiativeRolls.get(id);
  roll.combatants.add(combatant.id);
  for (const message of messages) roll.messages.add(message.id);
}

/**
 * Follow the 3D dice of initiative rolls and death saves posted to chat.
 * @param {ChatMessage} message The new message.
 */
async function onCreateMessage(message) {
  if (getAdapter().isDeathSave(message) && message.speakerActor) {
    holdDeathTally(message.speakerActor, foundry.utils.deepClone(getAdapter().deathTally(message.speakerActor)), messageDice(message));
    return;
  }
  if (!message.getFlag('core', 'initiativeRoll')) return;
  initiativeMessages.set(message.id, message);
  for (const roll of initiativeRolls.values()) {
    if (![...(roll?.combatants ?? [])].some((id) => rolledFor(message, roll.combat.combatants.get(id) ?? {}))) continue;
    clearTimeout(roll.timer);
    roll.messages.add(message.id);
  }
  await messageDice(message);
  initiativeMessages.delete(message.id);
  for (const [id, roll] of initiativeRolls) if (roll?.messages.delete(message.id) && !roll.messages.size) releaseInitiative(id);
}

/** Hold back initiative and death saves until their 3D dice land. */
export function registerDice() {
  if (!game.modules.get('dice-so-nice')?.active) return;
  const proto = CONFIG.Combat.documentClass.prototype;
  const rollInitiative = proto.rollInitiative;
  proto.rollInitiative = async function (ids, options) {
    const id = foundry.utils.randomID();
    const combatants = [ids].flat();
    for (const combatant of combatants) ownRolls.set(combatant, id);
    try {
      return await rollInitiative.call(this, ids, options);
    } finally {
      for (const combatant of combatants) if (ownRolls.get(combatant) === id) ownRolls.delete(combatant);
    }
  };
  const startCombat = proto.startCombat;
  proto.startCombat = async function (...args) {
    await finishInitiative(this);
    return this.started ? this : startCombat.apply(this, args);
  };
  const nextRound = proto.nextRound;
  proto.nextRound = async function (...args) {
    const { round } = this;
    if (game.user.isGM) await finishInitiative(this);
    return this.round === round ? nextRound.apply(this, args) : this;
  };
  Hooks.on('updateCombat', (combat, changes) => {
    if ('round' in changes && ATLAS.isPrimaryGM) finishInitiative(combat);
  });
  const updateTurnMarkers = proto._updateTurnMarkers;
  proto._updateTurnMarkers = function () {
    if (!turnHeld(this) || !game.combats.has(this.id)) updateTurnMarkers.call(this);
  };
  Hooks.on('preUpdateActor', (actor, _changes, options) => {
    if (deathRolls.has(actor.uuid)) options.rollCallTally = foundry.utils.deepClone(getAdapter().deathTally(actor));
  });
  Hooks.on('updateActor', (actor, _changes, options) => options.rollCallTally && holdDeathTally(actor, options.rollCallTally));
  Hooks.on('preUpdateCombatant', (combatant, changes, options) => {
    if ('initiative' in changes && ownRolls.has(combatant.id)) options.rollCallInitiative = ownRolls.get(combatant.id);
  });
  Hooks.on('updateCombatant', onUpdateCombatant);
  Hooks.on('createChatMessage', onCreateMessage);
}
