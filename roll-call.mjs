import { getAdapter, resolveAdapter } from './scripts/adapters/registry.mjs';
import { createGlobalNamespace, RollCallAPI } from './scripts/api.mjs';
import { MODULE } from './scripts/constants.mjs';
import {
  BigMoments,
  Blood,
  BossBar,
  BossPicker,
  BulkAdd,
  ChatNames,
  CombatSounds,
  CombatTab,
  CombatTweaks,
  Cover,
  DamageNumbers,
  DeathRules,
  DeathSaves,
  Defeat,
  FocusMode,
  Footprints,
  HealthEstimate,
  Initiative,
  InitiativeModes,
  Introductions,
  Keybindings,
  MarkerArt,
  MoveLock,
  NpcSheet,
  Privacy,
  Recap,
  RollBar,
  RollCallDock,
  RoundEvents,
  SummonLines,
  TargetLines,
  TurnChat,
  TurnMarkers,
  TurnOrigin,
  TurnReminders,
  TurnTimer,
  UpNext,
  VictoryScreen,
  VsScreen
} from './scripts/features/_module.mjs';
import { registerSettings, registerTypeSettings } from './scripts/settings.mjs';
import { guardAdvances, registerCombatClock, registerDamageLog, registerDice, registerNudge } from './scripts/utils/_module.mjs';
import './styles/roll-call.css';
import './styles/announce.css';
import './styles/boss-bar.css';
import './styles/chat.css';
import './styles/combat-tab.css';
import './styles/dock.css';
import './styles/settings.css';
import './styles/roll-bar.css';
import './styles/recap.css';
import './styles/victory.css';
import './styles/vs.css';
import './styles/views/base.css';
import './styles/views/blade.css';
import './styles/views/codex.css';

/**
 * ATLAS troubleshooter debug lines.
 * @returns {string[]} Markdown lines.
 */
function troubleshooterDebug() {
  return [`Adapter: ${getAdapter().id}`];
}

Hooks.once('init', () => {
  const atlas = ATLAS.register(MODULE.ID, {
    title: MODULE.NAME,
    github: 'Sayshal/roll-call',
    theme: { scope: '.roll-call', default: 'heromancer', apps: { dock: { label: 'ROLLCALL.Dock.Name', selector: '.rc-dock' } } },
    events: [
      { name: MODULE.RELAY.REVEAL, gmAuthoritative: true },
      { name: MODULE.RELAY.PICK, gmAuthoritative: true },
      { name: MODULE.RELAY.NEXT_ROUND, gmAuthoritative: true },
      { name: MODULE.RELAY.EVENT_ROUND, gmAuthoritative: true },
      { name: MODULE.RELAY.MASSIVE, gmAuthoritative: true },
      { name: MODULE.RELAY.REQUEST_ROLL, gmAuthoritative: true },
      { name: MODULE.RELAY.COVER, gmAuthoritative: true },
      MODULE.RELAY.NUDGE,
      MODULE.RELAY.VS
    ],
    debug: troubleshooterDebug
  });
  registerSettings();
  registerCombatClock();
  RollCallDock.register();
  Privacy.register(atlas);
  ChatNames.register();
  HealthEstimate.register();
  CombatTweaks.register();
  CombatTab.register();
  TurnMarkers.register();
  TurnReminders.register();
  UpNext.register();
  TurnChat.register();
  NpcSheet.register();
  CombatSounds.register();
  TargetLines.register();
  TurnTimer.register();
  registerNudge(atlas);
  Keybindings.register();
  Initiative.register(atlas);
  BulkAdd.register();
  FocusMode.register();
  RoundEvents.register(atlas);
  InitiativeModes.register(atlas);
  MoveLock.register();
  VsScreen.register(atlas);
  SummonLines.register();
  TurnOrigin.register();
  Footprints.register();
  Defeat.register();
  DeathRules.register(atlas);
  DeathSaves.register();
  registerDamageLog();
  Recap.register();
  Cover.register(atlas);
  RollBar.register(atlas);
  Blood.register();
  DamageNumbers.register();
  MarkerArt.register();
  BossBar.register();
  BigMoments.register();
  Introductions.register();
  VictoryScreen.register();
  createGlobalNamespace();
});

Hooks.once('setup', () => {
  resolveAdapter(RollCallAPI);
  registerTypeSettings(getAdapter());
  DeathRules.hookSystem();
  RoundEvents.patch();
  registerDice();
  Initiative.patchSort();
  Initiative.patchRoll();
  Initiative.patchStart();
  Initiative.patchRound();
  Initiative.patchNext();
  InitiativeModes.patch();
  BossPicker.patchStart((combat) => Initiative.asksBeforeStart(combat));
  guardAdvances();
  Privacy.patchCore();
  VictoryScreen.patchEnd();
});

Hooks.once('ready', () => {
  Hooks.callAll(MODULE.HOOKS.READY, MODULE);
});
