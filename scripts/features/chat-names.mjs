import { getAdapter } from '../adapters/registry.mjs';
import { MODULE } from '../constants.mjs';
import { canSee, displayName, maskedLabel, realNames } from '../utils/privacy.mjs';
import { onSettingChange, suiteEnabled } from '../utils/settings.mjs';

/** @type {string[]} Attributes that can spell out a name. */
const ATTRIBUTES = ['alt', 'aria-label', 'data-tooltip', 'data-tooltip-text', 'title'];

/** Puts the masked name on chat cards about combatants whose name Privacy hides from this player. */
export class ChatNames {
  /** @type {Set<string>} Ids of messages showing a masked name. */
  static #masked = new Set();

  /** Mask cards as they render, and draw them again when a name becomes known or hidden. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.PRIVACY)) return;
    Hooks.on('renderChatMessageHTML', ChatNames.#onRender);
    const refresh = foundry.utils.debounce(ChatNames.#refresh, 100);
    onSettingChange([MODULE.SETTINGS.NAME_MASK, MODULE.SETTINGS.PRIVACY_RULES], refresh);
    Hooks.on('updateCombatant', (_combatant, changes) => ('hidden' in changes || foundry.utils.hasProperty(changes, `flags.${MODULE.ID}.${MODULE.FLAGS.NAMED}`)) && refresh());
    Hooks.on(MODULE.HOOKS.NAME_SHOWN, refresh);
  }

  /** Draw every masked card again, keeping the chat log where it is while cards change height. */
  static async #refresh() {
    const messages = [...ChatNames.#masked].map((id) => game.messages.get(id)).filter(Boolean);
    ChatNames.#masked.clear();
    const log = ui.chat.element?.querySelector('.chat-scroll');
    const atBottom = ui.chat.isAtBottom;
    const top = log?.getBoundingClientRect().top;
    const reading = log && [...log.querySelectorAll('.message')].find((card) => card.getBoundingClientRect().bottom > top);
    const offset = reading?.getBoundingClientRect().top;
    await Promise.all(messages.map((message) => ui.chat.updateMessage(message)));
    if (atBottom) ui.chat.scrollBottom();
    else if (reading) log.scrollTop += (log.querySelector(`[data-message-id="${reading.dataset.messageId}"]`)?.getBoundingClientRect().top ?? offset) - offset;
  }

  /**
   * Mask a card now and whenever the system fills more of it in.
   * @param {ChatMessage} message The message.
   * @param {HTMLElement} html Its element.
   */
  static #onRender(message, html) {
    if (game.user.isGM) return;
    const rows = message.getFlag(MODULE.ID, MODULE.FLAGS.REQUEST)?.rows;
    if (rows) ChatNames.#masked.add(message.id);
    const scenes = new Set(Object.values(rows ?? {}).map((row) => row.sceneId));
    const combatants = game.combats.contents.flatMap((combat) => combat.combatants.contents).filter((combatant) => !rows || scenes.has(combatant.sceneId));
    const hidden = combatants.filter((combatant) => !canSee(game.user, combatant, 'name'));
    if (!hidden.length) return;
    const turn = message.getFlag(MODULE.ID, MODULE.FLAGS.TURN);
    if (hidden.some(({ id }) => id === turn?.combatantId)) ChatNames.#masked.add(message.id);
    const { token, actor } = message.speaker;
    const speaker = hidden.find((combatant) => (token ? combatant.tokenId === token : !!actor && combatant.actorId === actor));
    const labels = ChatNames.#labels(combatants, hidden, speaker);
    if (!labels.size) return;
    const names = [...labels.keys()].sort((a, b) => b.length - a.length).map((name) => RegExp.escape(name));
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join('|')})(?![\\p{L}\\p{N}])`, 'gu');
    const { IC, OOC, EMOTE } = CONST.CHAT_MESSAGE_STYLES;
    const typed = [IC, OOC, EMOTE].includes(message.style);
    const mask = () => {
      const changed = ChatNames.#mask(typed ? html.querySelector('.message-header') : html, pattern, labels, hidden);
      if (changed) ChatNames.#masked.add(message.id);
    };
    mask();
    if (!typed) new MutationObserver(mask).observe(html, { childList: true, subtree: true });
  }

  /**
   * The masked name to show for each hidden real name.
   * @param {Combatant[]} combatants Every combatant.
   * @param {Combatant[]} hidden Those whose name is hidden.
   * @param {Combatant|undefined} speaker The message's speaker, when its name is hidden.
   * @returns {Map<string, string>} Masked names by real name.
   */
  static #labels(combatants, hidden, speaker) {
    const known = new Set(combatants.filter((combatant) => !hidden.includes(combatant)).flatMap(realNames));
    const labels = new Map();
    for (const combatant of hidden) for (const name of new Set(realNames(combatant))) labels.set(name, known.has(name) ? name : maskedLabel(combatant, { numbered: !labels.has(name) }));
    if (speaker) for (const name of realNames(speaker)) labels.set(name, displayName(game.user, speaker));
    return labels;
  }

  /**
   * Replace names in an element's text and tooltips.
   * @param {HTMLElement|null} root The element.
   * @param {RegExp} pattern Matches any hidden name.
   * @param {Map<string, string>} labels Masked names by real name.
   * @param {Combatant[]} hidden Combatants whose name is hidden.
   * @returns {boolean} Whether anything was replaced.
   */
  static #mask(root, pattern, labels, hidden) {
    if (!root) return false;
    let changed = false;
    const replace = (text, element) => {
      const masked = text.replace(pattern, (name) => {
        const uuid = getAdapter().namedUuid(element);
        const target = uuid && hidden.find((combatant) => combatant.token?.uuid === uuid || combatant.actor?.uuid === uuid);
        return target ? maskedLabel(target) : labels.get(name);
      });
      if (masked !== text) changed = true;
      return masked;
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const { currentNode: node } = walker;
      const text = replace(node.data, node.parentElement);
      if (text !== node.data) node.data = text;
    }
    for (const attribute of ATTRIBUTES)
      for (const element of root.querySelectorAll(`[${attribute}]`)) {
        const value = element.getAttribute(attribute);
        const text = replace(value, element);
        if (text !== value) element.setAttribute(attribute, text);
      }
    return changed;
  }
}
