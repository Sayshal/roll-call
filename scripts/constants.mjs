/** @enum {string} Public hook names in the rollCall namespace */
const HOOKS = {
  DEFEAT_CHANGE: 'rollCall.defeatChange',
  HEALTH_CHANGE: 'rollCall.healthChange',
  INITIATIVE_SHOWN: 'rollCall.initiativeShown',
  NAME_SHOWN: 'rollCall.nameShown',
  READY: 'rollCall.ready',
  REQUEST_COMPLETE: 'rollCall.requestComplete',
  REQUEST_ROLLED: 'rollCall.requestRolled',
  REGISTER_ADAPTERS: 'rollCall.registerAdapters'
};

/** @enum {string} Document flag keys under the module scope */
const FLAGS = {
  AUTO_HIDDEN: 'autoHidden',
  BAR_INCLUDE: 'barInclude',
  BLOOD_COLOR: 'bloodColor',
  BOSS: 'boss',
  CLOCK: 'clock',
  COVER: 'cover',
  COVER_BONUS: 'coverBonus',
  DONE: 'done',
  EVENT: 'event',
  EVENTS: 'events',
  FALLEN: 'fallen',
  HIDDEN_ON_DEATH: 'hiddenOnDeath',
  IGNORES_COVER: 'ignoresCover',
  INTRODUCE: 'introduce',
  LOG: 'log',
  MARKER: 'marker',
  MASK_NUMBER: 'maskNumber',
  MASSIVE: 'massive',
  MASSIVE_ACTOR: 'massiveActor',
  MASSIVE_RULING: 'massiveRuling',
  NAMED: 'named',
  PICKER: 'picker',
  RECAP: 'recap',
  REQUEST: 'request',
  REROLLING: 'rerolling',
  SIDES: 'sides',
  SLOT: 'slot',
  SLOT_ROUND: 'slotRound',
  SPLATS: 'splats',
  STABLE: 'stable',
  STATS: 'stats',
  TURN: 'turn'
};

/** @enum {string} Hook events relayed across clients through ATLAS */
const RELAY = {
  MASSIVE: 'rollCall.massive',
  REVEAL: 'rollCall.reveal',
  NUDGE: 'rollCall.nudge',
  NEXT_ROUND: 'rollCall.nextRound',
  EVENT_ROUND: 'rollCall.eventRound',
  PICK: 'rollCall.pick',
  REQUEST_ROLL: 'rollCall.requestRoll',
  COVER: 'rollCall.cover',
  VS: 'rollCall.vs'
};

/** @enum {string} Setting keys */
const SETTINGS = {
  AUTO_DEFEAT: 'autoDefeat',
  AUTO_DEFEAT_NPC_ONLY: 'autoDefeatNpcOnly',
  AUTO_DEFEAT_THRESHOLD: 'autoDefeatThreshold',
  AWARD_XP: 'awardXP',
  BIG_MOMENTS: 'bigMoments',
  BIG_MOMENTS_ON_DEVICE: 'bigMomentsOnDevice',
  BIG_MOMENTS_ROLLS: 'bigMomentsRolls',
  BIG_MOMENTS_WHO: 'bigMomentsWho',
  BLOOD_CLEANUP: 'bloodCleanup',
  BLOOD_COLOR: 'bloodColor',
  BLOOD_COMBAT_ONLY: 'bloodCombatOnly',
  BLOOD_ON_DEVICE: 'bloodOnDevice',
  BLOOD_SCALE: 'bloodScale',
  BLOOD_SPLATTER: 'bloodSplatter',
  BLOOD_THRESHOLD: 'bloodThreshold',
  BLOOD_TRAILS: 'bloodTrails',
  BLOOD_TYPE_COLORS: 'bloodTypeColors',
  BOSS_BAR: 'bossBar',
  BOSS_BAR_BLOOD: 'bossBarBlood',
  BOSS_BAR_ON_DEVICE: 'bossBarOnDevice',
  BOSS_BAR_POSITION: 'bossBarPosition',
  BOSS_PICKER: 'bossPicker',
  BULK_ADD_ENABLED: 'bulkAddEnabled',
  CANVAS_AIDS_ENABLED: 'canvasAidsEnabled',
  CARD_ELEMENTS: 'cardElements',
  CLEAR_TARGETS: 'clearTargets',
  COMBAT_TAB: 'combatTab',
  COMBAT_TAB_DETAIL: 'combatTabDetail',
  COVER: 'cover',
  COVER_ALGORITHM: 'coverAlgorithm',
  COVER_CHANGE_MARKER: 'coverChangeMarker',
  COVER_COMBAT_ONLY: 'coverCombatOnly',
  COVER_DEAD_CREATURES: 'coverDeadCreatures',
  COVER_DEBUG: 'coverDebug',
  COVER_FROM_CREATURES: 'coverFromCreatures',
  COVER_HALF_AT: 'coverHalfAt',
  COVER_HINTS: 'coverHints',
  COVER_IGNORE_AREAS: 'coverIgnoreAreas',
  COVER_IGNORE_FRIENDLY: 'coverIgnoreFriendly',
  COVER_PRONE: 'coverProne',
  COVER_THREE_QUARTERS_AT: 'coverThreeQuartersAt',
  COVER_WALL_TYPE: 'coverWallType',
  DAMAGE_LOG: 'damageLog',
  DAMAGE_NUMBERS: 'damageNumbers',
  DEATH_SAVE_MODE: 'deathSaveMode',
  DEATH_SAVE_PROMPT: 'deathSavePrompt',
  DEFEATED_NPCS: 'defeatedNpcs',
  DOCK_CENTERED: 'dockCentered',
  DOCK_ENABLED: 'dockEnabled',
  DOCK_FORCED_EDGE: 'dockForcedEdge',
  DOCK_HIDDEN: 'dockHidden',
  DOCK_LOCKED: 'dockLocked',
  DOCK_MAX_LENGTH: 'dockMaxLength',
  DOCK_ORDER: 'dockOrder',
  DOCK_PLACEMENT: 'dockPlacement',
  DOCK_PLAYER_VISIBILITY: 'dockPlayerVisibility',
  DOCK_SCALE: 'dockScale',
  DOCK_STACKS: 'dockStacks',
  DOCK_TEXT_SCALE: 'dockTextScale',
  DOCK_TOKEN_ART: 'dockTokenArt',
  DOCK_TUCK: 'dockTuck',
  DOCK_VIEW: 'dockView',
  DOWN_NOTICE: 'downNotice',
  ENCOUNTER_ENABLED: 'encounterEnabled',
  ENCOUNTER_STATS: 'encounterStats',
  EXHAUSTION_ON_DROP: 'exhaustionOnDrop',
  FACE_OFF_ROLL: 'faceOffRoll',
  FACE_OFF_ROLLER: 'faceOffRoller',
  FOCUS_AREAS: 'focusAreas',
  FOCUS_CHAT_TAB: 'focusChatTab',
  FOCUS_CLOSE_SHEETS: 'focusCloseSheets',
  FOCUS_ENABLED: 'focusEnabled',
  FOCUS_OPT_OUT: 'focusOptOut',
  FOCUS_SELECTORS: 'focusSelectors',
  FOOTPRINTS: 'footprints',
  HEALTH_BUCKETS: 'healthBuckets',
  HEALTH_CANVAS: 'healthCanvas',
  HEALTH_SCALE: 'healthScale',
  HEALTH_TARGETS: 'healthTargets',
  HIDDEN_PICK_CHANCE: 'hiddenPickChance',
  HIDE_COMBAT_TAB: 'hideCombatTab',
  HIDE_UNTIL_SEEN: 'hideUntilSeen',
  INITIATIVE_AUTO_ROLL: 'initiativeAutoRoll',
  INITIATIVE_CONFIRM: 'initiativeConfirm',
  INITIATIVE_ENABLED: 'initiativeEnabled',
  INITIATIVE_GROUP: 'initiativeGroup',
  INITIATIVE_MODE: 'initiativeMode',
  INITIATIVE_REQUEST_AUTO: 'initiativeRequestAuto',
  INITIATIVE_REROLL: 'initiativeReroll',
  INITIATIVE_REVERSE: 'initiativeReverse',
  INITIATIVE_SETUP_ORDER: 'initiativeSetupOrder',
  INTRODUCE_WHO: 'introduceWho',
  INTRODUCTIONS: 'introductions',
  LAIR_PROMPT: 'lairPrompt',
  LEGENDARY_PROMPT: 'legendaryPrompt',
  LINK_SCENE: 'linkScene',
  LOCK_HUD_REMOVAL: 'lockHudRemoval',
  MARKERS_ENABLED: 'markersEnabled',
  MARKER_FRAMES: 'markerFrames',
  MARKER_PLAYERS: 'markerPlayers',
  MARKER_HIDE_AFTER_MOVE: 'markerHideAfterMove',
  MARKER_HIDE_DEFEATED: 'markerHideDefeated',
  MARKER_HIDE_MOVING: 'markerHideMoving',
  MARKER_LAYER: 'markerLayer',
  MARKER_OFFSET: 'markerOffset',
  MARKER_OPACITY: 'markerOpacity',
  MARKER_REVERSE: 'markerReverse',
  MARKER_SCALE: 'markerScale',
  MARKER_SPEED: 'markerSpeed',
  MASSIVE_DAMAGE_NOTICE: 'massiveDamageNotice',
  MOVEMENT_USED: 'movementUsed',
  MOVE_LOCK: 'moveLock',
  NAME_MASK: 'nameMask',
  NPC_SHEET_POSITION: 'npcSheetPosition',
  OPEN_NPC_SHEET: 'openNpcSheet',
  PRIVACY_ENABLED: 'privacyEnabled',
  PRIVACY_RULES: 'privacyRules',
  RECAP_CHAT_AWARDS: 'recapChatAwards',
  RECAP_SPOTLIGHTS: 'recapSpotlights',
  REMINDERS_ENABLED: 'remindersEnabled',
  REMINDER_BANNER: 'reminderBanner',
  REMINDER_ON_DECK: 'reminderOnDeck',
  REMINDER_PAN: 'reminderPan',
  REQUEST_BYPASS_DIALOG: 'requestBypassDialog',
  REQUEST_DEFAULTS: 'requestDefaults',
  REQUEST_DELETE_GRABBED: 'requestDeleteGrabbed',
  REQUEST_GROUP_ROLL_ONCE: 'requestGroupRollOnce',
  REQUEST_TAKE_OVER_ENRICHERS: 'requestTakeOverEnrichers',
  ROLL_BAR: 'rollBar',
  ROLL_BAR_DISPOSITIONS: 'rollBarDispositions',
  ROLL_BAR_EXPAND_DELAY: 'rollBarExpandDelay',
  ROLL_BAR_MINIMIZE: 'rollBarMinimize',
  ROLL_BAR_POSITION: 'rollBarPosition',
  ROLL_BAR_SCALE: 'rollBarScale',
  ROLL_BAR_SHOW_STATS: 'rollBarShowStats',
  ROLL_BAR_STATS: 'rollBarStats',
  ROLL_BAR_VERTICAL: 'rollBarVertical',
  ROUND_EVENTS_ENABLED: 'roundEventsEnabled',
  SELECT_ACTIVE_TOKEN: 'selectActiveToken',
  SETTINGS_PANEL: 'settingsPanel',
  SIDE_NAME_ALLIES: 'sideNameAllies',
  SIDE_NAME_ENEMIES: 'sideNameEnemies',
  SOUND_BOSS_DEFEATED: 'soundBossDefeated',
  SOUND_FILES: 'soundFiles',
  SOUND_INTRODUCTION: 'soundIntroduction',
  SOUND_NAT1: 'soundNat1',
  SOUND_NAT20: 'soundNat20',
  SOUND_NEXT_UP: 'soundNextUp',
  SOUND_REQUEST: 'soundRequest',
  SOUND_ROUND: 'soundRound',
  SOUND_START_ENCOUNTER: 'soundStartEncounter',
  SOUND_VICTORY: 'soundVictory',
  SOUND_YOUR_TURN: 'soundYourTurn',
  SUMMON_LINES: 'summonLines',
  TARGET_ICONS: 'targetIcons',
  TARGET_LINES: 'targetLines',
  TARGET_LINES_GM: 'targetLinesGM',
  TURN_CHAT: 'turnChat',
  TURN_DURATION: 'turnDuration',
  TURN_EXPIRY: 'turnExpiry',
  TURN_ORIGIN: 'turnOrigin',
  VICTORY_SCREEN: 'victoryScreen',
  VS_SCREEN: 'vsScreen'
};

/** @enum {string} Keybinding action names */
const KEYBINDINGS = {
  END_TURN: 'endTurn',
  NEXT_TURN: 'nextTurn',
  PREVIOUS_TURN: 'previousTurn'
};

/**
 * Feature suites in settings-panel order.
 * The first suite of a tab is its master; the others name the group header they sit under.
 * @type {Object<string, {toggle: string, tab: string, keys: (string[]|undefined), groups: (object[]|undefined), header: (string|undefined), master: (object|undefined)}>}
 */
const SUITES = {
  DOCK: {
    toggle: SETTINGS.DOCK_ENABLED,
    tab: 'dock',
    groups: [
      { header: 'layout', keys: [SETTINGS.DOCK_VIEW, SETTINGS.DOCK_ORDER, SETTINGS.DOCK_FORCED_EDGE, SETTINGS.DOCK_CENTERED, SETTINGS.DOCK_MAX_LENGTH] },
      { header: 'look', keys: [SETTINGS.DOCK_SCALE, SETTINGS.DOCK_TEXT_SCALE, SETTINGS.DOCK_TOKEN_ART, SETTINGS.DOCK_TUCK] },
      { header: 'dockCards', keys: [SETTINGS.CARD_ELEMENTS, SETTINGS.TARGET_ICONS, SETTINGS.MOVEMENT_USED, SETTINGS.DOCK_STACKS] },
      { header: 'players', keys: [SETTINGS.DOCK_LOCKED, SETTINGS.DOCK_PLAYER_VISIBILITY, SETTINGS.DOCK_HIDDEN] }
    ]
  },
  COMBAT_TAB: {
    toggle: SETTINGS.COMBAT_TAB,
    tab: 'combatTab',
    groups: [
      { header: 'drawer', keys: [SETTINGS.COMBAT_TAB_DETAIL] },
      { header: 'log', keys: [SETTINGS.DAMAGE_LOG] }
    ]
  },
  REMINDERS: {
    toggle: SETTINGS.REMINDERS_ENABLED,
    tab: 'turns',
    groups: [
      { header: 'forPlayers', keys: [SETTINGS.REMINDER_BANNER, SETTINGS.REMINDER_ON_DECK, SETTINGS.REMINDER_PAN] },
      { header: 'forGM', keys: [SETTINGS.LEGENDARY_PROMPT] },
      { header: 'sounds', keys: [SETTINGS.SOUND_YOUR_TURN, SETTINGS.SOUND_NEXT_UP, SETTINGS.SOUND_START_ENCOUNTER, SETTINGS.SOUND_ROUND] },
      { header: 'eachTurn', keys: [SETTINGS.SELECT_ACTIVE_TOKEN, SETTINGS.OPEN_NPC_SHEET, SETTINGS.CLEAR_TARGETS, SETTINGS.TURN_CHAT] },
      { header: 'turnClock', keys: [SETTINGS.TURN_DURATION, SETTINGS.TURN_EXPIRY] }
    ]
  },
  PRIVACY: {
    toggle: SETTINGS.PRIVACY_ENABLED,
    tab: 'privacy',
    groups: [
      { header: 'whatPlayersSee', keys: [SETTINGS.PRIVACY_RULES] },
      { header: 'names', keys: [SETTINGS.NAME_MASK, SETTINGS.HIDE_UNTIL_SEEN] },
      { header: 'rolls', keys: [SETTINGS.DEATH_SAVE_MODE] },
      { header: 'health', keys: [SETTINGS.HEALTH_BUCKETS, SETTINGS.HEALTH_CANVAS, SETTINGS.HEALTH_TARGETS, SETTINGS.HEALTH_SCALE] }
    ]
  },
  INTRODUCTIONS: { toggle: SETTINGS.INTRODUCTIONS, tab: 'privacy', header: 'names', keys: [SETTINGS.INTRODUCE_WHO, SETTINGS.SOUND_INTRODUCTION] },
  INITIATIVE: {
    toggle: SETTINGS.INITIATIVE_ENABLED,
    tab: 'initiative',
    groups: [
      {
        header: 'turnOrder',
        keys: [
          SETTINGS.INITIATIVE_MODE,
          SETTINGS.INITIATIVE_REVERSE,
          SETTINGS.FACE_OFF_ROLL,
          SETTINGS.FACE_OFF_ROLLER,
          SETTINGS.HIDDEN_PICK_CHANCE,
          SETTINGS.SIDE_NAME_ALLIES,
          SETTINGS.SIDE_NAME_ENEMIES
        ]
      },
      { header: 'rolling', keys: [SETTINGS.INITIATIVE_AUTO_ROLL, SETTINGS.INITIATIVE_GROUP, SETTINGS.INITIATIVE_REROLL] },
      { header: 'beforeStart', keys: [SETTINGS.INITIATIVE_CONFIRM, SETTINGS.INITIATIVE_SETUP_ORDER] }
    ]
  },
  ENCOUNTER: {
    toggle: SETTINGS.ENCOUNTER_ENABLED,
    tab: 'encounter',
    groups: [
      { header: 'combatStart', keys: [SETTINGS.VS_SCREEN, SETTINGS.BOSS_PICKER, SETTINGS.LINK_SCENE] },
      { header: 'duringCombat', keys: [SETTINGS.MOVE_LOCK, SETTINGS.LOCK_HUD_REMOVAL, SETTINGS.DEFEATED_NPCS, SETTINGS.AUTO_DEFEAT, SETTINGS.AUTO_DEFEAT_THRESHOLD, SETTINGS.AUTO_DEFEAT_NPC_ONLY] },
      {
        header: 'combatEnd',
        keys: [SETTINGS.VICTORY_SCREEN, SETTINGS.SOUND_VICTORY, SETTINGS.ENCOUNTER_STATS, SETTINGS.RECAP_CHAT_AWARDS, SETTINGS.RECAP_SPOTLIGHTS, SETTINGS.AWARD_XP]
      },
      { header: 'deathRules', keys: [SETTINGS.DOWN_NOTICE, SETTINGS.MASSIVE_DAMAGE_NOTICE, SETTINGS.EXHAUSTION_ON_DROP] }
    ]
  },
  ROUND_EVENTS: { toggle: SETTINGS.ROUND_EVENTS_ENABLED, tab: 'encounter', header: 'duringCombat', keys: [SETTINGS.LAIR_PROMPT] },
  BOSSES: { toggle: SETTINGS.BOSS_BAR, tab: 'encounter', header: 'duringCombat', keys: [SETTINGS.BOSS_BAR_ON_DEVICE, SETTINGS.BOSS_BAR_BLOOD, SETTINGS.SOUND_BOSS_DEFEATED] },
  BIG_MOMENTS: {
    toggle: SETTINGS.BIG_MOMENTS,
    tab: 'turns',
    header: 'bigMoments',
    keys: [SETTINGS.BIG_MOMENTS_WHO, SETTINGS.BIG_MOMENTS_ROLLS, SETTINGS.BIG_MOMENTS_ON_DEVICE, SETTINGS.SOUND_NAT20, SETTINGS.SOUND_NAT1]
  },
  BULK_ADD: { toggle: SETTINGS.BULK_ADD_ENABLED, tab: 'encounter', header: 'combatStart', keys: [] },
  ROLL_BAR: {
    toggle: SETTINGS.ROLL_BAR,
    tab: 'rollbar',
    groups: [
      {
        header: 'theBar',
        keys: [
          SETTINGS.ROLL_BAR_DISPOSITIONS,
          SETTINGS.ROLL_BAR_VERTICAL,
          SETTINGS.ROLL_BAR_SCALE,
          SETTINGS.ROLL_BAR_SHOW_STATS,
          SETTINGS.ROLL_BAR_MINIMIZE,
          SETTINGS.ROLL_BAR_EXPAND_DELAY,
          SETTINGS.ROLL_BAR_STATS
        ]
      },
      { header: 'rolling', keys: [SETTINGS.INITIATIVE_REQUEST_AUTO, SETTINGS.DEATH_SAVE_PROMPT, SETTINGS.REQUEST_BYPASS_DIALOG, SETTINGS.REQUEST_GROUP_ROLL_ONCE, SETTINGS.SOUND_REQUEST] },
      { header: 'chatCards', keys: [SETTINGS.REQUEST_DELETE_GRABBED, SETTINGS.REQUEST_TAKE_OVER_ENRICHERS] }
    ]
  },
  COVER: {
    toggle: SETTINGS.COVER,
    tab: 'cover',
    groups: [
      { header: 'whenApplies', keys: [SETTINGS.COVER_COMBAT_ONLY, SETTINGS.COVER_IGNORE_AREAS] },
      { header: 'givesCover', keys: [SETTINGS.COVER_WALL_TYPE, SETTINGS.COVER_FROM_CREATURES, SETTINGS.COVER_IGNORE_FRIENDLY, SETTINGS.COVER_DEAD_CREATURES, SETTINGS.COVER_PRONE] },
      { header: 'measuring', keys: [SETTINGS.COVER_ALGORITHM, SETTINGS.COVER_HALF_AT, SETTINGS.COVER_THREE_QUARTERS_AT] },
      { header: 'whatShows', keys: [SETTINGS.COVER_HINTS, SETTINGS.COVER_CHANGE_MARKER, SETTINGS.COVER_DEBUG] }
    ]
  },
  CANVAS_AIDS: {
    toggle: SETTINGS.CANVAS_AIDS_ENABLED,
    tab: 'canvas',
    groups: [
      { header: 'lines', keys: [SETTINGS.SUMMON_LINES, SETTINGS.TARGET_LINES, SETTINGS.TARGET_LINES_GM] },
      { header: 'markers', keys: [SETTINGS.TURN_ORIGIN, SETTINGS.FOOTPRINTS] },
      { header: 'numbers', keys: [SETTINGS.DAMAGE_NUMBERS] }
    ]
  },
  BLOOD: {
    toggle: SETTINGS.BLOOD_SPLATTER,
    tab: 'canvas',
    header: 'blood',
    keys: [
      SETTINGS.BLOOD_ON_DEVICE,
      SETTINGS.BLOOD_COMBAT_ONLY,
      SETTINGS.BLOOD_THRESHOLD,
      SETTINGS.BLOOD_SCALE,
      SETTINGS.BLOOD_COLOR,
      SETTINGS.BLOOD_TYPE_COLORS,
      SETTINGS.BLOOD_TRAILS,
      SETTINGS.BLOOD_CLEANUP
    ]
  },
  MARKERS: {
    toggle: SETTINGS.MARKERS_ENABLED,
    tab: 'markers',
    groups: [
      { header: 'markerArt', keys: [SETTINGS.MARKER_FRAMES] },
      { header: 'look', keys: [SETTINGS.MARKER_SCALE, SETTINGS.MARKER_OPACITY, SETTINGS.MARKER_LAYER, SETTINGS.MARKER_OFFSET] },
      { header: 'motion', keys: [SETTINGS.MARKER_SPEED, SETTINGS.MARKER_REVERSE] },
      { header: 'whenHidden', keys: [SETTINGS.MARKER_HIDE_DEFEATED, SETTINGS.MARKER_HIDE_MOVING, SETTINGS.MARKER_HIDE_AFTER_MOVE] }
    ]
  },
  FOCUS: {
    toggle: SETTINGS.FOCUS_ENABLED,
    tab: 'focus',
    groups: [
      { header: null, keys: [SETTINGS.FOCUS_OPT_OUT, SETTINGS.HIDE_COMBAT_TAB] },
      { header: 'hiddenAreas', keys: [SETTINGS.FOCUS_AREAS, SETTINGS.FOCUS_SELECTORS] },
      { header: 'combatStart', keys: [SETTINGS.FOCUS_CHAT_TAB, SETTINGS.FOCUS_CLOSE_SHEETS] }
    ]
  }
};

/** Each grouped suite's keys in group order, and the master of each minor suite. */
for (const suite of Object.values(SUITES)) {
  suite.keys ??= suite.groups.flatMap((group) => group.keys);
  const master = Object.values(SUITES).find((other) => other.tab === suite.tab);
  if (master !== suite) suite.master = master;
}

/** @type {string} Folder of Roll Call's own canvas art. */
const ASSETS = 'modules/roll-call/assets';

/** @type {string[]} Turn marker art shipped with Roll Call, by file name. */
const MARKER_ART = ['runes', 'brackets', 'arrows', 'sunburst', 'orbit', 'thorns', 'sigil', 'gears', 'scales', 'claws', 'fangs', 'tentacles', 'bones', 'bubbles', 'petals', 'stones', 'flames'];

/** @type {string[]} Rings drawn around a boss's marker, by file name after `boss-`. */
const BOSS_RINGS = ['crown', 'blades', 'seal'];

const TEMPLATE_ROOT = 'modules/roll-call/templates';

/** @enum {string|object} Template paths by feature */
const TEMPLATES = {
  ANNOUNCE: `${TEMPLATE_ROOT}/announce/banner.hbs`,
  CHAT: {
    TURN_LINE: `${TEMPLATE_ROOT}/chat/turn-line.hbs`
  },
  VS: `${TEMPLATE_ROOT}/vs/screen.hbs`,
  BOSSES: `${TEMPLATE_ROOT}/vs/bosses.hbs`,
  BOSS_BAR: `${TEMPLATE_ROOT}/boss-bar/bar.hbs`,
  MARKER_ART: `${TEMPLATE_ROOT}/markers/picker.hbs`,
  VICTORY: `${TEMPLATE_ROOT}/victory/screen.hbs`,
  RECAP: {
    CARD: `${TEMPLATE_ROOT}/recap/card.hbs`,
    WINDOW: `${TEMPLATE_ROOT}/recap/window.hbs`
  },
  TAB: {
    HEADER: `${TEMPLATE_ROOT}/combat-tab/header.hbs`,
    TOOLBAR: `${TEMPLATE_ROOT}/combat-tab/toolbar.hbs`,
    TRACKER: `${TEMPLATE_ROOT}/combat-tab/tracker.hbs`,
    FOOTER: `${TEMPLATE_ROOT}/combat-tab/footer.hbs`,
    MENU: `${TEMPLATE_ROOT}/combat-tab/menu.hbs`,
    ROW: `${TEMPLATE_ROOT}/combat-tab/_row.hbs`
  },
  ROLL_BAR: {
    BAR: `${TEMPLATE_ROOT}/roll-bar/bar.hbs`,
    CARD: `${TEMPLATE_ROOT}/roll-bar/request-card.hbs`,
    DIALOG: `${TEMPLATE_ROOT}/roll-bar/request-dialog.hbs`
  },
  DOCK: {
    CLOCKS: `${TEMPLATE_ROOT}/dock/_clocks.hbs`,
    EVENT: `${TEMPLATE_ROOT}/dock/_event.hbs`,
    LEGENDARY: `${TEMPLATE_ROOT}/dock/_legendary.hbs`,
    MOVE: `${TEMPLATE_ROOT}/dock/_move.hbs`,
    SEG: `${TEMPLATE_ROOT}/dock/_seg.hbs`,
    STACK: `${TEMPLATE_ROOT}/dock/_stack.hbs`,
    BLADE: {
      CARD: `${TEMPLATE_ROOT}/dock/views/blade/card.hbs`,
      STRIP: `${TEMPLATE_ROOT}/dock/views/blade/strip.hbs`
    },
    CODEX: {
      CARD: `${TEMPLATE_ROOT}/dock/views/codex/card.hbs`,
      STRIP: `${TEMPLATE_ROOT}/dock/views/codex/strip.hbs`
    }
  }
};

/** @type {object} Module identification and shared keys */
export const MODULE = {
  ASSETS,
  MARKER_ART,
  BOSS_RINGS,
  ID: 'roll-call',
  NAME: 'Roll Call',
  FLAGS,
  HOOKS,
  KEYBINDINGS,
  RELAY,
  SETTINGS,
  SUITES,
  TEMPLATES
};
