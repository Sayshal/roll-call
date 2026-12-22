import { getAdapter } from '../../adapters/registry.mjs';
import { MODULE } from '../../constants.mjs';
import { diceRolling, messageDice, shownDeathTally } from '../../utils/dice.mjs';
import { nudgeRoll } from '../../utils/nudge.mjs';
import { canSee, deathSavesHidden, maskedLabel, realNames } from '../../utils/privacy.mjs';
import { requestPath, Requests, rowActor, rowToken, statusName } from './requests.mjs';

/** Renders request cards for each viewer from their flags, and handles the card's buttons. */
export class RequestCard {
  /** @type {Object<number, string>} Mark label keys by degree of success. */
  static #DEGREES = { 0: 'ROLLCALL.Request.CriticalFail', 1: 'ROLLCALL.Request.Fail', 2: 'ROLLCALL.Request.Pass', 3: 'ROLLCALL.Request.CriticalPass' };

  /** Draw request cards as they render. */
  static register() {
    Hooks.on('renderChatMessageHTML', RequestCard.#onRender);
    Hooks.on('createChatMessage', RequestCard.#onDamageRoll);
  }

  /**
   * Fill a save card's damage box when its item rolls damage. GM only.
   * @param {ChatMessage} message The new message.
   */
  static async #onDamageRoll(message) {
    const damage = game.user.isGM && getAdapter().damageRoll(message);
    if (!damage) return;
    const cards = game.messages.contents.slice(-30).filter((card) => Requests.data(card)?.origin?.item === damage.item);
    if (!cards.length) return;
    if (!(await messageDice(message))) return;
    if (!game.settings.get(MODULE.ID, MODULE.SETTINGS.REQUEST_TAKE_OVER_ENRICHERS)) {
      for (const card of cards) ui.chat.updateMessage(card);
      return;
    }
    if (!ATLAS.isPrimaryGM) return;
    await cards.at(-1).update({
      [requestPath('damage')]: damage.total,
      [requestPath('damageFormula')]: damage.formula,
      [requestPath('damageRolls')]: damage.rolls.map((roll) => roll.toJSON())
    });
    await message.delete();
  }

  /**
   * The newest damage roll of a save card's item since the item was used.
   * @param {object} request The request flags.
   * @returns {{item: string, total: number, rolls: Roll[]}|null} Damage.
   */
  static #savedDamage(request) {
    const { item, message } = request.origin ?? {};
    if (!item) return null;
    const messages = game.messages.contents;
    const start = messages.findIndex((entry) => entry.id === message);
    if (start < 0) return null;
    for (let index = messages.length - 1; index > start; index--) {
      const damage = getAdapter().damageRoll(messages[index]);
      if (damage?.item === item && !diceRolling(messages[index])) return damage;
    }
    return null;
  }

  /**
   * Fold the rows of tokens that roll as one group into a single row.
   * @param {object[]} rows Row contexts, in display order.
   * @returns {object[]} Rows, one per group.
   */
  static #groupRows(rows) {
    const groups = Map.groupBy(
      rows.filter((row) => row.groupKey),
      (row) => row.groupKey
    );
    return rows.flatMap((row) => {
      const members = groups.get(row.groupKey);
      if (!members || members.length < 2) return [row];
      if (members[0] !== row) return [];
      const numbered = new Set(members.map((member) => member.name)).size > 1;
      const name = row.groupName ?? (numbered ? row.name.replace(/\s\d+$/, '') : row.name);
      const group = { ...row, name, count: members.length, members: members.map((member) => member.tokenId).join(' '), sub: null, canNudge: false };
      const same = members.every((member) => member.rolled && member.total === row.total && member.badge === row.badge && member.secret === row.secret);
      if (same) return [group];
      return [
        {
          ...group,
          rolled: false,
          canRoll: members.some((member) => member.canRoll),
          waiting: members.some((member) => member.waiting),
          menu: false,
          split: { passed: members.filter((member) => member.passed === true).length, failed: members.filter((member) => member.passed === false).length }
        }
      ];
    });
  }

  /** @type {'select'|'target'} Whether the outcome buttons select or target tokens. */
  static #pickMode = 'select';

  /**
   * Switch the outcome buttons between selecting and targeting, on every card.
   * @param {'select'|'target'} mode New mode.
   */
  static #setPickMode(mode) {
    RequestCard.#pickMode = mode;
    for (const toggle of document.querySelectorAll('.rc-request-pick [data-rc-action="pickMode"]')) toggle.setAttribute('aria-pressed', String(toggle.dataset.mode === mode));
  }

  /** @type {Map<string, number>} Horizontal ink offsets of totals, keyed by font and text. */
  static #inkOffsets = new Map();

  /**
   * Shift a total so its drawn digits, not their advance widths, sit centred on the die.
   * @param {HTMLElement} element The total.
   */
  static #centerInk(element) {
    const style = getComputedStyle(element);
    const font = `${style.fontWeight} ${parseFloat(style.fontSize) * 10}px ${style.fontFamily}`;
    const text = element.textContent;
    const key = `${font}|${text}`;
    if (!RequestCard.#inkOffsets.has(key)) {
      const context = document.createElement('canvas').getContext('2d');
      context.font = font;
      const metrics = context.measureText(text);
      const inkCenter = (metrics.actualBoundingBoxRight - metrics.actualBoundingBoxLeft) / 2;
      RequestCard.#inkOffsets.set(key, (metrics.width / 2 - inkCenter) / 10);
    }
    element.style.translate = `${RequestCard.#inkOffsets.get(key)}px 0`;
  }

  /**
   * Replace a request card's stored content with the rows this viewer may see.
   * @param {ChatMessage} message The rendered message.
   * @param {HTMLElement} html The message element.
   */
  static async #onRender(message, html) {
    const request = Requests.data(message);
    const content = request && html.querySelector('.message-content');
    if (!content) return;
    html.classList.add('roll-call', 'rc-card-message');
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(MODULE.TEMPLATES.ROLL_BAR.CARD, RequestCard.#context(message));
    requestAnimationFrame(() => content.querySelectorAll('.rc-request-face strong').forEach((total) => RequestCard.#centerInk(total)));
    content.addEventListener('click', (event) => RequestCard.#onClick(event, message));
    const ContextMenu = foundry.applications.ux.ContextMenu.implementation;
    new ContextMenu(content, '.rc-request-total[data-menu]', RequestCard.#badgeEntries(message), { eventName: 'click', fixed: true, jQuery: false, classes: ['roll-call', 'rc-menu'] });
    const dieEntries = [...(getAdapter().provides.advantage ? RequestCard.#advantageEntries(message) : []), ...(game.user.isGM ? RequestCard.#dieEntries(message) : [])];
    if (dieEntries.length) new ContextMenu(content, '[data-rc-action="roll"]', dieEntries, { fixed: true, jQuery: false, classes: ['roll-call', 'rc-menu'] });
    else
      content.addEventListener('contextmenu', (event) => {
        const button = event.target.closest('[data-rc-action="roll"]');
        if (!button) return;
        event.preventDefault();
        event.stopPropagation();
        RequestCard.#rollWithDialog(message, button);
      });
    Requests.markGrab(message, content);
  }

  /**
   * Roll a row through the system's roll dialog.
   * @param {ChatMessage} message The card.
   * @param {HTMLElement} button The row's die.
   */
  static #rollWithDialog(message, button) {
    RequestCard.#rollFrom(message, button, { fastForward: false });
  }

  /**
   * Token ids behind the row holding an element: every member of a group row, otherwise the row's own.
   * @param {HTMLElement} element An element inside the row.
   * @returns {string[]} Token ids.
   */
  static #rowIds(element) {
    const row = element.closest('[data-token-id]');
    return row.dataset.members?.split(' ') ?? [row.dataset.tokenId];
  }

  /**
   * Roll the row holding an element: one roll shared by a whole group row, otherwise the row's own.
   * @param {ChatMessage} message The card.
   * @param {HTMLElement} element An element inside the row.
   * @param {object} options Options for the roll.
   * @returns {Promise<void>} Resolves once the roll is sent.
   */
  static #rollFrom(message, element, options) {
    const ids = RequestCard.#rowIds(element);
    if (ids.length > 1) return Requests.rollGroup(message, ids, options);
    const row = element.closest('[data-token-id]');
    return Requests.rollRow(message, row.dataset.tokenId, { type: row.querySelector('select[name=type]')?.value, ...options });
  }

  /**
   * The result badge's menu: reroll choices for its owner and the GM, then the GM's tools.
   * @param {ChatMessage} message The card.
   * @returns {object[]} Context menu entries.
   */
  static #badgeEntries(message) {
    const can = (flag) => (target) => target.dataset[flag] === 'true';
    const reroll = (keep, label, icon) => ({
      label,
      icon: `<i class="fa-solid ${icon}"></i>`,
      visible: can('reroll'),
      onClick: (_event, target) => Requests.rerollRow(message, RequestCard.#rowIds(target), { keep })
    });
    return [
      reroll('new', 'ROLLCALL.Request.RerollKeepNew', 'fa-rotate'),
      reroll('best', 'ROLLCALL.Request.RerollKeepBest', 'fa-arrow-up'),
      reroll('worst', 'ROLLCALL.Request.RerollKeepWorst', 'fa-arrow-down'),
      {
        label: 'ROLLCALL.Request.RerollHeroPoint',
        icon: '<i class="fa-solid fa-star"></i>',
        visible: (target) => {
          const { actorUuid } = Requests.data(message).rows[RequestCard.#rowIds(target)[0]];
          return can('reroll')(target) && !!getAdapter().spendReroll && getAdapter().heroPoints(fromUuidSync(actorUuid))?.value > 0;
        },
        onClick: (_event, target) => Requests.rerollRow(message, RequestCard.#rowIds(target), { keep: 'new', heroPoint: true })
      },
      { label: 'ROLLCALL.Request.Reveal', icon: '<i class="fa-solid fa-eye"></i>', visible: can('reveal'), onClick: (_event, target) => Requests.reveal(message, RequestCard.#rowIds(target)) }
    ];
  }

  /**
   * Context menu entries rolling a row's die with advantage or disadvantage.
   * @param {ChatMessage} message The card.
   * @returns {object[]} Menu entries.
   */
  static #advantageEntries(message) {
    const roll = (target, mode) => RequestCard.#rollFrom(message, target, { [mode]: true, fastForward: true });
    return [
      { label: 'ROLLCALL.Request.Advantage', icon: '<i class="fa-solid fa-angles-up"></i>', onClick: (_event, target) => roll(target, 'advantage') },
      { label: 'ROLLCALL.Request.Disadvantage', icon: '<i class="fa-solid fa-angles-down"></i>', onClick: (_event, target) => roll(target, 'disadvantage') }
    ];
  }

  /**
   * GM context menu entries of a row's die.
   * @param {ChatMessage} message The card.
   * @returns {object[]} Menu entries.
   */
  static #dieEntries(message) {
    return [
      { label: 'ROLLCALL.Request.RollDialog', icon: '<i class="fa-solid fa-dice-d20"></i>', onClick: (_event, target) => RequestCard.#rollWithDialog(message, target) },
      {
        label: 'ROLLCALL.Request.Grab',
        icon: '<i class="fa-solid fa-hand"></i>',
        visible: (target) => target.dataset.grab === 'true',
        onClick: (_event, target) => Requests.grab(message, RequestCard.#rowIds(target))
      }
    ];
  }

  /**
   * Card context for the current user.
   * @param {ChatMessage} message The card.
   * @returns {object} Template context.
   */
  static #context(message) {
    const request = Requests.shown(message);
    const adapter = getAdapter();
    const { isGM } = game.user;
    const whole = Object.keys(request.rows).length === Object.keys(Requests.data(message).rows).length;
    const view = {
      request,
      adapter,
      isGM,
      contest: request.kind === 'contest',
      complete: Requests.isComplete(message, request),
      seesDC: isGM || request.showDC,
      seesMarks: isGM || (request.showDC && request.rollMode === 'public'),
      types: request.types.map((type) => ({ id: type, label: Requests.typeLabel(type) })),
      winner: whole ? Requests.winner(request) : null
    };
    const { contest, complete, seesDC, seesMarks, types } = view;
    const rows = Object.entries(request.rows)
      .map(([tokenId, row]) => RequestCard.#rowContext(view, tokenId, row))
      .sort((first, second) => second.mine - first.mine);
    if (contest && rows.some((row) => !row.seesTotal)) for (const row of rows) row.winner = false;
    for (const row of rows) if (row.winner) row.badge = 'is-pass';
    const stealthRows = rows.filter((row) => row.observers);
    const skipped = new Set(rows.filter((row) => row.notNeeded).map((row) => row.tokenId));
    const needed = Object.entries(request.rows).flatMap(([tokenId, row]) => (skipped.has(tokenId) ? [] : [row]));
    return {
      flavor: request.flavor,
      types: contest ? (request.title ?? _loc('ROLLCALL.Contest.Title')) : (request.title ?? types.map((type) => type.label).join(' / ')),
      dc: seesDC ? request.dc : null,
      rows: RequestCard.#groupRows(rows),
      complete,
      group: !!request.group,
      banner: complete && request.dc != null && seesMarks ? RequestCard.#banner(request) : null,
      progress: contest ? null : RequestCard.#progress(needed, request.dc != null && seesMarks),
      average: contest ? null : RequestCard.#average(request),
      damage: isGM && complete ? RequestCard.#damageBox(request, adapter) : null,
      isGM,
      contest,
      hasDC: request.dc != null,
      degrees: request.dc != null && !!adapter.provides.degrees,
      pickTarget: RequestCard.#pickMode === 'target',
      note: stealthRows.length === 1 ? RequestCard.#unseenNote(stealthRows[0].observers) : null,
      outcome: RequestCard.#outcome(request, isGM),
      death: request.death
    };
  }

  /**
   * One row of the card as this viewer sees it.
   * @param {object} view What every row needs: the card, its request, the adapter and the viewer's rights.
   * @param {string} tokenId Row key.
   * @param {object} row Stored row.
   * @returns {object} Row context.
   */
  static #rowContext(view, tokenId, row) {
    const { request, adapter, isGM, contest, seesDC, seesMarks, types, winner } = view;
    const actor = fromUuidSync(row.actorUuid);
    const token = rowToken(tokenId, row);
    const owner = !!actor?.isOwner;
    const masked = RequestCard.#mask(tokenId, row) != null;
    const name = RequestCard.#rowName(tokenId, row);
    const groupKey = Requests.groupKey(request, tokenId, row);
    const rolled = row.total != null;
    const idle = !row.rolling;
    const notNeeded = idle && ['death', 'recovery'].includes(row.type) && !rolled && (adapter.dyingType(actor) !== row.type || !!token?.combatant?.getFlag(MODULE.ID, MODULE.FLAGS.STABLE));
    const seesTotal = Requests.seesTotal(request, tokenId);
    const settled = seesTotal ? row.settled : null;
    const seesMark = rolled && row.passed != null && seesDC && (seesTotal || seesMarks);
    const degree = row.degree ?? (row.passed ? 2 : 1);
    const canRoll = idle && !rolled && owner && !notNeeded;
    const canReroll = idle && rolled && !!row.roll && owner && (isGM || !row.reroll);
    const seesNotice = request.kind === 'stealth' && seesTotal && seesDC;
    return {
      tokenId,
      groupKey: groupKey && `${groupKey}.${masked}`,
      groupName: masked ? null : (actor?.name ?? name),
      name,
      mine: !isGM && owner,
      sub: seesTotal && row.reroll ? _loc(`ROLLCALL.Request.Kept.${row.reroll.heroPoint ? 'heroPoint' : row.reroll.keep}`) : null,
      waiting: !rolled && !notNeeded,
      img: token?.texture.src ?? (actor ?? RequestCard.#baseActor(row))?.img ?? CONST.DEFAULT_TOKEN,
      rolled,
      total: seesTotal ? row.total : null,
      seesTotal,
      secret: rolled && !seesTotal,
      passed: seesMark ? row.passed : null,
      badge: [seesMark ? (row.passed ? 'is-pass' : 'is-fail') : '', seesTotal && row.natural ? `is-nat-${row.natural}` : ''].join(' '),
      mark: seesMark ? { 0: 'fa-circle-xmark', 1: 'fa-xmark', 2: 'fa-check', 3: 'fa-check-double' }[degree] : null,
      markTip: seesMark ? _loc(RequestCard.#DEGREES[degree]) : null,
      tally: request.group === 'majority' && seesMark ? RequestCard.#tally(row) : null,
      type: rolled && types.length > 1 && !contest ? Requests.typeLabel(row.type) : null,
      canRoll,
      notNeeded,
      choices:
        canRoll && !row.type && (row.choices?.length ?? types.length) > 1
          ? (row.choices ? types.filter((type) => row.choices.includes(type.id)) : types).filter((type) => Requests.canRoll(row, actor, type.id))
          : null,
      rollHint: canRoll ? _loc(adapter.provides.advantage ? 'ROLLCALL.Request.RollHint' : 'ROLLCALL.Request.RollHintPlain') : null,
      canMark: idle && isGM && rolled && row.passed != null,
      canNudge: idle && isGM && !rolled && !notNeeded && !row.npc && !request.death,
      canReroll,
      canGrab: isGM && !rolled && row.type !== Requests.INITIATIVE,
      contestType: contest ? Requests.typeLabel(row.type) : null,
      mode: row.mode && row.mode !== 'normal' && !rolled ? _loc(`ROLLCALL.Request.Mode.${row.mode}`) : null,
      winner: contest && winner === tokenId,
      canRule: contest && isGM && rolled && winner == null && view.complete,
      observers: seesNotice ? RequestCard.#observers(request, row.total, isGM) : null,
      side: contest ? row.side : null,
      canReveal: isGM && rolled && request.rollMode === 'blind' && !row.revealed,
      struck: row.reroll && seesTotal ? row.reroll.total : null,
      settled,
      deathTally: request.death && !deathSavesHidden() ? RequestCard.#deathTally(settled ?? shownDeathTally(actor)) : null,
      menu: canReroll || (idle && isGM && rolled)
    };
  }

  /**
   * Whether this viewer reads every total on a card, so its average gives nothing away.
   * @param {object} request The request flags, with the rows this viewer sees.
   * @returns {boolean} Whether they do.
   */
  static #readsAll(request) {
    return game.user.isGM || (request.rollMode === 'public' && !Object.keys(request.rows).some((tokenId) => Requests.hidesTotal(request, tokenId)));
  }

  /**
   * The average line of a finished check this viewer may read.
   * @param {object} request The request flags, with the rows this viewer sees.
   * @returns {number|null} Average total, or null when none shows.
   */
  static #average(request) {
    const all = Object.values(request.rows);
    const shows =
      !request.group && all.length > 1 && all.every((row) => row.total != null) && !request.types.some((type) => ['initiative', 'death', 'recovery'].includes(type)) && RequestCard.#readsAll(request);
    return shows ? Math.round((all.reduce((sum, row) => sum + row.total, 0) / all.length) * 10) / 10 : null;
  }

  /**
   * The damage box of a finished save request.
   * @param {object} request The request flags.
   * @param {object} adapter The system adapter.
   * @returns {{amount: number|string, formula: string|null, applied: boolean, hint: string}|null} Damage box, or null.
   */
  static #damageBox(request, adapter) {
    if (request.dc == null || !request.types.every((type) => type.startsWith('save:'))) return null;
    return {
      amount: request.damage ?? RequestCard.#savedDamage(request)?.total ?? '',
      formula: request.damageFormula ?? null,
      applied: !!request.applied,
      hint: adapter.provides.degrees ? 'ROLLCALL.Request.ApplyDamageDegrees' : 'ROLLCALL.Request.ApplyDamage'
    };
  }

  /**
   * A dying character's saves and fails, as three dots each.
   * @param {{success: number, failure: number}|null} tally The tally.
   * @returns {{success: boolean[], failure: boolean[]}|null} Dots, or null when the system keeps no tally.
   */
  static #deathTally(tally) {
    const dots = (count) => [0, 1, 2].map((index) => index < count);
    return tally && { success: dots(tally.success), failure: dots(tally.failure) };
  }

  /**
   * How many observers a lone hider is unseen by.
   * @param {object[]} observers Observer lines.
   * @returns {string|null} Text.
   */
  static #unseenNote(observers) {
    if (!observers.length) return null;
    return _loc('ROLLCALL.Contest.UnseenBy', { n: observers.filter((observer) => !observer.spotted).length, total: observers.length });
  }

  /**
   * The applied outcome line.
   * @param {object} request The request flags, with the rows this viewer sees.
   * @param {boolean} isGM Whether the viewer is a GM.
   * @returns {{text: string, canUndo: boolean}|null} Outcome line.
   */
  static #outcome(request, isGM) {
    if (!request.outcome?.applied) return null;
    const targets = Requests.outcomeTargets(request);
    if (!targets.length) return null;
    const name = targets.map(({ tokenId }) => RequestCard.#rowName(tokenId, request.rows[tokenId])).join(', ');
    const key = request.outcome.remove ? 'ROLLCALL.Contest.Outcome.Removed' : 'ROLLCALL.Contest.Outcome.Applied';
    return { text: _loc(key, { status: statusName(request.outcome.status), name }), canUndo: isGM };
  }

  /**
   * The name this user sees for a row's token, following Privacy.
   * @param {string} tokenId Token id.
   * @param {{actorUuid: string, sceneId: string}} row The row.
   * @returns {string} Name.
   */
  static #rowName(tokenId, row) {
    const token = rowToken(tokenId, row);
    return RequestCard.#mask(tokenId, row) ?? token?.combatant?.name ?? token?.name ?? (fromUuidSync(row.actorUuid) ?? RequestCard.#baseActor(row))?.name ?? '';
  }

  /**
   * The world actor of a row whose unlinked token was deleted. Owners only.
   * @param {{actorUuid: string}} row The row.
   * @returns {Actor|null} The actor.
   */
  static #baseActor(row) {
    const actor = game.actors.get(foundry.utils.parseUuid(row.actorUuid).id);
    return actor?.isOwner ? actor : null;
  }

  /**
   * The masked name this user sees for a row's token.
   * @param {string} tokenId Token id.
   * @param {{actorUuid: string, sceneId: string, mask: (string|null|undefined)}} row The row.
   * @returns {string|null} Masked name, or null when the real one shows.
   */
  static #mask(tokenId, row) {
    const token = rowToken(tokenId, row);
    if (token?.combatant) return canSee(game.user, token.combatant, 'name') ? null : maskedLabel(token.combatant);
    if (game.user.isGM || !token) return Requests.keptMask(row);
    const twin = game.combats.contents
      .flatMap((combat) => combat.combatants.contents)
      .find((combatant) => combatant.sceneId === row.sceneId && !canSee(game.user, combatant, 'name') && realNames(combatant).includes(token.name));
    return Requests.keptMask(row) ?? (twin ? maskedLabel(twin, { numbered: false }) : null);
  }

  /**
   * Progress bar widths and count text.
   * @param {object[]} rows Stored rows.
   * @param {boolean} marked Whether pass and fail show.
   * @returns {{passWidth: number, failWidth: number, marked: boolean, text: string}} Progress.
   */
  static #progress(rows, marked) {
    const rolled = rows.filter((row) => row.total != null);
    const passed = rolled.filter((row) => row.passed).length;
    const failed = rolled.filter((row) => row.passed === false).length;
    const waiting = rows.length - rolled.length;
    const parts = marked
      ? [passed && _loc('ROLLCALL.Request.Count.Passed', { n: passed }), failed && _loc('ROLLCALL.Request.Count.Failed', { n: failed })]
      : [rolled.length && _loc('ROLLCALL.Request.Count.Rolled', { n: rolled.length })];
    if (waiting) parts.push(_loc('ROLLCALL.Request.Count.Waiting', { n: waiting }));
    const width = (count) => (rows.length ? Math.round((count / rows.length) * 100) : 0);
    return { passWidth: width(marked ? passed : rolled.length), failWidth: marked ? width(failed) : 0, marked, text: parts.filter(Boolean).join(', ') };
  }

  /**
   * Successes or failures a row counts toward a majority group check.
   * @param {object} row Stored row.
   * @returns {{text: string, css: string}} Tally.
   */
  static #tally(row) {
    return { text: (row.passed ? '✓' : '✕').repeat(RequestCard.#weight(row)), css: row.passed ? 'is-pass' : 'is-fail' };
  }

  /**
   * How many successes or failures a row counts for in a majority check.
   * @param {object} row Stored row.
   * @returns {number} One or two.
   */
  static #weight(row) {
    if (row.degree != null) return [0, 3].includes(row.degree) ? 2 : 1;
    return row.natural === (row.passed ? 'high' : 'low') ? 2 : 1;
  }

  /**
   * Group check result once every row has rolled. The average itself only shows to viewers who read every total.
   * @param {object} request The request flags, with the rows this viewer sees.
   * @returns {{passed: boolean, label: string, detail: string|null}|null} Banner.
   */
  static #banner(request) {
    const rows = Object.values(request.rows);
    let passed;
    let detail;
    if (request.group === 'average') {
      const average = Math.floor(rows.reduce((sum, row) => sum + row.total, 0) / rows.length);
      passed = average >= request.dc;
      detail = RequestCard.#readsAll(request) ? _loc('ROLLCALL.Request.Group.AverageValue', { n: average }) : null;
    } else if (request.group === 'majority') {
      let successes = 0;
      let failures = 0;
      for (const row of rows) {
        if (row.passed) successes += RequestCard.#weight(row);
        else failures += RequestCard.#weight(row);
      }
      passed = successes * 2 >= successes + failures;
      detail = _loc('ROLLCALL.Request.Group.Tally', { successes, failures });
    } else return null;
    return { passed, label: passed ? 'ROLLCALL.Request.Group.Passes' : 'ROLLCALL.Request.Group.Fails', detail };
  }

  /**
   * Nudge the players who still owe a roll.
   * @param {ChatMessage} message The card.
   * @param {string} tokenId Row key.
   */
  static #nudge(message, tokenId) {
    const request = Requests.data(message);
    const row = request.rows[tokenId];
    const actor = fromUuidSync(row.actorUuid);
    const type = (row.type ? [row.type] : (row.choices ?? request.types)).map((id) => Requests.typeLabel(id)).join(' / ');
    if (actor) nudgeRoll(actor, type);
  }

  /**
   * Apply save damage: full to failed rows, half to passed rows.
   * @param {ChatMessage} message The card.
   * @param {HTMLElement} card The card element.
   */
  static async #applyDamage(message, card) {
    const amount = Number(card.querySelector('[name="damage"]')?.value);
    if (!(amount > 0)) return;
    const request = Requests.data(message);
    const rolls = RequestCard.#damageRolls(request, amount);
    const before = {};
    const posted = [];
    const source = request.origin?.item ? fromUuidSync(request.origin.item, { strict: false }) : null;
    const item = source?.actor ? source : null;
    const hook = Hooks.on('createChatMessage', (created) => created.isAuthor && posted.push(created.id));
    for (const [tokenId, row] of Object.entries(request.rows)) {
      const actor = rowActor(tokenId, row);
      if (!actor || row.passed == null) continue;
      before[tokenId] = getAdapter().healthValues(actor);
      await getAdapter().applySaveDamage(actor, rowToken(tokenId, row) ?? null, amount, row, rolls, item);
    }
    Hooks.off('createChatMessage', hook);
    await message.update({
      [requestPath('damage')]: amount,
      [requestPath('applied')]: before,
      [requestPath('appliedMessages')]: posted
    });
  }

  /**
   * The damage rolls behind the card's damage box, when the box still holds their total.
   * @param {object} request The request flags.
   * @param {number} amount Damage in the box.
   * @returns {object[]|null} Roll data, or null when the GM typed another amount.
   */
  static #damageRolls(request, amount) {
    const rolls = request.damageRolls ?? RequestCard.#savedDamage(request)?.rolls.map((roll) => roll.toJSON());
    if (!rolls?.length) return null;
    return rolls.reduce((sum, data) => sum + data.total, 0) === amount ? rolls : null;
  }

  /**
   * Undo the damage applied to every row.
   * @param {ChatMessage} message The card.
   */
  static async #undoDamage(message) {
    const request = Requests.data(message);
    for (const [tokenId, values] of Object.entries(request.applied ?? {})) {
      const actor = rowActor(tokenId, request.rows[tokenId]);
      if (actor && values) await getAdapter().restoreHealth(actor, values);
    }
    await ChatMessage.deleteDocuments((request.appliedMessages ?? []).filter((id) => game.messages.has(id)));
    await message.update({ [requestPath('applied')]: _del, [requestPath('appliedMessages')]: _del });
  }

  /**
   * Each observer's passive score against a Stealth total, with names as Privacy shows them.
   * @param {object} request The request flags.
   * @param {number} total The Stealth total.
   * @param {boolean} isGM Whether the viewer is a GM.
   * @returns {{name: string, passive: number|null, label: string, spotted: boolean}[]} Observer lines.
   */
  static #observers(request, total, isGM) {
    const { cardLabel, tieHides } = getAdapter().stealthRequest();
    return request.observers
      .filter((observer) => isGM || !rowToken(observer.tokenId, observer)?.hidden)
      .map((observer) => ({
        name: RequestCard.#rowName(observer.tokenId, observer),
        passive: isGM ? observer.passive : null,
        label: cardLabel,
        spotted: tieHides ? observer.passive > total : observer.passive >= total
      }));
  }

  /**
   * Dispatch a card button.
   * @param {PointerEvent} event The click.
   * @param {ChatMessage} message The card.
   */
  static #onClick(event, message) {
    const mark = event.target.closest('.rc-request-mark.is-toggle');
    if (mark) {
      event.stopImmediatePropagation();
      Requests.cycleMark(message, RequestCard.#rowIds(mark));
      return;
    }
    const button = event.target.closest('[data-rc-action]');
    if (!button) return;
    event.preventDefault();
    const tokenId = button.closest('[data-token-id]')?.dataset.tokenId;
    const keyed = getAdapter().provides.advantage && (event.shiftKey || event.ctrlKey || event.metaKey);
    const actions = {
      roll: () => RequestCard.#rollFrom(message, button, keyed ? { advantage: event.shiftKey, disadvantage: !event.shiftKey, fastForward: true } : { event }),
      rollAll: () => Requests.rollAll(message, false),
      rollNpcs: () => Requests.rollAll(message, true),
      pickMode: () => RequestCard.#setPickMode(button.dataset.mode),
      pickPassed: () => Requests.pickByOutcome(message, RequestCard.#pickMode, true),
      pickFailed: () => Requests.pickByOutcome(message, RequestCard.#pickMode, false),
      pickCritFailed: () => Requests.pickByOutcome(message, RequestCard.#pickMode, false, 0),
      rule: () => Requests.rule(message, tokenId),
      nudge: () => RequestCard.#nudge(message, tokenId),
      applyDamage: () => RequestCard.#applyDamage(message, event.currentTarget),
      undoDamage: () => RequestCard.#undoDamage(message),
      cancelGrab: () => Requests.grab(message, RequestCard.#rowIds(button)),
      undoOutcome: () => Requests.applyOutcome(message, true)
    };
    actions[button.dataset.rcAction]?.();
  }
}
