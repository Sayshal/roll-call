import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { RequestDialog } from './request-dialog.mjs';
import { partyTokens, Requests } from './requests.mjs';

/** `@Request` journal links, the system's own request links, and Request Saves on item save cards. */
export class RequestLinks {
  /** @type {RegExp} `@Request[type:key dc:N showdc mode:gm]{label}`. */
  static #PATTERN = /@Request\[([^\]]+)\](?:\{([^}]+)\})?/gi;

  /** Register the enricher, the click handlers and the item save button. */
  static register() {
    CONFIG.TextEditor.enrichers.push({ pattern: RequestLinks.#PATTERN, enricher: RequestLinks.#enrich });
    document.addEventListener('click', RequestLinks.#onClick);
    Hooks.on('renderChatMessageHTML', RequestLinks.#onRenderMessage);
    Hooks.on('createChatMessage', RequestLinks.#onCreateMessage);
    Hooks.once('ready', () => {
      if (!game.user.isGM || !RequestLinks.#replaces()) return;
      getAdapter().interceptRequestLinks(RequestLinks.open);
      getAdapter().interceptCardRolls(RequestLinks.#onCardRoll);
    });
  }

  /**
   * Request options from a link's text, or null when it has no roll type.
   * @param {string} text The bracket contents.
   * @returns {object|null} Request options.
   */
  static parse(text) {
    const options = { types: [], dc: null, showDC: false, rollMode: 'public' };
    for (const part of text.trim().split(/\s+/)) {
      const [key, value] = part.split(':');
      const lower = key.toLowerCase();
      if (lower === 'dc' && Number.isNumeric(value)) options.dc = Number(value);
      else if (lower === 'showdc') options.showDC = true;
      else if (lower === 'mode' && value) options.rollMode = value;
      else options.types.push(part);
    }
    return options.types.length ? options : null;
  }

  /**
   * Build the link for GMs and the label alone for players.
   * @param {Array<string>} match The match.
   * @returns {HTMLElement|null} The element, or null to leave bad syntax as text.
   */
  static #enrich(match) {
    const options = RequestLinks.parse(match[1]);
    if (!options) return null;
    const label = match[2] ?? options.types.map((type) => Requests.typeLabel(type)).join(' / ');
    if (!game.user.isGM) {
      const span = document.createElement('span');
      span.textContent = label;
      return span;
    }
    const link = document.createElement('a');
    link.classList.add('rc-request-link');
    link.dataset.request = match[1];
    link.dataset.tooltip = _loc('ROLLCALL.Request.EnricherTooltip');
    link.innerHTML = '<i class="fa-solid fa-dice-d20"></i> ';
    link.append(label);
    return link;
  }

  /**
   * Open the request dialog for a link, or post at once with the bar's tokens on Shift-click.
   * @param {object} options Request options.
   * @param {PointerEvent} [event] The click.
   * @returns {Promise|RequestDialog} The request or the dialog.
   */
  static open(options, event) {
    if (event?.shiftKey) return Requests.requestRoll(partyTokens(), options);
    return RequestDialog.open(partyTokens(), options);
  }

  /**
   * Handle a click on an `@Request` link.
   * @param {PointerEvent} event The click.
   */
  static #onClick(event) {
    const link = event.target.closest('a.rc-request-link');
    if (!link || !game.user.isGM) return;
    event.preventDefault();
    const options = RequestLinks.parse(link.dataset.request);
    if (options) RequestLinks.open(options, event);
  }

  /**
   * Add Request Saves to an item's save card for GMs, unless Midi-QOL handles saves.
   * @param {ChatMessage} message The message.
   * @param {HTMLElement} html The rendered message.
   */
  static #onRenderMessage(message, html) {
    if (!game.user.isGM || RequestLinks.#midiSaves()) return;
    if (RequestLinks.#replaces()) {
      getAdapter().hideCardResults(message, html);
      const damage = getAdapter().damageRoll(message);
      if (damage && game.messages.contents.slice(-30).some((card) => Requests.data(card)?.origin?.item === damage.item)) getAdapter().hideDamageApply(html);
      return;
    }
    const save = getAdapter().saveRequestFromMessage(message, html);
    if (!save) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.classList.add('rc-request-saves', 'rc-btn');
    button.innerHTML = `<i class="fa-solid fa-dice-d20"></i> ${_loc('ROLLCALL.Request.RequestSaves')}`;
    button.addEventListener('click', () => RequestLinks.openForTargets(RequestLinks.#saveOptions(message, save)));
    const wrap = document.createElement('div');
    wrap.classList.add('roll-call');
    wrap.append(button);
    html.append(wrap);
  }

  /**
   * Open the request dialog for the user's targets, or the bar's tokens when nothing is targeted.
   * @param {object} preset Request options.
   * @returns {Promise<RequestDialog>} The rendered dialog.
   */
  static openForTargets(preset) {
    const targets = [...game.user.targets].map((token) => token.document);
    return new RequestDialog(targets.length ? targets : partyTokens(), { preset }).render({ force: true });
  }

  /**
   * Post the request card for an item card's save in place of the system's.
   * @param {ChatMessage} message The new message.
   */
  static #onCreateMessage(message) {
    if (!ATLAS.isPrimaryGM || !RequestLinks.#replaces() || RequestLinks.#midiSaves()) return;
    const targets = getAdapter().cardTargets(message);
    const save = targets.length ? getAdapter().saveRequestFromMessage(message) : null;
    if (!save) return;
    RequestLinks.#postAtOnce(targets, RequestLinks.#saveOptions(message, save));
  }

  /**
   * Request options for a save on an item card.
   * @param {ChatMessage} message The item card.
   * @param {{type: string, dc: number, flavor: string, item: string}} save The card's save.
   * @returns {object} Request options.
   */
  static #saveOptions(message, save) {
    return { types: [save.type], dc: save.dc, flavor: save.flavor, origin: { message: message.id, item: save.item } };
  }

  /**
   * Post a request for tokens with the last request's choices.
   * @param {TokenDocument[]} targets Tokens to ask.
   * @param {object} options Request options.
   * @returns {Promise} The request.
   */
  static #postAtOnce(targets, options) {
    const { showDC, rollNpcs, rollMode } = game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_DEFAULTS);
    return Requests.requestRoll(targets, { showDC, rollNpcs, rollMode, ...options });
  }

  /**
   * Post a card's save or check for the user's targets; Shift-click opens the dialog.
   * @param {object} options Request options from the card.
   * @param {PointerEvent} event The click.
   * @returns {Promise} The request or the dialog.
   */
  static #onCardRoll(options, event) {
    const targets = [...game.user.targets].map((token) => token.document);
    if (event.shiftKey || !targets.length) return RequestLinks.openForTargets(options);
    return RequestLinks.#postAtOnce(targets, options);
  }

  /**
   * Whether Roll Call replaces the system's roll requests and card rolls.
   * @returns {boolean} Whether it does.
   */
  static #replaces() {
    return game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_TAKE_OVER_ENRICHERS);
  }

  /**
   * Whether Midi-QOL is active and checks saves itself.
   * @returns {boolean} Whether it does.
   */
  static #midiSaves() {
    if (!game.modules.get('midi-qol')?.active) return false;
    return (game.settings.get('midi-qol', 'ConfigSettings')?.autoCheckSaves ?? 'none') !== 'none';
  }
}
