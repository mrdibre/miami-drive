# Miami Drive

An open-world driving game in the browser, set in a real South Beach, Miami, built from OpenStreetMap data.
three.js (WebGPU, TSL node materials) and Rapier physics, written in TypeScript.

It is a study project: [docs/guide/](docs/guide/README.md) explains every system and the technical decisions behind
it — what was chosen, why, what was rejected and what it costs.

## What's in it

- **The city** — buildings, roads, sidewalks, lane markings, beach and ocean generated from an OpenStreetMap snapshot
  at build time, with a day–night cycle, street lights, neon and lit windows.
- **The car** — a simulated raycast car (Pacejka tyres, suspension, drivetrain, ABS/TCS/ESC) that takes damage,
  burns and explodes, and floats, then sinks, in the sea.
- **On foot** — a character controller with jogging, sprinting, jumping, swimming and ledge climbing, and animated
  getting in and out of cars through their doors.
- **Traffic and pedestrians** — AI drivers on a lane graph that obey signals; pedestrians that walk the sidewalks,
  cross streets, flee danger, get knocked down and get up. Any car can be taken.
- **Rendering** — temporal anti-aliasing, ambient occlusion, screen-space global illumination and reflections,
  scanned textures, and three quality presets.

## Running it

Requires Node 22.18+, pnpm, and a browser with WebGPU (a recent Chrome).

```sh
pnpm install
pnpm dev         # builds the city data, then starts Vite
pnpm check       # typecheck, module-boundary rules, production build
```

URL options: `?pista` opens a flat test track, and `?bench` runs a fixed benchmark drive (`?bench=12` at noon); see
[performance](docs/guide/04-performance.md).

## Controls

| | Keyboard and mouse | Gamepad |
|---|---|---|
| **On foot** | WASD/arrows jog, Shift sprint, Space jump | Left stick jog, LB sprint, A jump |
| **In a car** | W/↑ throttle, S/↓ brake (hold to reverse), A/D steer, Space handbrake | RT throttle, LT brake, left stick steer, B handbrake |
| **Either** | F get in/out, R respawn or reset the car, mouse drag orbits the camera | X get in/out, Y respawn/reset, right stick orbits |

Backquote (`` ` ``) opens the debug panel, which holds the quality presets and live tuning for most systems.

## Project layout

```
src/app/        composition root: loading, wiring, the frame loop
src/modules/    the game's capabilities (city, vehicle, player, traffic, pedestrians, rendering, …)
src/shared/     game-agnostic kernel: physics groups, input, time, health, render helpers
tools/city/     OpenStreetMap → city data build (Node)
tools/*/        headless Blender scripts that prepare downloaded models
public/assets/  models and textures the game loads
```

[docs/architecture.md](docs/architecture.md) describes the module rules that `pnpm check` enforces.

## Credits

Map data © OpenStreetMap contributors (ODbL). Third-party models, animations and textures, with their authors and
licences, are listed in [public/assets/ASSETS.md](public/assets/ASSETS.md). This is a non-commercial study project.
