# Roll Call

![Roll Call](https://wiki.3deathsaves.com/roll-call/banner.png)

Keep your eyes on the fight.

Roll Call puts initiative front and center with a customizable combat dock, a smarter combat tab, roll requests, and a pile of tools to keep combat moving. Give your players a better view of the action and yourself a little less to juggle.

![GitHub release](https://img.shields.io/github/v/release/Sayshal/roll-call?style=for-the-badge)
![GitHub Downloads (specific asset, all releases)](<https://img.shields.io/github/downloads/Sayshal/roll-call/module.zip?style=for-the-badge&logo=foundryvirtualtabletop&logoColor=white&logoSize=auto&label=Downloads%20(Total)&color=ff144f>)

![Foundry Version](https://img.shields.io/endpoint?url=https%3A%2F%2Ffoundryshields.com%2Fversion%3Fstyle%3Dfor-the-badge%26url%3Dhttps%3A%2F%2Fgithub.com%2FSayshal%2Froll-call%2Freleases%2Flatest%2Fdownload%2Fmodule.json)
[![Discord](https://dcbadge.limes.pink/api/server/PzzUwU9gdz)](https://3deathsaves.com/discord)

**[Read the Wiki](https://wiki.3deathsaves.com/roll-call/)** for guides, the full settings reference, and the adapter API.

---

![The Roll Call combat dock](https://wiki.3deathsaves.com/roll-call/hero.png)

## What You Get

**A combat dock.** Keep the turn order on the canvas, where everyone can see it. Snap the dock to a screen edge or drag it wherever it fits, with the GM's turn controls close at hand. Go with the arched portraits of Codex or the angled panels of Blade.

![Blade dock](https://wiki.3deathsaves.com/roll-call/dock-blade.png)

**Group your combatants.** Keep a squad, a group of enemies, or a summoner and their summons together on one card. It flips to whoever's acting, and Shift-clicking End Turn wraps up the whole stack.

**A better combat tab.** Swap the sidebar tracker for one with health and status on every row, a GM drawer with defences, saves and spells, search and filters, and a damage log by round.

**Roll requests in one place.** The Roll Bar keeps the party one click away. Ask for saves, checks and skills, and collect every result on a single chat card with pass and fail marks, rerolls, contests like Grapple and Shove, and save damage you can apply and undo.

![Request card](https://wiki.3deathsaves.com/roll-call/request-card.png)

**Make turns hard to miss.** Turn banners, an Up Next notice, sounds and a turn clock help everyone keep track of who's up, who's next, and whether they should probably stop checking their inventory.

![Turn banner](https://wiki.3deathsaves.com/roll-call/turn-banner.png)

**Keep secrets secret.** Decide what players can see for each token disposition. Mask names, show health as labels like Bloodied, and introduce an NPC by name with a card when its moment comes.

![Player view with privacy](https://wiki.3deathsaves.com/roll-call/privacy.png)

**Shake up the turn order.** Play by initiative, by side, zipper-style or popcorn-style, reroll every round, and schedule extra turns and lair actions for the rounds you pick.

**Give combat an entrance and an exit.** Start a fight with a Versus screen that deals out both sides, with bosses on big cards. Track the boss on a big health bar, celebrate natural 20s, and end with a Victory screen and a recap full of awards.

![Versus screen](https://wiki.3deathsaves.com/roll-call/vs-screen.png)

**Paint the battlefield.** Automatic cover, custom turn marker art, target and summon lines, footprints, damage numbers and blood that stays where it lands.

![Turn markers](https://wiki.3deathsaves.com/roll-call/turn-markers.png)

**Only what you want.** Every feature sits in a suite you can switch off, all in one searchable settings panel. Players only see their own settings.

![Settings panel](https://wiki.3deathsaves.com/roll-call/settings.png)

---

## Also Included

- **Nudge.** Remind a player it's their turn with a sound, banner, and whisper. No need to call their name three times.
- **Legendary actions.** Track and spend legendary actions straight from the dock card.
- **Turn helpers.** Open an NPC's sheet on its turn, clear targets when a turn ends, and post turn dividers in chat.
- **Death rules.** Down notices, massive damage alerts and exhaustion when a character drops.
- **Bulk add.** Throw every token of a chosen disposition into combat in one click.
- **Focus mode.** Hide selected interface areas from players during combat.
- **Hide until seen.** Keep NPCs out of sight until a player spots their token.

---

## Works With

Roll Call runs on any system, with built-in support for D&D 5e, Pathfinder 2e and Starfinder 2e. It plays nicely with Dice So Nice, Monk's Common Display, JB2A and Sequencer, and its cover works alongside Midi-QOL. See [Compatibility](https://wiki.3deathsaves.com/roll-call/compatibility/) for the details.

---

## For the Tinkerers

Building something that works with Roll Call? The public API is available at `ROLLCALL.api` or through `game.modules.get('roll-call').api`. Request rolls, run contests, ask for cover, and register adapters for other systems.

```javascript
Hooks.once('rollCall.registerAdapters', (api) => {
  api.registerAdapter('my-system', {
    healthFraction: (actor) => actor.system.hp.value / actor.system.hp.max
  });
});
```

See the [API page](https://wiki.3deathsaves.com/roll-call/api/) for the full reference.

---

## Installation

Find **Roll Call** in Foundry's Module Browser, or install it using this manifest:

```
https://github.com/Sayshal/roll-call/releases/latest/download/module.json
```

Questions, suggestions, or something behaving strangely? Join us on [Discord](https://3deathsaves.com/discord) or check the [Wiki](https://wiki.3deathsaves.com/roll-call/).
