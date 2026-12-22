import { MODULE } from '../constants.mjs';
import { randomEntry } from './effects.mjs';

/** @type {Promise} Settles when the last queued announcement is removed. */
let queue = Promise.resolve();

/** @type {Promise} Settles when nothing full-screen covers the announcements. */
let curtain = Promise.resolve();

/** @type {{overlay: HTMLElement, stale: Function}|null} Persistent overlay set aside while a passing one shows. */
let parked = null;

/**
 * Keep announcements back while something covers the whole screen.
 * @returns {Function} Lets them through.
 */
export function holdAnnouncements() {
  const { promise, resolve } = Promise.withResolvers();
  curtain = promise;
  return resolve;
}

/**
 * Show a turn banner and/or edge glow over the play surface.
 * @param {object} options Announcement options.
 * @param {string} options.variant `turn`, `ondeck`, `nudge`, `massive`, `pick`, `intro`, `boss` or `gag`.
 * @param {string} options.title Banner title.
 * @param {string} [options.name] Name on the dealt card.
 * @param {string} [options.mask] Name on the back of an introduction's card, under its dark art.
 * @param {string[]} [options.chips] Small labels under the card's name.
 * @param {string} [options.img] Card art, or the on-deck notice's portrait.
 * @param {string} [options.icon] Font Awesome icon shown on the card when there is no art.
 * @param {string} [options.tag] Highlighted label under the card's name.
 * @param {Function} [options.onShow] Called with the overlay when it appears.
 * @param {boolean} [options.banner] Show the dealt card.
 * @param {boolean} [options.glow] Show the edge glow.
 * @param {boolean} [options.wait] Queue behind the announcements showing or waiting instead of replacing them.
 * @param {object[]} [options.rows] Combatants to pick from, as cards.
 * @param {Object<string, Function>} [options.actions] Click handlers by `data-action`.
 * @param {Function} [options.stale] Checked when the announcement is about to show; returning true skips it.
 * @param {boolean} [options.persist] Stay up after the entrance until clicked away or replaced.
 * @returns {Promise<void>} Resolves when the overlay is removed.
 */
export function announce({ variant, title, name, mask, chips, img, icon, tag, banner = true, glow = true, wait = false, rows, actions = {}, stale, persist = false, onShow }) {
  if (!banner && !glow) return Promise.resolve();
  const show = () => showOverlay({ variant, title, name, mask, chips: chips?.filter(Boolean), img, icon, tag, banner, glow, rows }, { actions, persist, stale, onShow });
  queue = wait ? queue.then(show, show) : show();
  return queue;
}

/**
 * Wait for the announcements showing or queued now to finish.
 * @returns {Promise<void>} Settles when the last one is removed.
 */
export function announced() {
  return queue.catch(() => {});
}

/**
 * Render an announcement overlay in place of any showing now.
 * @param {object} context Template context.
 * @param {object} options Options.
 * @param {Object<string, Function>} options.actions Click handlers by `data-action`.
 * @param {boolean} options.persist Wait for removal instead of the exit animation.
 * @param {Function} [options.stale] Returning true skips the overlay.
 * @param {Function} [options.onShow] Called with the overlay when it appears.
 * @returns {Promise<void>} Resolves when the overlay is removed.
 */
async function showOverlay(context, { actions, persist, stale, onShow }) {
  const html = await foundry.applications.handlebars.renderTemplate(MODULE.TEMPLATES.ANNOUNCE, context);
  await curtain;
  if (stale?.()) return;
  const overlay = foundry.utils.parseHTML(html);
  const showing = document.querySelector('.rc-announce');
  if (persist || showing?.stale) parked?.remove();
  if (showing?.stale && !persist) {
    parked = showing;
    showing.replaceWith();
  } else {
    showing?.remove();
    if (persist) parked = null;
  }
  document.body.append(overlay);
  onShow?.(overlay);
  overlay.querySelector('.rc-deal, .rc-fall-text, .rc-gag-name')?.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    const action = actions[target?.dataset.action];
    if (action) action(target);
    else overlay.remove();
  });
  if (persist) {
    overlay.stale = stale ?? (() => false);
    const remove = overlay.remove.bind(overlay);
    return new Promise((resolve) => {
      overlay.remove = () => resolve(remove());
    });
  }
  await Promise.allSettled(overlay.getAnimations({ subtree: true }).map((animation) => animation.finished));
  overlay.remove();
  if (!parked || document.querySelector('.rc-announce')) return;
  const prompt = parked;
  parked = null;
  if (prompt.stale()) prompt.remove();
  else document.body.append(prompt);
}

/**
 * Play one of the GM's sounds on this device, picked at random when its path holds a wildcard.
 * @param {string} key Sound setting key.
 */
export function playSound(key) {
  const files = game.settings.get(MODULE.ID, MODULE.SETTINGS.SOUND_FILES)[key];
  if (files?.length) game.audio.play(randomEntry(files), { context: game.audio.interface });
}
