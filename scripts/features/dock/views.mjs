import { MODULE } from '../../constants.mjs';

/** @type {object} Blade view: slanted cards, active combatant first. */
export const bladeView = {
  templates: { strip: MODULE.TEMPLATES.DOCK.BLADE.STRIP, card: MODULE.TEMPLATES.DOCK.BLADE.CARD },
  className: 'rc-view-blade',
  order: 'activeFirst'
};

/** @type {object} Codex view: arched cards in fixed turn order, the active card rising in place. */
export const codexView = {
  templates: { strip: MODULE.TEMPLATES.DOCK.CODEX.STRIP, card: MODULE.TEMPLATES.DOCK.CODEX.CARD },
  className: 'rc-view-codex',
  order: 'fixed'
};
