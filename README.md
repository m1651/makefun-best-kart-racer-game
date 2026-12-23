[![make.fun competition](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/m1651/makefun-best-kart-racer-game/rank.svg)](https://make.fun/leaderboard)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/m1651/makefun-best-kart-racer-game/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

# Turbo Grove Grand Prix

A complete kart racer in the browser: eight racers, three laps of the
Willowbend Circuit, item boxes, drifting with boost release, and a finish
you can cross first. Plain static files, no network requests, no libraries
— open `game/index.html` in a desktop browser (or serve `game/` with any
static file server) and race.

You are Pip, starting sixth on the grid. Fight through Bramble, Clover,
Marigold, Sorrel, Juniper, Tansy and Rowan over three laps of a garden
circuit with kerbed corners, a hairpin, a grandstand and item rows.

## How to play

- **W A S D / arrow keys** — drive and steer
- **Shift** (hold through a corner) — drift; release for a mini-turbo,
  hold longer for a bigger one (sparks turn blue, then orange)
- **Space / E / click** — use the item in your slot
- **Mouse hold** — accelerate and steer toward the pointer
- **P** pause, **R** restart, **M** mute
- On the grid, press the throttle just before the green light for a launch
  boost — hold it too long and the engine overheats.

## Items

Drive through a `?` box to roll an item. What you get depends on your
position: leaders get defence, tail-enders get speed.

- **Turbo Pepper** — a fiery burst of speed
- **Triple Pepper** — three bursts
- **Bubble Shield** — blocks one hit
- **Oil Slick** — drop it behind you; rivals spin out on it
- **Seeker Orb** — homes in on the kart ahead

## Structure

- `game/index.html` — the page (canvas + module script)
- `game/src/track.js` — Willowbend Circuit: spline centerline, grid, item
  rows, decoration
- `game/src/race.js` — race flow, kart physics, laps, positions, collisions
- `game/src/ai.js` — computer drivers: racing lines, braking, rubber-banding
- `game/src/items.js` — item boxes, roulette, effects, hazards, seeker orbs
- `game/src/render.js` — all drawing: circuit, karts, HUD, minimap, screens
- `game/src/font.js` — a vector stroke font (no font files needed)
- `game/src/audio.js` — synthesised engine, beeps and jingles (WebAudio)
- `game/src/input.js` — keyboard and mouse controls
- `game/src/scenes.js` — deterministic showcase scenes (`?shot=race` etc.)
- `main.ts` — hand-in: copies `game/` + `screenshots/` to `/output` and
  writes `dossier.json` via the vendored make.fun library
- `tools/make-shots.mjs` — renders the screenshots headlessly from the
  game's own simulation and renderer (`node tools/make-shots.mjs`)

## License

MIT — see `LICENSE`.
