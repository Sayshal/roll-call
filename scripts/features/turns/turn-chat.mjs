import { MODULE } from '../../constants.mjs';
import { initiativeMode, movedForward, sameGroup } from '../../utils/combat.mjs';
import { canSee, displayName, maskedLabel, playersSee } from '../../utils/privacy.mjs';
import { suiteEnabled } from '../../utils/settings.mjs';
import { combatantSide, sideName } from '../../utils/sides.mjs';
import { DeathRules } from '../defeat/death-rules.mjs';

/** Post a chat divider when each turn and round starts. */
export class TurnChat {
  /** Hook turn changes and chat rendering. */
  static register() {
    if (!suiteEnabled(MODULE.SUITES.REMINDERS)) return;
    Hooks.on('combatTurnChange', TurnChat.#onTurnChange);
    Hooks.on('renderChatMessageHTML', TurnChat.#onRender);
  }

  /**
   * Post one line for whose turn started. Primary GM only.
   * @param {Combat} combat The combat whose turn changed.
   * @param {{round: number, turn: number, combatantId: string}} prior State before the change.
   * @param {{round: number, turn: number, combatantId: string}} current State after the change.
   */
  static #onTurnChange(combat, prior, current) {
    if (!ATLAS.isPrimaryGM || !game.settings.get(MODULE.ID, MODULE.SETTINGS.TURN_CHAT) || !combat.active || !combat.started) return;
    const combatant = combat.combatants.get(current.combatantId);
    if (!movedForward(prior, current) || !combatant) return;
    const newRound = current.round > prior.round;
    if (newRound) TurnChat.#post(combat, null, current.round);
    if (initiativeMode() === 'side') {
      TurnChat.#postSide(combat, combatant, newRound ? null : combat.combatants.get(prior.combatantId), current.round);
      return;
    }
    if (!newRound && (prior.combatantId === combatant.id || sameGroup(combat.combatants.get(prior.combatantId), combatant))) return;
    if (DeathRules.deathSaveFor(combatant)) return;
    TurnChat.#post(combat, combatant, current.round);
  }

  /**
   * Post a side's divider when its turn starts in Side mode, whispered to GMs while the whole side is hidden.
   * @param {Combat} combat The combat.
   * @param {Combatant} combatant The side's first combatant.
   * @param {Combatant|null|undefined} previous Whose turn ended this round, if anyone's.
   * @param {number} round The round.
   * @returns {Promise<ChatMessage>|undefined} The message.
   */
  static #postSide(combat, combatant, previous, round) {
    const side = combatantSide(combatant);
    if (previous && combatantSide(previous) === side) return;
    const hidden = combat.combatants.every((member) => member.hidden || combatantSide(member) !== side);
    const name = sideName(side);
    return TurnChat.#create(name, hidden, { combatId: combat.id, combatantId: null, round, side: name });
  }

  /**
   * Create a turn line.
   * @param {string} text Text shown where Roll Call does not draw it.
   * @param {boolean} hidden Whisper it to GMs.
   * @param {object} turn Turn flag data.
   * @returns {Promise<ChatMessage>} The message.
   */
  static #create(text, hidden, turn) {
    return ChatMessage.create({
      content: `<p>${foundry.utils.escapeHTML(text)}</p>`,
      speaker: { alias: MODULE.NAME },
      whisper: hidden ? ChatMessage.getWhisperRecipients('GM') : [],
      flags: { [MODULE.ID]: { [MODULE.FLAGS.TURN]: turn } }
    });
  }

  /**
   * Post a turn divider, or a round divider without a combatant, whispered to GMs while its combatant is hidden.
   * @param {Combat} combat The combat.
   * @param {Combatant|null} combatant Whose turn starts.
   * @param {number} round The round.
   * @returns {Promise<ChatMessage>} The message.
   */
  static #post(combat, combatant, round) {
    const snapshot = combatant && { name: combatant.name, img: combatant.img, masked: playersSee(combatant, 'name') ? null : maskedLabel(combatant), actorUuid: combatant.actor?.uuid ?? null };
    const text = snapshot ? (snapshot.masked ?? snapshot.name) : _loc('ROLLCALL.TurnChat.Round', { round });
    return TurnChat.#create(text, !!combatant?.hidden, { combatId: combat.id, combatantId: combatant?.id ?? null, round, snapshot });
  }

  /**
   * The name and portrait a viewer may see on an ended encounter's turn line.
   * @param {object} snapshot The snapshot.
   * @returns {{name: string, img: string|null}} What to show.
   */
  static #fromSnapshot(snapshot) {
    const sees = game.user.isGM || !snapshot.masked || !!fromUuidSync(snapshot.actorUuid)?.testUserPermission(game.user, 'OWNER');
    return sees ? { name: snapshot.name, img: snapshot.img } : { name: snapshot.masked, img: null };
  }

  /**
   * Replace a turn line's stored content with the name and portrait this viewer may see.
   * @param {ChatMessage} message The rendered message.
   * @param {HTMLElement} html The message element.
   */
  static async #onRender(message, html) {
    const turn = message.getFlag(MODULE.ID, MODULE.FLAGS.TURN);
    const content = turn && html.querySelector('.message-content');
    if (!content) return;
    const combatant = turn.combatantId && game.combats.get(turn.combatId)?.combatants.get(turn.combatantId);
    let shown = { name: turn.side ?? null, img: null };
    if (combatant) shown = { name: displayName(game.user, combatant), img: canSee(game.user, combatant, 'name') ? combatant.img : null };
    else if (turn.snapshot) shown = TurnChat.#fromSnapshot(turn.snapshot);
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(MODULE.TEMPLATES.CHAT.TURN_LINE, { ...shown, round: turn.round });
  }
}
