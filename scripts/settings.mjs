import { adapterFor } from './adapters/registry.mjs';
import { MODULE } from './constants.mjs';
import { trackedAwards } from './features/recap/stats.mjs';
import { RollCallSettings } from './features/settings/settings-panel.mjs';
import { defaultSideName } from './utils/sides.mjs';

const { ArrayField, BooleanField, ColorField, FilePathField, NumberField, ObjectField, SchemaField, SetField, StringField } = foundry.data.fields;

const K = MODULE.SETTINGS;

/** @type {object} Options of a setting that needs a reload. */
const RELOAD = { requiresReload: true };

/** @type {object} Options of a setting per device, listed in core's settings window too. */
const CLIENT = { scope: 'client', config: true };

/** @type {object} Options of a setting per user, listed in core's settings window too. */
const USER = { scope: 'user', config: true };

/** @type {object} Options of a setting per device, listed only in Roll Call's panel. */
const CLIENT_PANEL = { scope: 'client' };

/** @type {Object<string, object>} Options of values Roll Call keeps for itself, by scope. */
const STORED = { world: { stored: true }, client: { stored: true, scope: 'client' }, user: { stored: true, scope: 'user' } };

/**
 * Lang key prefix of a setting.
 * @param {string} key Setting key.
 * @returns {string} Prefix its name, hint and choices sit under.
 */
function labelOf(key) {
  return `ROLLCALL.Settings.${key[0].toUpperCase()}${key.slice(1)}`;
}

/**
 * On or off field.
 * @param {boolean} [initial] Default.
 * @returns {BooleanField} Field.
 */
function toggle(initial = false) {
  return new BooleanField({ initial });
}

/**
 * Field with one of a fixed set of values.
 * @param {string} initial Default.
 * @param {Object<string, string>|Function} choices Label keys by value.
 * @returns {StringField} Field.
 */
function select(initial, choices) {
  return new StringField({ initial, required: true, blank: false, choices });
}

/**
 * Field with any of a fixed set of values.
 * @param {string[]} initial Defaults.
 * @param {Object<string, string>} choices Label keys by value.
 * @returns {SetField} Field.
 */
function several(initial, choices) {
  return new SetField(new StringField({ choices }), { initial });
}

/**
 * Label keys for a setting's values, under its `Choices`.
 * @param {string} key Setting key.
 * @param {string[]} ids Values.
 * @returns {Object<string, string>} Label keys by value.
 */
function choicesOf(key, ids) {
  return Object.fromEntries(ids.map((id) => [id, `${labelOf(key)}.Choices.${id}`]));
}

/**
 * Sound file field, taking wildcards.
 * @returns {FilePathField} Field.
 */
function sound() {
  return new FilePathField({ categories: ['AUDIO'], wildcard: true, nullable: true, initial: null });
}

/**
 * Number field with a slider.
 * @param {number} initial Default.
 * @param {number} min Lowest value.
 * @param {number} max Highest value.
 * @param {number} step Step.
 * @param {object} [options] More field options.
 * @returns {NumberField} Field.
 */
function range(initial, min, max, step, options = {}) {
  return new NumberField({ initial, min, max, step, ...options });
}

/**
 * Never, hover or always field.
 * @param {string} initial Default mode.
 * @param {string} [label] Label key, for one element of a larger setting.
 * @returns {StringField} Mode field.
 */
function displayMode(initial, label) {
  return new StringField({ label, initial, required: true, blank: false, choices: { never: 'ROLLCALL.Dock.Mode.Never', hover: 'ROLLCALL.Dock.Mode.Hover', always: 'ATLAS.Common.Always' } });
}

/**
 * What players see of combatants they don't own with one token disposition.
 * @param {string} label Disposition label key.
 * @param {{name: boolean, health: string, initiative: boolean, effects: boolean}} initial Defaults.
 * @returns {SchemaField} Rule field.
 */
function privacyRuleField(label, initial) {
  return new SchemaField(
    {
      name: new BooleanField({ label: 'ATLAS.Common.Name', initial: initial.name }),
      health: new StringField({
        label: 'ROLLCALL.Dock.Element.Health',
        initial: initial.health,
        required: true,
        blank: false,
        choices: { exact: 'ROLLCALL.Privacy.Health.Exact', estimate: 'ROLLCALL.Privacy.Health.Estimate', hidden: 'ATLAS.Common.Hidden' }
      }),
      initiative: new BooleanField({ label: 'ROLLCALL.Dock.Element.Initiative', initial: initial.initiative }),
      effects: new BooleanField({ label: 'ROLLCALL.Dock.Element.Effects', initial: initial.effects })
    },
    { label }
  );
}

/** @type {Object<string, string>} Blood colours by creature type id, for dnd5e, pf2e and sf2e. */
const TYPE_BLOOD = {
  aberration: '#6b34b0',
  animal: '#8f4a2b',
  astral: '#8fb4ff',
  beast: '#b8431c',
  celestial: '#e8c03c',
  construct: '#4a525a',
  dragon: '#f0650f',
  dream: '#c9a0e8',
  elemental: '#2b8fd6',
  ethereal: '#7fd6d0',
  fey: '#d4449b',
  fiend: '#3a0d14',
  fungus: '#b08d57',
  giant: '#6b1233',
  humanoid: '#9b0a0a',
  monitor: '#b9bec7',
  monstrosity: '#157a6b',
  ooze: '#9ccc2b',
  petitioner: '#d98a8a',
  plant: '#33702f',
  shade: '#23283a',
  shadow: '#4a4266',
  spirit: '#a9e5c4',
  time: '#d6a52b',
  undead: '#5a4632',
  vitality: '#ffe9a8',
  void: '#1c1026'
};

/** @type {Object<string, {label: string, art: string}>} Whose turn markers have their own look, with the art each starts with. */
const MARKER_KINDS = {
  player: { label: 'ROLLCALL.Markers.Players', art: 'orbit' },
  friendly: { label: 'TOKEN.DISPOSITION.FRIENDLY', art: 'runes' },
  neutral: { label: 'TOKEN.DISPOSITION.NEUTRAL', art: 'brackets' },
  hostile: { label: 'TOKEN.DISPOSITION.HOSTILE', art: 'thorns' },
  boss: { label: 'ROLLCALL.Markers.Boss', art: 'sunburst' }
};

/**
 * The look of one kind of combatant's turn marker.
 * @param {string} id Kind.
 * @param {{label: string, art: string}} kind Its label and starting art.
 * @returns {SchemaField} Marker field.
 */
function markerField(id, { label, art }) {
  const fields = {
    src: new FilePathField({ label: 'ROLLCALL.Markers.Image', categories: ['IMAGE', 'VIDEO'], nullable: true, initial: `${MODULE.ASSETS}/markers/${art}.svg` }),
    animation: new StringField({
      label: 'ROLLCALL.Markers.Animation',
      blank: true,
      initial: '',
      choices: () => ({ '': 'ATLAS.Common.Default', ...Object.fromEntries((CONFIG.Combat.settings?.turnMarkerAnimations ?? []).map(({ value, label: name }) => [value, name])) })
    }),
    tint: new BooleanField({ label: 'ROLLCALL.Markers.Tint', hint: id === 'player' ? 'ROLLCALL.Markers.TintPlayerHint' : 'ROLLCALL.Markers.TintHint', initial: true })
  };
  if (id !== 'player') fields.color = new ColorField({ label: 'ATLAS.Common.Color', nullable: true, initial: null });
  if (id === 'boss') {
    const choices = Object.fromEntries(['none', ...MODULE.BOSS_RINGS].map((ring) => [ring, `ROLLCALL.Markers.Ring.${ring}`]));
    fields.ring = new StringField({ label: 'ROLLCALL.Markers.Ring.Label', required: true, blank: false, initial: 'crown', choices });
  }
  return new SchemaField(fields, { label });
}

/**
 * The look of the marker and badge on the next combatant.
 * @returns {SchemaField} Up Next field.
 */
function upNextField() {
  return new SchemaField(
    {
      enabled: new BooleanField({ label: 'ATLAS.Common.Enabled', hint: 'ROLLCALL.Markers.NextHint' }),
      src: new FilePathField({ label: 'ROLLCALL.Markers.Image', hint: 'ROLLCALL.Markers.NextImageHint', categories: ['IMAGE', 'VIDEO'], nullable: true, initial: null }),
      tint: new BooleanField({ label: 'ROLLCALL.Markers.Tint', hint: 'ROLLCALL.Markers.TintHint', initial: true }),
      color: new ColorField({ label: 'ATLAS.Common.Color', nullable: true, initial: null }),
      scale: new NumberField({ label: 'ROLLCALL.Settings.MarkerScale.Name', initial: 1, min: 0.25, max: 3, step: 0.05, nullable: false }),
      badge: new BooleanField({ label: 'ROLLCALL.Markers.NextBadge', hint: 'ROLLCALL.Markers.NextBadgeHint', initial: true }),
      owners: new BooleanField({ label: 'ROLLCALL.Markers.NextOwners', hint: 'ROLLCALL.Markers.NextOwnersHint' })
    },
    { label: 'ROLLCALL.Dock.OnDeck' }
  );
}

/**
 * Every setting by feature, as `[key, field, options]`. World scope is the default; `stored` settings have no name.
 * Settings listed in core's settings window appear there in this order.
 * @param {object} adapter The world's system adapter.
 * @returns {Object<string, Array>} Settings by feature.
 */
function settingsTable(adapter) {
  const awardIds = trackedAwards(adapter.tracks);
  const awards = Object.fromEntries(awardIds.map((id) => [id, `ROLLCALL.Recap.Award.${id}`]));
  return {
    dock: [
      [K.DOCK_ENABLED, toggle(true), RELOAD],
      [
        K.CARD_ELEMENTS,
        new SchemaField({
          name: displayMode('always', 'ATLAS.Common.Name'),
          health: displayMode('always', 'ROLLCALL.Dock.Element.Health'),
          initiative: displayMode('never', 'ROLLCALL.Dock.Element.Initiative'),
          effects: displayMode('never', 'ROLLCALL.Dock.Element.Effects')
        })
      ],
      [K.DOCK_HIDDEN, toggle(), CLIENT],
      [K.DOCK_VIEW, select('blade', { blade: 'ROLLCALL.View.Blade', codex: 'ROLLCALL.View.Codex' }), CLIENT],
      [K.DOCK_ORDER, select('view', { view: 'ROLLCALL.Settings.DockOrder.View', activeFirst: 'ROLLCALL.Settings.DockOrder.ActiveFirst', fixed: 'ROLLCALL.Settings.DockOrder.Fixed' })],
      [K.DOCK_TOKEN_ART, toggle(), CLIENT],
      [K.DOCK_LOCKED, toggle(), { onChange: (locked) => locked && unhideDock() }],
      [K.DOCK_PLAYER_VISIBILITY, select('showCombat', { showCombat: 'ROLLCALL.Settings.DockPlayerVisibility.Combat', showEncounter: 'ROLLCALL.Settings.DockPlayerVisibility.Encounter' })],
      [
        K.DOCK_PLACEMENT,
        new SchemaField({
          edge: new StringField({ initial: 'top', choices: ['top', 'bottom', 'left', 'right', 'float'] }),
          offset: new NumberField({ initial: 0.5, min: 0, max: 1 }),
          x: new NumberField({ initial: 0.5, min: 0, max: 1 }),
          y: new NumberField({ initial: 0.5, min: 0, max: 1 }),
          vertical: toggle()
        }),
        STORED.user
      ],
      [K.DOCK_SCALE, range(1, 0.5, 1.5, 0.05), USER],
      [K.DOCK_TEXT_SCALE, range(1, 0.25, 4, 0.05), USER],
      [K.DOCK_MAX_LENGTH, range(100, 10, 100, 5, { integer: true }), USER],
      [K.DOCK_CENTERED, toggle(true), USER],
      [K.DOCK_TUCK, select('crowded', { off: 'ROLLCALL.Settings.DockTuck.Off', crowded: 'ROLLCALL.Settings.DockTuck.Crowded', always: 'ROLLCALL.Settings.DockTuck.Always' }), CLIENT],
      [K.DOCK_STACKS, toggle(true)],
      [
        K.DOCK_FORCED_EDGE,
        new StringField({
          initial: '',
          blank: true,
          choices: { '': 'ATLAS.Common.None', top: 'ROLLCALL.Dock.Edge.Top', bottom: 'ROLLCALL.Dock.Edge.Bottom', left: 'ROLLCALL.Dock.Edge.Left', right: 'ROLLCALL.Dock.Edge.Right' }
        })
      ],
      [K.MOVEMENT_USED, toggle()],
      [K.TARGET_ICONS, toggle()]
    ],
    combatTab: [
      [K.COMBAT_TAB, toggle(), RELOAD],
      [
        K.COMBAT_TAB_DETAIL,
        new SchemaField(
          Object.fromEntries(
            ['defence', 'saves', 'traits', 'legendary', 'magic']
              .filter((line) => line !== 'legendary' || adapter.provides.legendaryActions)
              .map((line) => [line, new BooleanField({ label: `ROLLCALL.Settings.CombatTabDetail.${adapter.detailLabels ?? 'dnd5e'}.${line}`, initial: true })])
          )
        )
      ],
      [K.DAMAGE_LOG, toggle(), RELOAD]
    ],
    privacy: [
      [K.PRIVACY_ENABLED, toggle(true), RELOAD],
      [
        K.PRIVACY_RULES,
        new SchemaField(
          {
            friendly: privacyRuleField('TOKEN.DISPOSITION.FRIENDLY', { name: true, health: 'exact', initiative: true, effects: false }),
            neutral: privacyRuleField('TOKEN.DISPOSITION.NEUTRAL', { name: true, health: 'estimate', initiative: true, effects: false }),
            hostile: privacyRuleField('TOKEN.DISPOSITION.HOSTILE', { name: false, health: 'estimate', initiative: false, effects: false }),
            secret: privacyRuleField('TOKEN.DISPOSITION.SECRET', { name: false, health: 'hidden', initiative: false, effects: false })
          },
          { label: 'ROLLCALL.Settings.PrivacyRules.Disposition' }
        ),
        { hint: undefined }
      ],
      [K.NAME_MASK, new StringField({ initial: '' }), { placeholder: 'ROLLCALL.Privacy.Unknown' }],
      [K.HIDE_UNTIL_SEEN, toggle()],
      [K.INTRODUCTIONS, toggle(), RELOAD],
      [K.INTRODUCE_WHO, select('hidden', choicesOf(K.INTRODUCE_WHO, ['none', 'bosses', 'hidden', 'unknown']))],
      [K.SOUND_INTRODUCTION, sound()],
      [K.DEATH_SAVE_MODE, select('public', () => Object.fromEntries(['public', 'gm', 'blind', 'self'].map((mode) => [mode, CONFIG.ChatMessage.modes[mode].label])))],
      [
        K.HEALTH_BUCKETS,
        new SchemaField({
          buckets: new ArrayField(
            new SchemaField({
              label: new StringField({ label: 'ATLAS.Common.Label', required: true, blank: true, initial: '' }),
              threshold: new NumberField({ label: 'ROLLCALL.Health.Threshold', required: true, nullable: false, integer: true, min: 0, max: 100, initial: 100 }),
              color: new ColorField({ label: 'ATLAS.Common.Color', nullable: true, initial: null })
            }),
            {
              initial: [
                { label: 'ROLLCALL.Health.Bucket.Down', threshold: 0, color: '#6e0d0d' },
                { label: 'ROLLCALL.Health.Bucket.NearDeath', threshold: 10, color: '#a3201c' },
                { label: 'ROLLCALL.Health.Bucket.Critical', threshold: 25, color: '#cc4425' },
                { label: 'ROLLCALL.Health.Bucket.Battered', threshold: 40, color: '#dd7429' },
                { label: 'ROLLCALL.Health.Bucket.Bloodied', threshold: 50, color: '#e0a02e' },
                { label: 'ROLLCALL.Health.Bucket.Wounded', threshold: 65, color: '#d4c234' },
                { label: 'ROLLCALL.Health.Bucket.Bruised', threshold: 80, color: '#a9c23a' },
                { label: 'ROLLCALL.Health.Bucket.Scratched', threshold: 99, color: '#79b83f' },
                { label: 'ROLLCALL.Health.Bucket.Unharmed', threshold: 100, color: '#3fa34d' }
              ]
            }
          )
        })
      ],
      [K.HEALTH_CANVAS, displayMode('hover')],
      [K.HEALTH_TARGETS, several(['friendly', 'neutral', 'hostile'], choicesOf(K.HEALTH_TARGETS, ['players', 'friendly', 'neutral', 'hostile']))],
      [K.HEALTH_SCALE, range(1, 0.5, 3, 0.05), USER]
    ],
    reminders: [
      [K.REMINDERS_ENABLED, toggle(true), RELOAD],
      [K.REMINDER_BANNER, toggle(true)],
      [K.REMINDER_ON_DECK, toggle(true)],
      [K.REMINDER_PAN, toggle(), CLIENT],
      [K.SELECT_ACTIVE_TOKEN, toggle(true), CLIENT],
      [K.LEGENDARY_PROMPT, toggle()],
      [K.SOUND_YOUR_TURN, sound()],
      [K.SOUND_NEXT_UP, sound()],
      [K.SOUND_START_ENCOUNTER, sound()],
      [K.SOUND_FILES, new ObjectField({ initial: {} }), STORED.world],
      [K.SOUND_ROUND, sound()],
      [K.OPEN_NPC_SHEET, toggle()],
      [K.NPC_SHEET_POSITION, new SchemaField(Object.fromEntries(['left', 'top', 'width', 'height'].map((side) => [side, new NumberField({ nullable: true, initial: null })]))), STORED.client],
      [K.CLEAR_TARGETS, toggle()],
      [K.TURN_CHAT, toggle()],
      [K.TURN_DURATION, new NumberField({ initial: 60, min: 0, integer: true })],
      [K.TURN_EXPIRY, select('nothing', { nothing: 'ATLAS.Common.None', nudge: 'ROLLCALL.Nudge.Action', endTurn: 'COMBAT.TurnEnd' }), RELOAD]
    ],
    initiative: [
      [K.INITIATIVE_ENABLED, toggle(true), RELOAD],
      [
        K.INITIATIVE_MODE,
        new StringField({
          initial: 'standard',
          choices: {
            standard: 'ROLLCALL.Initiative.Mode.Standard',
            side: 'ROLLCALL.Initiative.Mode.Side',
            zipper: 'ROLLCALL.Initiative.Mode.Zipper',
            popcorn: 'ROLLCALL.Initiative.Mode.Popcorn'
          }
        }),
        RELOAD
      ],
      [K.INITIATIVE_REVERSE, toggle()],
      [K.FACE_OFF_ROLL, new StringField({ initial: '1d20' })],
      [K.FACE_OFF_ROLLER, new StringField({ initial: 'random', choices: { random: 'ROLLCALL.Initiative.FaceOff.Roller.Random', gm: 'ROLLCALL.Initiative.FaceOff.Roller.GM' } })],
      [K.HIDDEN_PICK_CHANCE, range(0, 0, 100, 5, { integer: true, nullable: false })],
      [K.SIDE_NAME_ALLIES, new StringField({ initial: '' }), { placeholder: () => defaultSideName('allies') }],
      [K.SIDE_NAME_ENEMIES, new StringField({ initial: '' }), { placeholder: () => defaultSideName('enemies') }],
      [K.INITIATIVE_AUTO_ROLL, toggle()],
      [K.INITIATIVE_GROUP, toggle()],
      [K.INITIATIVE_REROLL, toggle()],
      [K.INITIATIVE_CONFIRM, toggle(true)],
      [
        K.INITIATIVE_SETUP_ORDER,
        select('unrolled', {
          unrolled: 'ROLLCALL.Settings.InitiativeSetupOrder.Unrolled',
          joined: 'ROLLCALL.Settings.InitiativeSetupOrder.Joined',
          initiative: 'ROLLCALL.Settings.InitiativeSetupOrder.Initiative'
        })
      ]
    ],
    encounter: [
      [K.ENCOUNTER_ENABLED, toggle(true), RELOAD],
      [K.VS_SCREEN, toggle(true), RELOAD],
      [K.BOSS_PICKER, toggle()],
      [K.LINK_SCENE, toggle(true), RELOAD],
      [K.BULK_ADD_ENABLED, toggle(), RELOAD],
      [K.MOVE_LOCK, toggle()],
      [K.LOCK_HUD_REMOVAL, toggle()],
      [
        K.DEFEATED_NPCS,
        select('keep', { keep: 'ROLLCALL.Settings.DefeatedNpcs.Keep', dock: 'ROLLCALL.Settings.DefeatedNpcs.Dock', everywhere: 'ROLLCALL.Settings.DefeatedNpcs.Everywhere' }),
        adapter.defeatedHint ? { hint: adapter.defeatedHint } : {}
      ],
      [K.AUTO_DEFEAT, toggle(), RELOAD],
      [K.AUTO_DEFEAT_THRESHOLD, new NumberField({ initial: 0, integer: true, nullable: false })],
      [K.AUTO_DEFEAT_NPC_ONLY, toggle()],
      [K.ROUND_EVENTS_ENABLED, toggle(), RELOAD],
      [K.LAIR_PROMPT, toggle()],
      [K.VICTORY_SCREEN, toggle(), RELOAD],
      [K.SOUND_VICTORY, sound()],
      [K.ENCOUNTER_STATS, toggle(), RELOAD],
      [K.RECAP_CHAT_AWARDS, several(awardIds.slice(0, 6), awards)],
      [K.RECAP_SPOTLIGHTS, several(awardIds.slice(0, 3), awards)],
      [K.AWARD_XP, toggle()],
      [K.DOWN_NOTICE, toggle()],
      [K.MASSIVE_DAMAGE_NOTICE, toggle()],
      [K.EXHAUSTION_ON_DROP, toggle(), RELOAD]
    ],
    rollBar: [
      [K.ROLL_BAR, toggle(), RELOAD],
      [K.ROLL_BAR_DISPOSITIONS, several([], Object.fromEntries(Object.entries(CONST.TOKEN_DISPOSITIONS).map(([key, value]) => [String(value), `TOKEN.DISPOSITION.${key}`])))],
      [K.ROLL_BAR_VERTICAL, toggle(), CLIENT_PANEL],
      [K.ROLL_BAR_POSITION, new ObjectField({ nullable: true, initial: null }), STORED.client],
      [K.ROLL_BAR_SCALE, range(1, 0.5, 2, 0.05), CLIENT_PANEL],
      [K.ROLL_BAR_MINIMIZE, select('always', { always: 'ATLAS.Common.Always', outOfCombat: 'ROLLCALL.Settings.RollBarMinimize.OutOfCombat', never: 'ROLLCALL.Dock.Mode.Never' }), CLIENT_PANEL],
      [K.ROLL_BAR_EXPAND_DELAY, range(1500, 0, 5000, 250), CLIENT_PANEL],
      [K.ROLL_BAR_SHOW_STATS, new StringField({ choices: { hover: 'ROLLCALL.Settings.RollBarShowStats.Hover', always: 'ROLLCALL.Settings.RollBarShowStats.Always' }, initial: 'hover' }), CLIENT_PANEL],
      [
        K.ROLL_BAR_STATS,
        new SchemaField({
          stats: new ArrayField(
            new SchemaField({
              label: new StringField({ label: 'ATLAS.Common.Label', required: true, blank: true, initial: '' }),
              icon: new StringField({ label: 'ROLLCALL.RollBar.StatIcon', required: true, blank: true, initial: 'fa-solid fa-circle' }),
              path: new StringField({ label: 'ROLLCALL.RollBar.StatPath', required: true, blank: true, initial: '' })
            }),
            { initial: adapter.barStats }
          )
        }),
        CLIENT_PANEL
      ],
      [K.REQUEST_DEFAULTS, new ObjectField({ initial: {} }), STORED.client],
      [K.INITIATIVE_REQUEST_AUTO, toggle()],
      [K.DEATH_SAVE_PROMPT, toggle()],
      [K.REQUEST_BYPASS_DIALOG, toggle()],
      [K.REQUEST_GROUP_ROLL_ONCE, toggle()],
      [K.SOUND_REQUEST, sound()],
      [K.REQUEST_DELETE_GRABBED, toggle()],
      [K.REQUEST_TAKE_OVER_ENRICHERS, toggle(), RELOAD]
    ],
    cover: [
      [K.COVER, toggle(), RELOAD],
      [K.COVER_COMBAT_ONLY, toggle()],
      [K.COVER_IGNORE_AREAS, select('none', choicesOf(K.COVER_IGNORE_AREAS, ['none', 'ranged', 'all']))],
      [K.COVER_WALL_TYPE, select('move', choicesOf(K.COVER_WALL_TYPE, ['move', 'sight']))],
      [K.COVER_FROM_CREATURES, select('1', adapter.coverLevels)],
      [K.COVER_IGNORE_FRIENDLY, toggle()],
      [K.COVER_DEAD_CREATURES, toggle()],
      [K.COVER_PRONE, select('full', choicesOf(K.COVER_PRONE, ['full', 'smaller', 'half', 'ignore']))],
      [K.COVER_ALGORITHM, select('corners', choicesOf(K.COVER_ALGORITHM, ['corners', 'center']))],
      [K.COVER_HALF_AT, range(5, 5, 95, 5)],
      [K.COVER_THREE_QUARTERS_AT, range(65, 5, 95, 5)],
      [K.COVER_HINTS, select('cover', choicesOf(K.COVER_HINTS, ['never', 'cover', 'always']))],
      [K.COVER_CHANGE_MARKER, toggle()],
      [K.COVER_DEBUG, toggle(), CLIENT_PANEL]
    ],
    focus: [
      [K.FOCUS_ENABLED, toggle(), RELOAD],
      [K.FOCUS_OPT_OUT, toggle(), CLIENT],
      [K.HIDE_COMBAT_TAB, toggle()],
      [K.FOCUS_AREAS, new ArrayField(new StringField({ blank: false }), { initial: [] })],
      [K.FOCUS_SELECTORS, new StringField({ initial: '', blank: true }), { elementType: 'textarea' }],
      [K.FOCUS_CHAT_TAB, toggle()],
      [K.FOCUS_CLOSE_SHEETS, toggle()]
    ],
    canvas: [
      [K.CANVAS_AIDS_ENABLED, toggle(true), RELOAD],
      [K.SUMMON_LINES, select('never', { never: 'ROLLCALL.Dock.Mode.Never', hover: 'ROLLCALL.Dock.Mode.Hover', always: 'ROLLCALL.Settings.SummonLines.Turn' }), RELOAD],
      [K.TARGET_LINES, displayMode('always'), RELOAD],
      [K.TARGET_LINES_GM, toggle(true)],
      [K.TURN_ORIGIN, displayMode('never'), RELOAD],
      [K.FOOTPRINTS, toggle()],
      [K.DAMAGE_NUMBERS, select('off', choicesOf(K.DAMAGE_NUMBERS, ['off', ...(adapter.provides.damageNumbers ? ['system'] : []), 'rollcall'])), RELOAD]
    ],
    blood: [
      [K.BLOOD_SPLATTER, toggle(), RELOAD],
      [K.BLOOD_ON_DEVICE, toggle(true), CLIENT],
      [K.BLOOD_COMBAT_ONLY, toggle(true)],
      [K.BLOOD_THRESHOLD, range(0, 0, 100, 5)],
      [K.BLOOD_SCALE, range(1.25, 0.25, 3, 0.05)],
      [K.BLOOD_COLOR, new ColorField({ nullable: false, initial: '#9b0a0a' })],
      [K.BLOOD_TRAILS, toggle()],
      [K.BLOOD_CLEANUP, select('permanent', choicesOf(K.BLOOD_CLEANUP, ['permanent', 'encounter', 'fade']))]
    ],
    markers: [
      [K.MARKERS_ENABLED, toggle(), RELOAD],
      [K.MARKER_FRAMES, new SchemaField({ ...Object.fromEntries(Object.entries(MARKER_KINDS).map(([id, kind]) => [id, markerField(id, kind)])), next: upNextField() })],
      [K.MARKER_PLAYERS, new ObjectField({ initial: {} }), STORED.world],
      [K.MARKER_SCALE, range(1, 0.25, 3, 0.05)],
      [K.MARKER_OPACITY, range(1, 0.1, 1, 0.05)],
      [K.MARKER_LAYER, select('under', choicesOf(K.MARKER_LAYER, ['under', 'over']))],
      [K.MARKER_OFFSET, new SchemaField({ x: range(0, -2, 2, 0.05, { label: 'ROLLCALL.Markers.OffsetX' }), y: range(0, -2, 2, 0.05, { label: 'ROLLCALL.Markers.OffsetY' }) })],
      [K.MARKER_SPEED, range(1, 0, 5, 0.1)],
      [K.MARKER_REVERSE, toggle()],
      [K.MARKER_HIDE_DEFEATED, toggle()],
      [K.MARKER_HIDE_MOVING, toggle()],
      [K.MARKER_HIDE_AFTER_MOVE, toggle()]
    ],
    bosses: [
      [K.BOSS_BAR, toggle(), RELOAD],
      [K.BOSS_BAR_ON_DEVICE, toggle(true), CLIENT],
      [K.BOSS_BAR_BLOOD, toggle()],
      [K.BOSS_BAR_POSITION, new ObjectField({ nullable: true, initial: null }), STORED.user],
      [K.SOUND_BOSS_DEFEATED, sound()]
    ],
    bigMoments: [
      [K.BIG_MOMENTS, toggle(), RELOAD],
      [K.BIG_MOMENTS_WHO, select('pcs', choicesOf(K.BIG_MOMENTS_WHO, ['none', 'pcs', 'allies', 'bosses', 'everyone']))],
      [K.BIG_MOMENTS_ROLLS, several(['attack', 'death'], { ...choicesOf(K.BIG_MOMENTS_ROLLS, ['attack', 'death', 'save', 'check']), death: adapter.deathSavesLabel })],
      [K.BIG_MOMENTS_ON_DEVICE, toggle(true), CLIENT],
      [K.SOUND_NAT20, sound()],
      [K.SOUND_NAT1, sound()]
    ]
  };
}

/**
 * Register one setting. Its name and hint keys follow from its key.
 * @param {string} key Setting key.
 * @param {foundry.data.fields.DataField} type Its field.
 * @param {object} [options] Registration options.
 * @param {boolean} [options.stored] Leave out the name and hint.
 */
function register(key, type, { stored, ...options } = {}) {
  const prefix = adapterFor(game.system.id).settingLabels[key] ?? labelOf(key);
  const label = stored ? {} : { name: `${prefix}.Name`, hint: `${prefix}.Hint` };
  game.settings.register(MODULE.ID, key, { ...label, scope: 'world', config: false, type, ...options });
}

/**
 * Leave settings that don't apply in this world out of the settings panel.
 * @param {object} adapter The active system adapter.
 */
function hideUnusable(adapter) {
  const { provides } = adapter;
  const hide = (...keys) => keys.forEach((key) => RollCallSettings.hidden.add(key));
  if (!provides.summons) hide(K.SUMMON_LINES);
  if (!provides.legendaryActions) hide(K.LEGENDARY_PROMPT, K.LAIR_PROMPT);
  if (!provides.massiveDamage) hide(K.MASSIVE_DAMAGE_NOTICE);
  if (!provides.exhaustion) hide(K.EXHAUSTION_ON_DROP);
  if (!provides.groupedTokens) hide(K.REQUEST_GROUP_ROLL_ONCE);
  if (!provides.requestLinks) hide(K.REQUEST_TAKE_OVER_ENRICHERS);
  if (!adapter.canAwardXP()) hide(K.AWARD_XP);
  if (provides.groupRoll) hide(K.INITIATIVE_GROUP);
  if (provides.autoDefeat) hide(K.AUTO_DEFEAT, K.AUTO_DEFEAT_THRESHOLD, K.AUTO_DEFEAT_NPC_ONLY);
  if (!provides.deathSaves) hide(K.DEATH_SAVE_MODE, K.DEATH_SAVE_PROMPT);
  if (!provides.cover) hide(K.COVER, ...MODULE.SUITES.COVER.keys);
  if (!provides.coverRolls) hide(K.COVER_IGNORE_AREAS, K.COVER_HINTS, K.COVER_CHANGE_MARKER);
  if (!provides.bigMoments) hide(K.BIG_MOMENTS, ...MODULE.SUITES.BIG_MOMENTS.keys);
  if (!adapter.detailLabels) hide(K.COMBAT_TAB_DETAIL);
}

/** Register all module settings and the settings panel. */
export function registerSettings() {
  const adapter = adapterFor(game.system.id);
  game.settings.registerMenu(MODULE.ID, K.SETTINGS_PANEL, {
    name: 'ROLLCALL.Settings.Panel.Name',
    hint: 'ROLLCALL.Settings.Panel.Hint',
    label: 'ROLLCALL.Settings.Panel.Label',
    icon: 'fa-solid fa-swords',
    type: RollCallSettings,
    restricted: false
  });
  for (const setting of Object.values(settingsTable(adapter)).flat()) register(...setting);
  migrateDockArt();
  Hooks.once('ready', onReady);
}

/**
 * Hide settings the system can't use, and register per-creature-type settings.
 * @param {object} adapter The active system adapter.
 */
export function registerTypeSettings(adapter) {
  hideUnusable(adapter);
  const types = Object.entries(adapter.creatureTypes());
  const fields = types.map(([id, label]) => [id, new SchemaField({ color: new ColorField({ label: 'ATLAS.Common.Color', nullable: true, initial: TYPE_BLOOD[id] ?? null }) }, { label })]);
  register(K.BLOOD_TYPE_COLORS, new SchemaField(Object.fromEntries(fields), { label: 'ROLLCALL.Settings.BloodTypeColors.Name' }));
  if (!types.length) RollCallSettings.hidden.add(K.BLOOD_TYPE_COLORS);
}

/** Turn a player's Hide Dock off, for when the GM locks the dock. */
function unhideDock() {
  if (!game.user.isGM && game.settings.get(MODULE.ID, K.DOCK_HIDDEN)) game.settings.set(MODULE.ID, K.DOCK_HIDDEN, false);
}

/** Carry over this device's old Token or Portrait card art choice, now a checkbox. */
function migrateDockArt() {
  const oldArt = localStorage.getItem(`${MODULE.ID}.dockArt`);
  if (!oldArt) return;
  localStorage.removeItem(`${MODULE.ID}.dockArt`);
  game.settings.set(MODULE.ID, K.DOCK_TOKEN_ART, JSON.parse(oldArt) === 'token');
}

/**
 * Apply the dock lock, then carry over old setting values.
 */
function onReady() {
  if (game.settings.get(MODULE.ID, K.DOCK_LOCKED)) unhideDock();
  const length = game.settings.storage.get('user').getSetting(`${MODULE.ID}.${K.DOCK_MAX_LENGTH}`, game.user.id);
  const oldLength = Number(length?._source.value ?? 100);
  if (oldLength < 10) game.settings.set(MODULE.ID, K.DOCK_MAX_LENGTH, oldLength ? 10 : 100);
  if (!game.user.isGM) return;
  const mask = { generic: '', token: '{token.name}', actor: '{actor.name}' }[game.settings.get(MODULE.ID, K.NAME_MASK)];
  const world = game.settings.storage.get('world');
  const upgrading = !world.getSetting(`${MODULE.ID}.${K.FOCUS_AREAS}`);
  if (upgrading && mask !== undefined) game.settings.set(MODULE.ID, K.NAME_MASK, mask);
  const estimates = world.getSetting(`${MODULE.ID}.healthEstimateEnabled`)?._source.value;
  if (upgrading && estimates === 'false') game.settings.set(MODULE.ID, K.HEALTH_CANVAS, 'never');
  const frozen = world.getSetting(`${MODULE.ID}.initiativeFreeze`)?._source.value;
  if (frozen === 'false' && !world.getSetting(`${MODULE.ID}.${K.INITIATIVE_SETUP_ORDER}`)) game.settings.set(MODULE.ID, K.INITIATIVE_SETUP_ORDER, 'initiative');
}
