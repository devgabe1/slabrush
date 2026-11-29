# SLABRUSH

An original browser FPS: fast movement, pickup weapons, last one standing, or the whole room together
against a boss. Multiplayer is peer-to-peer with room codes, so there is no server to run. Every battle map is generated from a
seed, and all models, textures and sounds are made in code.

## Run locally

Requires Node 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173.

| Command | What it does |
| --- | --- |
| `npm run dev` | development server |
| `npm run dev:lan` | HTTPS server for friends on the same network |
| `npm run build` | type check and production build into `dist/` |
| `npm test` | all test suites |
| `npm run add-map -- <file>` | add a map made in the map lab to the rotation |

## Play with friends

1. One player clicks **CREATE ROOM** and shares the five-letter code, or lists the room as public.
2. The others click **JOIN ROOM** and enter the code, or pick the room from the public list.
3. The host starts the match. The host's machine runs the game, so the match ends if the host closes it.

A room plays one of four modes, picked when it is created or in the lobby: **BATTLE** (last one
standing, no respawns), **TEAM** (RED against BLUE with respawns and no friendly fire; the first team to
50 kills wins, or the team ahead after 10 minutes), **BOSS** (everyone on one side against a boss) or
**PARKOUR** (a race over the obstacle courses).
TEAM matches are played on hand-built maps, each a mirror image so neither side is favoured:
**BLOSSOM SHRINE** (temple halls across a koi pond in a spring garden) and **FROSTFANG FJORD**
(Viking longhouses across a frozen lake).

**BOSS** rooms fight one of four bosses, or all of them in turn (the gauntlet). Each has three stages and
warns before every attack; the more players (and bots) on the team, the more hit points it has and the
harder it attacks. A hit that would kill you knocks you down instead: a teammate holding USE beside you
picks you up. Bleed out and you are back at the boss's next stage; if the whole team is down, the fight
starts again.

- **SLAB FOUNDRY**, a molten giant in a lava pit: slams with shockwaves to jump, thrown slabs, then
  lava waves and burning floor, then molten rain, chasing slag and a closing ring of fire.
- **STORMWING**, a storm bird over floating platforms (SKYREACH): dives and feathers, then lightning
  and charged platforms, then a tornado, gusts and sweeping arms of lightning.
- **THE CARILLON**, a clock tower that walked, in a town square at dusk (CLOCKWORK SQUARE): clock hands
  sweep the square (jump the low one, crouch under the high one), cogs roll out, a pendulum swings, and the
  bell tolls for everyone not standing in a quiet circle.
- **TIDECALLER**, a sea serpent in a flooded temple (SUNKEN ATRIUM): it dives and resurfaces in its pools
  (out of reach under water), bites down a marked lane, spits, raises geysers, floods the floor with the
  tide (get up on the terraces, then the altars) and stirs up whirlpools.

Rules, controls and map-making are explained in the game's menus.

**Voice chat** is on by default. Use headphones, or switch to push to talk in **Settings**.

**Testing alone:** open two tabs at `http://localhost:5173/?local`.

## Deploy

**Automatic:** the workflow in `.github/workflows/deploy.yml` publishes every push to `main`. In the
repository, set **Settings → Pages → Source: GitHub Actions**.

**From your computer:** run `npm run deploy`. It runs the tests, builds the game and pushes it to the
`gh-pages` branch. The first time, set **Settings → Pages → Source: Deploy from a branch →
gh-pages / (root)**.

Any static host works too: upload the contents of `dist/` after `npm run build`.

## Tests

`npm test` runs the simulation, networking, map generator, weapon, parkour, map-lab, decoration, bot,
boss, translation and soundtrack suites. Each one also has its own script in `package.json`.

## For developers

Architecture, conventions and where things live are in [CLAUDE.md](CLAUDE.md). Tuning values
(movement, weapons, match rules, bosses, voice) are in `src/config/` and `src/audio/voiceRules.ts`.
