# Emberfall Tactics

[![make.fun](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/c/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/vedreal/tactics-game-01/rank.svg)](https://make.fun/c/best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/vedreal/tactics-game-01/reward.svg)](https://make.fun/c/best-turn-based-tactics-game-20261213-1600)

A complete turn-based tactics campaign that runs offline in a desktop browser.
Five heroes, three burning maps, seven enemy kinds, and one Ashen Tyrant.

![Title and mission select](screenshots/1-start.jpg)
![Mid-battle: movement range, forecast, turn order](screenshots/2-play.jpg)
![Boss fight: Emberfall fireball targeting](screenshots/3-boss.jpg)

## Play

```sh
node serve.ts        # then open http://localhost:8080
```

Or serve `game/` with any static file server. No build step, no network, no assets:
all art is canvas vector drawing and all sound is WebAudio synthesis.

## The campaign

1. **The Burning Ford** - rout the raiders across a river bridge.
2. **Shrine of the Ward** - defend the shrine for 6 turns (or rout the cult).
3. **Throne of Cinders** - slay Vulkhar, who enrages and summons wargs at half HP.

Between missions, spend earned gold on permanent HP / ATK / DEF upgrades for each
hero. Difficulty (Story / Normal / Hard), unlocked missions, gold and upgrades
save in `localStorage`.

## Systems

- **5 hero classes** - Knight (Shieldwall), Archer (Thorn Volley), Pyromancer
  (Emberfall fireball), Cleric (Dawn Mend + cleanse), Rogue (Umbral Dash, flank poison)
- **7 enemy kinds with distinct AI** - marauders and wargs chase, crossbows and
  cultists keep their distance, shamans heal the wounded, brutes soak, the boss
  has a phase change
- **Terrain that matters** - Emberwood, ruins, high hills, rivers, bridges, lava,
  ashfields, basalt walls, the Ward Shrine; move costs, DEF/evade, elevation bonuses
- **Real tactics math** - Dijkstra movement, blue move / red attack overlays, path
  preview, attack forecast (damage, hit%, crit%, counterattack), flanking (+4 ATK),
  status effects (Burning, Poison, Stun, Shield), cooldowns, undo-move, threat overlay
- **Presentation** - initiative turn-order bar, unit stat cards, combat log, damage
  numbers, particles, screen shake, animated enemy phase, synth SFX + ambient music

## Controls

| Input | Action |
| --- | --- |
| Mouse | Select hero, click blue tile to move, red enemy to attack, buttons for ability/undo/wait |
| Arrows / WASD | Move cursor |
| Enter | Select / confirm |
| Tab | Next ready hero |
| Space | End turn |
| T | Enemy threat overlay |
| U | Undo move |
| F / Q | Use ability |
| H | Help |
| M | Music on/off |
| Esc | Cancel targeting |

## Code

- `game/src/engine.js` - pure rules engine (no DOM): units, terrain, movement,
  forecast, abilities, status, AI, boss phases, full-battle simulation
- `game/src/main.js` - canvas rendering, input, animation, audio, campaign, shot scenes
- `selftest.mjs` - headless tests against the same engine: `node selftest.mjs`
- `main.ts` - hand-in entrypoint (copies `game/` + `screenshots/`, writes dossier)
- `shots.json` - deterministic screenshot scenes (`?shot=start|play|boss|end&seed=1`)

MIT licensed. Original names, art and music.
