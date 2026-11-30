# 01 — Foundations

This chapter covers what everything else stands on: the stack, how the program starts and puts the game together,
the frame loop that steps physics at a fixed rate and draws at any rate, the small game-agnostic kernel in
`src/shared/`, and the HUD and debug panel. It ends with a short summary of the module architecture; the full rules
live in [`docs/architecture.md`](../architecture.md) and are not repeated here.

If you are new to game programming, the section on the fixed timestep and interpolation is the one to read carefully:
every other chapter assumes it.

## How the foundations work

The browser loads `index.html`, which has one `<div id="app">` and loads `src/main.ts` as a module. `main.ts` imports
the bundled fonts, calls `startGame(host)` from `src/app/game.ts`, and turns any startup failure into a message on
the page.

`startGame` is the **composition root**: the one place that knows every module. It

1. creates the WebGPU renderer, scene and camera (`modules/rendering`), then the Rapier physics world
   (`shared/physics`);
2. reads the URL to choose a mode (city, `?pista` test track, `?bench` benchmark);
3. loads the city data, graphs, textures and models in parallel behind a loading overlay;
4. creates every module (car, player, traffic, pedestrians, damage and fire, sky, post-processing, HUD, debug panel)
   and wires the callbacks that cross modules;
5. renders one warm-up frame with culling off so every shader compiles behind the overlay;
6. starts the frame loop with `requestAnimationFrame`.

Each frame, the loop reads input once, steps physics zero or more times at a fixed 1/60 s, then syncs every visual
object to an interpolated pose, updates the camera and HUD, and renders.

```mermaid
flowchart TD
  main[main.ts] --> start[startGame]
  start --> R[createRenderer + createPhysicsWorld]
  R --> M{URL mode}
  M -- "?pista" --> T[test track colliders + scene<br/>car and player models]
  M -- city --> L[loading overlay<br/>Promise.all: city, traffic graph, walkway graph,<br/>textures, scenery, cars, player, crowd]
  L --> C[city colliders, scene, lamp posts,<br/>road index, graphs, attribution]
  C --> B{"?bench"}
  T --> W
  B --> W[create modules + wire callbacks]
  W --> WU[warm-up frame, culling off]
  WU --> RAF[requestAnimationFrame loop]
  start -. throws .-> F[main.ts: showFatalError]
```

---

## The stack

### three.js with the WebGPU renderer and TSL

**Decision.** Rendering uses three.js (`three@0.187.0`, imported from `three/webgpu` and `three/tsl`) with
`WebGPURenderer`. Every custom material and the whole post-processing chain are written in TSL, three's node-based
shading language, rather than raw GLSL or WGSL strings. There is no React layer; the code calls three.js directly.

**Why.** The v1 design spec makes WebGPU + TSL a constraint: "three.js `WebGPURenderer` with TSL for all custom
materials and post-processing. WebGL fallback is not required for v1." The target is current desktop Chrome. The
reasons behind the constraint, as far as the spec states them, are the visual goal (the spec puts "visuals as
realistic as a solo developer can get" next to physics as the two qualities that matter most) and access to the
modern three.js post-processing nodes the later stages rely on (TRAA, GTAO, SSGI, SSR; see
[03 — Rendering](03-rendering.md)). TSL composes with three's physical materials: a material can replace one input
(the colour, the roughness, the emissive) with a node graph and keep the rest of the lighting model, which suits the
procedural facades, ground and water.

The spec also weighed React Three Fiber and rejected it: "for a game with a fixed-step physics loop it adds a layer
the owner would have to learn on top of three.js". Plain three.js was judged clearer for learning.

**Alternatives considered.**
- *React Three Fiber* — rejected as above.
- *Google Photorealistic 3D Tiles* for the city — rejected in the spec: daylight is baked into the textures so night
  looks wrong, the single photogrammetry shell is poor for collision, and it needs a paid, rate-limited key. The city
  is generated from OpenStreetMap instead ([02 — City data pipeline](02-city-data-pipeline.md)).
- *WebGL renderer with GLSL* — not chosen; the spec simply requires the WebGPU path.

**Trade-offs / costs.**
- Chrome-first. Edge and Safari "should work but are not gated". The startup error message tells the player to use
  the latest Chrome for that reason.
- `three` is pinned to an exact version. TSL and the WebGPU renderer move quickly between releases, so upgrading is a
  deliberate task, not a routine bump (an inference from the exact pin; no upgrade policy is written down).
- Some code has to tolerate the renderer not being on a real WebGPU device. `gpuTimerFor` in
  `src/modules/rendering/renderer.ts` only creates the timestamp-query timer when the backend exposes a `GPUDevice`
  and the `timestamp-query` feature; otherwise the debug panel reads `-`.

**Where.** `src/modules/rendering/renderer.ts`, `package.json`.
(Constraints, Approaches considered).

### Rapier physics, compat build

**Decision.** Physics is Rapier 3D via `@dimforge/rapier3d-compat`. `createPhysicsWorld` awaits `RAPIER.init()`,
creates a world with gravity −9.81 m/s² on Y, and sets its timestep to 1/60 s. The car's wheels, tyres and drivetrain
are the project's own code on top of a Rapier rigid body, not Rapier's vehicle controller
([05 — Vehicle](05-vehicle.md)).

**Why.** Rapier is named in the spec's stack. The game leans on more than rigid bodies: ray and shape casts (wheel
contacts, the road index's street queries, the player's obstacle probes, the kerb-clear check), intersection tests,
interaction groups, debug wireframes (`world.debugRender()`) and contact events (car damage reads them from an
`EventQueue`). Rapier provides all of these from a WebAssembly core.

Why the *compat* package specifically is not recorded. The likely reason (inference): the compat build embeds its
WebAssembly binary in the JavaScript, so it works in Vite with no WASM plugin or asset configuration, at the price of
an asynchronous `init()` call before first use.

**Alternatives considered.** None recorded for the physics engine itself. For the car, Rapier's built-in vehicle
controller was rejected in the spec in favour of "four raycast wheels implemented in our own code".

**Trade-offs / costs.**
- `RAPIER.init()` makes world creation `async`, which is one reason `startGame` is `async` all the way down.
- The embedded binary makes the JavaScript bundle larger than the non-compat build would be (general property of
  the compat build).
- Rapier uses its own plain `{x, y, z}` vectors and quaternions, not three.js types. The shared kernel has a tiny
  vector helper for physics code (`shared/physics/vec3.ts`, below), and views copy Rapier poses into three.js objects
  when they sync.

**Where.** `src/shared/physics/physicsWorld.ts`, `src/shared/physics/collisionGroups.ts`.

### Vite

**Decision.** Vite is the dev server and bundler, with an almost empty config: `build.target: 'esnext'`.
The `dev` and `build` scripts each run `pnpm city:build` first, so the generated city in `public/city/` is always
current. (They chain it explicitly because pnpm, unlike npm, does not run `pre*` scripts.)

**Why.** Chosen in the spec ("Vite + TypeScript (strict), npm"). Vite serves TypeScript modules directly in
development, handles CSS imports (the HUD imports `hud.css`, `main.ts` imports the `@fontsource` CSS) and serves
`public/` as static files, which is where the city tiles and assets live. `esnext` is consistent with targeting only
browsers that have WebGPU (inference: anything that runs the game already supports modern JavaScript).

**Alternatives considered.** None recorded.

**Trade-offs / costs.** Every `dev` start runs the city build first, which adds a few seconds; the alternative,
committing generated tiles, was ruled out by the spec ("generated, not committed").

**Where.** `vite.config.ts`, `package.json` (`scripts`).

### pnpm

**Decision.** Dependencies are installed and scripts run with pnpm, pinned in `package.json`'s `packageManager` field,
with `pnpm-lock.yaml` as the lockfile. `pnpm-workspace.yaml` records the one install script the project has had to
rule on: `@swc/core` (dependency-cruiser's parser) is not allowed to run its postinstall.

**Why.** The project started on npm, as the v1 spec said. The owner switched it to pnpm on 2026-11-30, when the
repository went public. pnpm installs faster, keeps one content-addressed store shared between projects, and lays out
`node_modules` strictly, so code can only import what `package.json` declares.

**Alternatives considered.** npm (the original choice); Yarn or Bun were not discussed.

**Trade-offs / costs.** pnpm does not run `pre*`/`post*` scripts, so `dev` and `build` call the city build themselves.
Recent pnpm versions block dependency install scripts until each is approved or denied: `@swc/core`'s postinstall
only re-checks the native binding, which pnpm already installs as an optional platform package, so it is denied.

**Where.** `package.json` (`packageManager`, `scripts`), `pnpm-lock.yaml`, `pnpm-workspace.yaml`.

### TypeScript, strict, with exact pins

**Decision.** TypeScript with `"strict": true`, `moduleResolution: "bundler"`, `noEmit` (Vite does the transpiling;
`tsc` only checks types). `tsconfig.json` covers `src`, `tools` and `vite.config.ts`, and enables
`allowImportingTsExtensions`. Every dependency is pinned to an exact version with no `^` or `~`.

**Why.** Strictness is in the spec. The owner is learning, and strict null checks and literal types catch the class
of mistakes that otherwise surface as a black screen at runtime. Typecheck is also half of the quality gate: there
are no automated tests by the owner's choice, so `pnpm check` (typecheck, dependency rules, build) is what proves
a change is sound, alongside in-browser checks and `?bench` at the end of each stage.

The `tools/` scripts run directly under Node (`node tools/city/build.ts`), using Node's built-in TypeScript type
stripping; `package.json` declares `node >= 22.18` for that (commit `350cc7c`). Importing with `.ts` extensions is
what Node needs there, hence `allowImportingTsExtensions` (inference from the config plus the scripts).

Exact pins come from the first plan's global constraints ("Exact versions above, pinned without `^`/`~`").

**Alternatives considered.** None recorded.

**Trade-offs / costs.** Strict types around Rapier and three.js sometimes need explicit narrowing or non-null
assertions (for example `document.getElementById('app')!` in `main.ts`). Exact pins mean nothing updates by
accident, and also nothing updates unless someone does it.

**Where.** `tsconfig.json`, `package.json`.

### lil-gui for the debug panel

**Decision.** The debug panel is `lil-gui`, hidden by default and toggled with the backquote key.

**Why.** In the spec's stack. lil-gui binds controls straight to properties of plain objects: `folder.add(obj, key,
min, max, step)` reads and writes `obj[key]`. Because the game's tunables are plain config objects
(`defaultCarConfig`, `defaultTrafficConfig` and so on), the panel needs no extra state layer: moving a slider writes
the live value the simulation reads on its next step. The spec asked for "all tuning values in one config file,
editable live in the debug panel", and lil-gui fits that directly.

**Alternatives considered.** None recorded.

**Trade-offs / costs.** The panel is a developer tool, so its look is lil-gui's, not the game's art direction.
All its labels are English, like the rest of the game's text.

**Where.** `src/modules/debug/features/panel/debugPanel.ts`, `src/shared/debug/configFields.ts`.

### Fonts bundled locally

**Decision.** The two HUD fonts, Inter and Poiret One, come from `@fontsource` packages imported in `main.ts`, so
Vite bundles them. Nothing is fetched from a font CDN at runtime.

**Why.** The spec's art direction picked "an art-deco display face (Poiret One) for the street name and speed, Inter
for small text and the clock", both OFL, "bundled locally". The first plan made it a constraint: "no CDN requests at
runtime".

**Trade-offs / costs.** The font files ship in the build instead of coming from a shared CDN cache.

**Where.** `src/main.ts`, `src/modules/hud/hud.css`.

---

## Composing the game

### One composition root: `app/game.ts`

**Decision.** `src/app/game.ts` exports one function, `startGame`, that loads everything, creates every module,
wires them together and runs the loop. `src/app/debugControls.ts` assembles the debug panel from each module's
controls. Nothing imports `app/`.

**Why.** From the modular-monolith plan: `app/` is "composition root: load, create modules, frame loop, on-foot ↔
driving control routing", and the plan's review focus required that `app/game.ts` "shrink to loading, creation, the
frame loop and control routing", with gameplay behaviour moved into module slices. Keeping all creation in one
function makes the dependency graph visible in one file: every module receives what it needs as arguments (the
world, the scene, the car list, callbacks), never by importing a sibling's singleton.

**Alternatives considered.** Before the restructure the same file (`src/game.ts`) also held enter/exit logic,
respawn, the car reset, the benchmark placement and the launch-car action; those moved out into slices
(commit `5f0693c`).

**Trade-offs / costs.**
- `game.ts` is still the longest file in `app/`, because the call order of every per-step and per-frame update lives
  there by design (see *The frame loop*).
- A few rules that touch several modules still live in it. The clearest one is `replaceOwnWreck`, which swaps the
  player's wrecked car for a repaired one at the kerb once neither spot is on screen and the kerb is clear (a Rapier
  `intersectionsWithShape` test against car colliders). The blast reaction (`carFire.onBlast`: eject from the car,
  health, knockback, pedestrians) and the crash-to-health link (`carDamage.onCrash`) are also wired as callbacks here.
- Long-lived `let` variables that are `null` in `?pista` mode (`roadIndex`, `cityScene`, `traffic`, …) mean many
  call sites use optional chaining. The null *is* the mode switch: passing `roadIndex = null` to the player and car
  disables water and road-based respawn, for example.

**Where.** `src/app/game.ts`, `src/app/debugControls.ts`.

### Control routing: the `Control` object and `PlayerMode`

**Decision.** `app/game.ts` owns two pieces of state: `mode` (`'foot' | 'entering' | 'car' | 'exiting'`) and
`current` (the car the player is in or about to be in). It exposes them to the player module through a `Control`
object with getters and transition methods: `beginEntering`, `enterCar`, `beginExiting`, `exitCar`, `releaseCar`.
Each transition also does the app-level side effects: showing or hiding the player model and switching the chase
camera between car and foot framing.

```mermaid
stateDiagram-v2
  foot --> entering: beginEntering(car)
  entering --> car: enterCar
  car --> exiting: beginExiting
  exiting --> foot: exitCar
  foot --> foot: releaseCar (current = own car)
```

**Why.** Getting in and out of a car is the player's decision, so its logic lives in `player/features/enterExitCar`
(the architecture doc uses this exact example). But the consequences reach things the player module does not own:
the camera, which car the loop steps, whether the player's body is simulated. Rule 4 forbids modules importing
`app/`, so instead of the slice reaching up, `app` passes down an interface (`Control`, a type the player module
defines) and keeps the state itself. The frame loop then branches on `mode` to decide what to step.

**Alternatives considered.** Not recorded beyond the architecture rules that rule out a module importing `app/`.

**Trade-offs / costs.** The state machine is spread between the slice (which decides *when*) and `app` (which owns
*what changes*). Reading one without the other gives half the picture.

**Where.** `src/app/game.ts` (`control`), `src/modules/player/features/enterExitCar/`, [06 — Player](06-player.md).

### Startup, loading and the loading overlay

**Decision.** Startup runs in this order:

1. `loadQuality()` reads the remembered quality preset from `localStorage`, so the renderer starts at the right
   pixel-ratio cap.
2. `createRenderer` (awaits `renderer.init()`, which acquires the GPU device).
3. `createPhysicsWorld` (awaits `RAPIER.init()`).
4. Car models and the player model start loading *before* the mode branch, so both modes share the promises and the
   downloads overlap whatever else loads.
5. In city mode, a loading overlay (`createLoadingOverlay`, text `LOADING_TEXT`) goes up, and one `Promise.all`
   waits for the city tiles with the traffic and walkway graphs, the scenery textures, the scenery models, the car
   models, the player model and the crowd models.
6. Colliders, the city scene, lamp posts, street lights, the road index, both graphs and the OSM attribution are built
   from the results.
7. All modules are created, the warm-up frame renders, and the overlay is removed in a `finally`.

The overlay shows a percentage only after `LOADING_PROGRESS_DELAY_MS`. The percentage averages two progress sources:
scenery textures (`loadSceneryAssets`'s callback) and car models (`loadCarModels`'s callback).

**Why.** Parallel loading is about time: the city data, textures and models are independent downloads and decodes.
The overlay was added when city loading became visible (commit `350cc7c`: show a loading message while the tiles
load and the scene builds). Texture and model loading were later put behind it, together with the warm-up
frame, so that "nothing stalls the first time it comes into view" (comment in `game.ts`).

Why the percentage waits before appearing is not recorded; the likely reason (inference) is that a fast load should
not flash a number that is gone a moment later.

**Alternatives considered.** Streaming tiles in around the player was left open by the spec ("how many tiles are
loaded around the car" was left to the builder); the current code loads the whole area up front. See
[02](02-city-data-pipeline.md) and [04](04-performance.md).

**Trade-offs / costs.** The player waits for everything before the first frame. The test track (`?pista`) gets no
overlay at all, since it only waits for the car and player models.

**Where.** `src/app/game.ts` (`startGame`, `loadCityAndGraphs`), `src/modules/hud/loading.ts`.

### The warm-up frame

**Decision.** Before the loop starts, `startGame` sets `frustumCulled = false` on every object in the scene, turns on
palm and detail shadows, makes every car show all its levels of detail, calls `advanceFrame` once, and then restores
all of it in a `finally` (which also removes the loading overlay).

**Why.** WebGPU compiles a render pipeline the first time a material/geometry combination is drawn, and uploads a
texture the first time it is sampled. Without the warm-up, the first time the camera turns toward a new kind of
object the game hitches. One frame with nothing culled forces every pipeline and upload while the overlay hides it.
Shadows are forced on so that switching to a preset that enables them later does not compile shadow pipelines
mid-play, and every car level of detail is shown so that a level swap never compiles either (comments in `game.ts`).

**Trade-offs / costs.** That one frame is very expensive (the whole city, every shadow caster, every car level), so
the overlay stays up a moment longer. Anything created *after* the warm-up (a pipeline variant that only appears on a
later state change) can still compile mid-play. More in [04 — Performance](04-performance.md).

**Where.** End of `startGame` in `src/app/game.ts`.

### Error handling

**Decision.** There are three layers:

- **Startup.** `main.ts` catches a rejected `startGame`. A `CityLoadError` shows "The city could not be loaded.
  Reload the page."; anything else shows "3D graphics could not start. Use a recent version of Chrome." In city
  mode every non-city load (textures, scenery, cars, player, crowd, graphs) is wrapped
  with `asCityLoadError`, so any asset failure counts as "could not load the city". If the scene build throws, the
  overlay is removed before rethrowing.
- **Per frame.** `frame` wraps `advanceFrame` in `try/catch`. An exception shows "The game hit an error. Reload the
  page." and *stops scheduling frames*.
- **Display.** `showFatalError` (in `modules/hud`) logs the error to the console and replaces the whole page body
  with the message.

**Why.** Commit `a8929c7`: "A runtime error in the frame loop is logged and shown instead of freezing." Without the
catch, an exception inside a `requestAnimationFrame` callback stops the loop silently (the next frame is never
requested) and the last image stays frozen on screen, which looks like a hang. A separate city error type came from
commit `e6101b6` ("a clear city load error"), so a missing `public/city/` build reads as a data problem rather than a
graphics one.

**Alternatives considered.** Continuing after a frame error was not chosen: a half-updated simulation after an
exception is in an unknown state.

**Trade-offs / costs.** One bad frame ends the session; there is no recovery. In `?pista` mode, model load failures
are not wrapped as `CityLoadError`, so they would show the "use the latest Chrome" message, which is misleading for
a missing file.

**Where.** `src/main.ts`, `src/app/game.ts` (`asCityLoadError`, `frame`), `src/modules/hud/fatalError.ts`,
`src/modules/city/model/cityData.ts` (`CityLoadError`).

### URL modes: city, `?pista`, `?bench`

**Decision.** The URL picks one of three setups, read once with `URLSearchParams`:

| | City (default) | `?pista` | `?bench` (with city) |
|---|---|---|---|
| World | OSM city, water, lamp posts | flat test track (`createTestTrackScene`) | OSM city |
| Start | on foot beside your parked car | on foot beside the car at `TRACK_SPAWN` | in the car at the benchmark start |
| Traffic, pedestrians | yes | no | no |
| Water level, road respawn | yes | no (`roadIndex` and water level `null`) | yes |
| Physics | stepped | stepped | not stepped; the car is placed along the route |
| Input | read | read | ignored (`NEUTRAL_INPUT`) |
| Clock | runs | runs | held at the bench hour, released at the end |
| Car damage | on | on | off (`createCarDamage(…, !bench)`) |

`?bench` with `?pista`, or a city where no benchmark route can be built, shows a short notice
(`showBenchmarkNeedsCity`).

**Why.** `?pista` came from stage 3 (commit `98e538d`: "keep test track behind ?pista"): the flat track with a
braking straight, skid pad and slalom was where the car was tuned in stages 1–2, and keeping it lets car feel be
checked without the city's cost and distractions. `?bench` came from the performance stage: a repeatable drive that
removes every source of run-to-run variation it can (input, physics, traffic, time of day, damage) so frame times are
comparable between runs. Details in [04 — Performance](04-performance.md).

**Trade-offs / costs.** Mode checks are spread across `startGame` as `params.has(...)`, `bench ?`, and null checks on
city objects, rather than one mode object. Adding a fourth mode would touch many lines.

**Where.** `src/app/game.ts`, `src/modules/debug/features/benchmarkDrive/`, `src/modules/city/features/testTrack/`.

---

## The frame loop

### Concept: why a fixed timestep

A browser calls `requestAnimationFrame` at the display's refresh rate when it can, and slower when the frame is too
heavy. If physics advanced by "however long the last frame took", the simulation would change with frame rate: a
stiff suspension spring that is stable at 1/60 s can explode at 1/20 s, and tyre forces integrated over long steps
behave differently from short ones. A car tuned at 120 Hz would handle differently at 40 Hz.

A **fixed timestep** solves this. Real time goes into an **accumulator**; physics steps by a constant `dt` as many
whole times as the accumulator holds; the remainder carries over to the next frame. The simulation always sees the
same `dt`, so it behaves the same on any machine.

That leaves a visual problem: at 144 Hz most frames run zero physics steps, and at 50 Hz some frames run two. Drawing
the raw physics pose would stutter. So each frame **interpolates**: it remembers the pose before the last step
(a *snapshot*) and draws a blend between that and the current pose, weighted by how far the accumulator is into the
next step (`alpha`). This is the pattern popularised by Glenn Fiedler's "Fix Your Timestep!".

```
real time ─────────────────────────────────────────────▶
physics   |  step  |  step  |  step  |  step  |
             ▲prev    ▲curr      accumulator
                         └────alpha────┘
render pose = lerp(prev, curr, alpha)
```

The cost is latency: what is drawn is always between the previous and the current physics state, so the picture
lags the simulation by up to one step (1/60 s).

### Decision: 60 Hz fixed step with an accumulator, a step cap and interpolation

**Decision.** `createFixedStepper(stepSeconds = 1/60, maxSteps = 5)` returns `advance(dt)`, which adds `dt` to an
accumulator and returns `{ steps, alpha }`:

- `steps` is how many whole steps fit (with a tiny `EPSILON` so that two half-steps of floating-point time add up to
  one step).
- If more than `maxSteps` steps are owed, it runs `maxSteps`, **throws the rest of the accumulator away**, and
  returns `alpha = 0`.
- Otherwise `alpha = accumulator / stepSeconds`, the fraction of the next step already elapsed.
- Non-finite or negative `dt` counts as zero.

One constant, `PHYSICS_STEP_SECONDS` in `src/shared/physics/physicsWorld.ts`, is the step length for everything: the
Rapier world's `timestep`, the stepper the app creates, and the `dt` of every per-step update.

Before calling the stepper, the frame clamps its own `dt` to `MAX_FRAME_SECONDS`, and the very first frame uses
`dt = 0`.

**Why.** The spec: "Physics runs at a fixed 60 Hz in an accumulator loop, decoupled from rendering; rendering
interpolates between the last two physics states." The step cap came from the first plan's review focus: after a
frame-time spike (a hidden tab coming back, a debugger pause) "the car must not teleport or explode — stepper caps at
5 substeps and drops the remainder". Without the cap, a long pause would owe hundreds of steps; running them would
take longer than a frame, owe even more next frame, and spiral (the "spiral of death"). Dropping the excess means the
game runs slower than real time for a moment instead of freezing.

**Alternatives considered.**
- *Variable timestep* — rejected by the spec's requirement that the car feel the same everywhere.
- *Rendering the latest physics state without interpolation* — implied rejected by the spec's "rendering
  interpolates".
- *Extrapolating forward from the current state* (no lag) — not considered in the records; it trades lag for
  overshoot when things collide.

**Trade-offs / costs.**
- Up to one step of visual lag, as above.
- Below `60 / maxSteps` frames per second (12 FPS), simulated time runs slower than wall time.
- Two clamps exist with different purposes. `MAX_FRAME_SECONDS` limits the `dt` given to everything that uses real
  frame time directly (the game clock, the death fade, camera smoothing, animation playback). The stepper's
  `maxSteps` is the one that actually bounds physics, and it is tighter (five steps is about 83 ms, well under the
  frame clamp).
- The step length used to be written in three places (the stepper's default argument, the app and the Rapier world),
  with nothing keeping them equal. It now lives in one shared constant and the stepper takes it as a required
  argument, so a different step can only be set in one place.

**Where.** `src/shared/time/fixedStepper.ts`, `src/app/game.ts` (`advanceFrame`, `MAX_FRAME_SECONDS`),
`PHYSICS_STEP_SECONDS` in `src/shared/physics/physicsWorld.ts`.

### Decision: snapshots captured before each step, interpolated in each view

**Decision.** A snapshot is a `{ position: Vector3, quaternion: Quaternion }` copied from a Rapier body. Each
simulated thing captures its snapshot *immediately before* its own step:

- the player's car (or a taken traffic car, role `'player'`): `captureSnapshot(current)` then `vehicle.step` inside
  the step loop;
- the on-foot player: `playerSnapshot.capture()` before `player.step` (and also while entering or exiting, when the
  boarding animation moves the body);
- traffic cars and pedestrians: captured inside `traffic.step` and `pedestrians.step` for the bodies they own.

After the steps, each view's `sync(…, alpha)` sets its three.js root to `lerp(snapshot.position, body.translation,
alpha)` and `slerp` for rotation (`vehicleView.ts`; `playerView`, traffic and pedestrians do the same with their own
snapshots). Teleports (car reset, respawn, wreck replacement, benchmark placement) capture a fresh snapshot right
after moving the body, so the next frame does not interpolate across the jump.

**Why.** Interpolation needs the previous state. Capturing it per object right before that object's step means
"previous" is always exactly one step old, even when a frame runs several steps (only the last step's starting pose
matters for drawing). The teleport rule follows from the same logic: without a fresh snapshot, one frame would draw
the car half-way between where it was and where it was put.

**Trade-offs / costs.** Every system that owns a body has to remember both the capture and the teleport rule.
Forgetting the capture after a teleport shows as a one-frame streak, and under TRAA it can smear (camera cuts also
call `post.resetHistory()` via `cameraCut.snap()` for that reason; see [03](03-rendering.md)).

**Where.** `src/modules/vehicle/model/snapshot.ts`, `src/modules/vehicle/model/vehicleView.ts`,
`src/modules/player/model/playerSnapshot.ts`, `src/modules/traffic/traffic.ts`, `src/modules/pedestrians/pedestrians.ts`.

### Decision: input read once per frame, fed to every step

**Decision.** `input.read()` is called once per frame. The same `InputFrame` drives every physics step of that frame.
During the benchmark or while the death fade plays, the loop uses `NEUTRAL_INPUT` instead.

**Why.** Input is sampled from keyboard state and the Gamepad API, both of which change only between browser
frames, so reading inside the step loop would return the same values anyway. Reading once also gives one place to
substitute neutral input. Edge-triggered actions (R to reset, F to enter or exit) compare against the previous
frame's value (`resetHeld` in `game.ts`, `interactHeld` in `enterExitCar`) so holding a key does not repeat the
action.

**Trade-offs / costs.** A key pressed and released between two frames is missed. At game frame rates that is not
noticeable for held controls, and resets and interactions are held long enough in practice.

**Where.** `src/app/game.ts`, `src/shared/input/input.ts`.

### Decision: the call order is fixed and lives in `app/game.ts`

**Decision.** `advanceFrame(now)` runs in this order (simplified):

1. **Frame setup**: reset renderer counters, compute and clamp `dt`, read the fresh GPU time, take a benchmark sample.
2. **Pre-step logic**: death fade, read input, enter/exit update, reset/respawn on the R edge, debug launch-car
   handbrake release.
3. **Clock and stepper**: `clock.advance(dt)`, then `stepper.advance(dt)` for `steps` and `alpha`.
4. **Each physics step** (skipped in `?bench`, which places the car instead):
   1. player health regeneration;
   2. snapshot + step the player's car, if the player controls one;
   3. on foot: snapshot, car-hits-person impacts, then the player controller step (using the camera's yaw for
      camera-relative movement);
   4. enter/exit step;
   5. build the obstacle list (the player on foot, pedestrians in the road) → `traffic.step` → collect burning cars
      as threats → `pedestrians.step`;
   6. lamp posts break on impact;
   7. `carDamage.beforeStep` → `world.step(carDamage.events)` → `carDamage.afterStep`;
   8. `carFire.step`;
   9. telemetry.
5. **Post-step checks**: a sunk car resets, a fallen player respawns, the player's body follows the car while
   driving.
6. **GPU span opens**: `gpuTimer.begin()`, then `sky.update(clock)` (its environment bakes are GPU work).
7. **Views**: sync the driven car and its lights, the player view, the city's viewer-dependent parts, traffic, fire
   and pedestrian views, all with `alpha`.
8. **World around the viewer**: place name, street lights, chase camera, traffic and pedestrian spawn rings,
   own-wreck replacement, lamp post sync and restore.
9. **HUD**, then `post.update(sky.state)` and `post.render()`.
10. **GPU span closes**, then the debug panel reads the frame and GPU times.

**Why.** Each adjacency encodes a dependency:

- A snapshot must come *before* its body's step, or interpolation blends the wrong two states.
- `carImpact` runs before `player.step` so a car hit changes the player's velocity before the controller integrates
  it.
- Traffic needs this step's obstacles before it decides to brake; pedestrians need traffic's signal state and the
  current threats.
- `carDamage.beforeStep` records each car's velocity, `world.step` fills the contact `EventQueue`, and
  `carDamage.afterStep` compares velocities and reads the events. Damage is detected from the velocity jump plus
  Rapier contact events, so the three calls must bracket the world step exactly.
- The views sync after all stepping, and the camera updates after the views, because it follows the *interpolated*
  root (`followed.position`), not the physics body. Following the raw body would reintroduce the stutter that
  interpolation removes.
- Spawn rings and the wreck replacement need the camera's new pose for their frustum tests.
- The GPU span opens after physics so physics CPU time is not counted as GPU time (commit `7341049`: "GPU span
  excludes physics").
- `renderer.info.autoReset` is off and the loop resets the counters itself at the start of the frame, so the debug
  panel can read draw calls *after* the frame instead of seeing zeros (comment in `game.ts`).

The modular-monolith plan made the order a hard rule: "The fixed-step order in today's `advanceFrame` is preserved
exactly, so physics results don't drift", and "Any reordering of the per-step calls in the loop is a defect." The
architecture doc repeats it: a new module's per-step update gets a call in `app/game.ts`, "in the right place".

**Alternatives considered.** An entity/system scheduler, or modules registering their own update callbacks, would
remove the long hand-written sequence. Neither is recorded as considered; the explicit order matches the spec's "no
clever abstractions a beginner can't follow", and keeps the order readable top to bottom in one function.

**Trade-offs / costs.** `advanceFrame` is long and grows with every module. The order is only documented by the code
itself and the reasoning above; a careless reorder compiles and runs, and only shows as subtly different behaviour.

**Where.** `src/app/game.ts` (`advanceFrame`), [`docs/architecture.md`](../architecture.md) ("Call order").

---

## The shared kernel (`src/shared/`)

**Decision.** `src/shared/` holds code that knows nothing about the game's modules: rule 5 forbids it to import from
`modules/` or `app/`, and dependency-cruiser enforces it. Its folders are by technical concern: `physics`, `input`,
`time`, `health`, `render`, `theme`, `debug`.

**Why.** From the modular-monolith plan: a "game-agnostic kernel: time, input, base physics, theme". These are the
pieces many modules need and none owns. Putting them at the bottom of the dependency graph lets any module use them
without creating a cycle between modules. The bar for adding code here is that "any game could reuse" it
(architecture doc).

**Trade-offs / costs.** "Game-agnostic" is a judgement call. A few files carry this game's specifics (the palette's
colour names, the collision group list) and sit here because several modules need them and the alternative would be
a module dependency in the wrong direction.

### Physics: collision groups

**Decision.** Rapier filters contacts with 32-bit *interaction groups*: the top 16 bits say which groups a collider
**belongs to**, the bottom 16 which groups it **collides with**. Two colliders touch only if each one's membership is
in the other's filter. `collisionGroups.ts` defines the bits (`GROUP_WORLD`, `GROUP_CAR`, a private player bit,
`GROUP_PEDESTRIAN`), packs them with `interactionGroups(membership, filter)` (the `>>> 0` keeps the result unsigned),
and exports one preset per kind of body:

| Preset | Belongs to | Collides with |
|---|---|---|
| `WORLD_COLLISION_GROUPS` | world | everything |
| `CAR_COLLISION_GROUPS` | car | world, cars |
| `PLAYER_COLLISION_GROUPS` | player | world, cars, pedestrians |
| `PEDESTRIAN_COLLISION_GROUPS` | pedestrian | player |

`queryGroups(filter)` builds groups for ray and shape casts: member of everything, filtered to what the query wants
to hit (for example `queryGroups(GROUP_WORLD)` for ground probes, `queryGroups(GROUP_CAR)` for the kerb-clear test).

**Why.** Because both sides must agree, the table has consequences worth reading slowly:

- **Car and player do not collide physically**: the player's filter includes cars, but the car's filter does not
  include the player. The player controller sweeps against cars itself (its obstacle queries use
  `GROUP_WORLD | GROUP_CAR`), and car-hits-person is handled in code by `carImpact`, which applies a knock and damage
  from the closing speed. The player's body is kinematic (moved by its controller, not by forces), so a physical
  contact could not push it anyway; being hit is a designed reaction rather than a physics accident.
- **Cars pass through pedestrians physically** for the same reason; knockdown is detected and animated by the
  pedestrian module ([08](08-pedestrians.md)).
- **Pedestrians only collide with the player**, so the player cannot walk through people, while crowds never cost
  contact pairs against the city or each other.
- The world collides with everything, so static geometry needs no special case.

Keeping the bits in one shared file means every module agrees on what each bit means.

**Trade-offs / costs.** The file is game-specific in content (it names this game's body kinds), which stretches
"game-agnostic". The player bit is private because only the presets need it.

**Where.** `src/shared/physics/collisionGroups.ts`; users include `modules/vehicle/model/vehicle.ts`,
`modules/player/model/player.ts`, `modules/pedestrians/model/pedestrian.ts`, `modules/city/features/colliders/`.

### Physics: the world and `vec3`

**Decision.** `createPhysicsWorld` (described above) is the only place a Rapier world is made. `vec3.ts` is a handful
of pure functions (`add`, `scale`, `dot`, `cross`, `normalize`, `rotate`) over a plain `{x, y, z}` interface;
`rotate` turns a vector by a Rapier quaternion with the two-cross-product formula.

**Why.** Physics code (the car's suspension and tyres, buoyancy, damage) works on Rapier's plain vectors. Converting
to three.js `Vector3` and back in every calculation would allocate and mix the render library into the physics math.
`vec3.ts` moved here from the old `vehicle/` folder when the plan made it part of "base physics" in the kernel.

**Trade-offs / costs.** These helpers return new objects, so they allocate. The code uses them in per-car physics
where the counts are small; hot loops over many bodies avoid them.

**Where.** `src/shared/physics/physicsWorld.ts`, `src/shared/physics/vec3.ts`.

### Input

**Decision.** `createInputSource(window)` returns `read(): InputFrame`, where an `InputFrame` holds both a
`DriverInput` (throttle, brake, steer, handbrake, interact, reset, plus an `analogSteer` flag) and a `FootInput`
(move X/Z, sprint, jump, interact, reset). The loop picks the half that matches the mode. Internally:

- **Keyboard** state is a `Set` of held `KeyboardEvent.code` values. Codes name physical keys, so WASD sits in the
  same place on any layout.
- **Gamepad** state is polled from `navigator.getGamepads()` each read. `activeGamepad` prefers a pad with the
  `'standard'` mapping, so button indices mean the same thing on every controller. Sticks and triggers pass through
  rescaled deadzones (`applyDeadzone` maps the range past the deadzone back to 0–1, so there is no jump at its edge,
  and treats non-finite axes as zero).
- **Merging**: analog values take the larger of keyboard and pad; steering and movement take whichever source has the
  larger magnitude; buttons are OR-ed. `analogSteer` records whether the pad won, so the car can skip the steering
  smoothing it applies to digital keys.
- Arrow keys and Space call `preventDefault()` so the page never scrolls.
- Key presses aimed at an input, select, textarea or editable element are ignored (`isEditableTarget`), so typing in
  the debug panel does not drive the car. Releases are always honoured, so a key held while clicking into the panel
  does not stay stuck.
- Window `blur` and the tab becoming hidden clear all held keys.
- `PARKED_INPUT` (handbrake on, nothing else) and `NEUTRAL_INPUT` (everything off) are shared constants: the first for
  cars nobody drives, the second for the benchmark and the death fade.

**Why.** The spec asked for keyboard and gamepad with triggers for throttle and brake. The specific guards come from
review: stuck keys after alt-tab was a review-focus item in the first plan ("window blur or hidden tab clears all held
keys, so throttle is never stuck on"); commit `ce28ce5` ignored non-finite gamepad axes; commit `a8929c7` added the
editable-target guard, the trigger deadzone, the standard-mapping preference and analog steering bypassing keyboard
smoothing. Both input halves are always produced so mode switches need no input re-plumbing.

**Alternatives considered.** Event-driven input (actions fired from listeners) was not recorded as considered; polling
fits the fixed-step loop, which wants the state at the frame boundary.

**Trade-offs / costs.** Bindings are hard-coded in `input.ts`; there is no remapping. The camera reads the right stick
directly through `activeGamepad`, outside `InputFrame`.

**Where.** `src/shared/input/input.ts`, `src/shared/input/gamepad.ts`, the Controls table in `README.md`.

### Time: the game clock and time uniforms

**Decision.** `createGameClock` keeps `hour` (0–24, wrapped), `dayOfYear` and `timeScale`. `advance(realSeconds)`
moves the hour at `24 / (realMinutesPerDay × 60)` game hours per real second, times `timeScale`. The defaults (start
hour, spring day of year, minutes per day) are arguments of `createGameClock`. `timeUniforms.ts` holds two TSL
uniforms, `gameHour` and `nightFactor`, as module-level singletons.

**Why.** The spec: "A game clock drives everything", "One in-game day = 48 real minutes by default", sun position
from a real solar calculation on "a configurable date (default: a date in spring)". The clock is a plain object, so
the debug panel binds to it directly and the benchmark holds it by setting the hour and `timeScale = 0`. The clock
advances with the clamped frame `dt`, not with physics steps, since lighting has no need for fixed steps.

The uniforms are GPU-side values that many materials read: facades (windows switching on at night), ground light
pools, water, markings, street lights, lamp posts, car lights. The sky writes them once a frame. A single shared
uniform node means one CPU write updates every material that uses it. Why they sit in `shared/` rather than in
`environment/` is not recorded; the plan moved them from `render/timeUniforms` into `shared/time`. Likely reason
(inference): if they lived in `environment`, every module with a night-aware material would depend on `environment`
just for two numbers, and the sky's module would become a hub.

**Trade-offs / costs.** Global mutable uniforms are implicit coupling: any module can read them, and the writer is
only found by searching.

**Where.** `src/shared/time/gameClock.ts`, `src/shared/time/timeUniforms.ts`, `src/modules/environment/sky.ts`.

### Health

**Decision.** `createHealth(cfg)` is a small health model: `value`, `alive`, `hurt`, `refill`, and `step(dt)`, which
regenerates at `regenRate` after `regenDelay` seconds without damage (and never once dead). `impactDamage(speed,
curve, max)` maps a speed to damage with a power curve between a harmless speed and a lethal speed; `blastDamage`
gives full damage inside a lethal radius, falling linearly to zero at a harm radius.

**Why.** Player and pedestrians both take car-hit and blast damage from the same kinds of events, with different
tuning. The curves are generic (speed in, damage out), so they sit in the kernel and each module supplies its own
`ImpactCurve` and radii from its config. The player wraps `createHealth` with immunity during death
(`createPlayerHealth`); pedestrians do not regenerate and use only the damage curves.

**Trade-offs / costs.** None of note; it is deliberately tiny.

**Where.** `src/shared/health/health.ts`, `src/modules/player/features/health/`, `src/modules/pedestrians/features/knockdown/`.

### Render helpers

**Decision.** Two small helpers:

- `createViewFrustum()` wraps a three.js `Frustum` with `update(camera)` and `sees(x, y, z, radius)`, a sphere test.
  Traffic and pedestrian spawning, lamp post restoring and the own-wreck replacement all ask "is this point on
  screen?" with it, to spawn, despawn and swap things only out of view.
- `excludeFromScreenSpaceReflections(material)` / `receivesScreenSpaceReflections(material)` set and read a flag in
  `material.userData`. The water opts out (it has its own planar reflection) and the post-processing SSR pass reads
  the flag.

**Why.** The frustum check was duplicated before commit `525381b` ("shared frustum check"). The SSR flag is a
dependency-direction device: the city's water material must tell the rendering module something, but neither module
should import the other for one boolean. A flag on the material, defined in the kernel, lets both depend only
downward.

**Trade-offs / costs.** The flag is a string key in `userData`, invisible to the type system.

**Where.** `src/shared/render/viewFrustum.ts`, `src/shared/render/screenSpaceReflections.ts`,
`src/modules/rendering/postProcessing.ts`.

### Theme: the palette

**Decision.** `palette.ts` is one `as const` object of named hex colours: the art-direction tokens (cream, blush,
mint, sunset orange, coral, violet, glass), plus scene colours (sky and fog keys, ocean, lights, signals, smoke and
fire, the traffic body colours). Code refers to `palette.coral`, never to a literal hex.

**Why.** The spec: palette tokens "defined once in code and reused by HUD and debug overlay". Commit `87e17cc` made the
HUD palette-driven: the HUD's CSS uses custom properties (`--hud-cream`, `--hud-sunset`, …) that the TypeScript sets
from `palette` when it creates each panel, so CSS and 3D share one source.

**Trade-offs / costs.** The palette mixes UI tokens with world colours. It has grown into the place for every named
colour in the game, which makes it long but means a colour is never defined twice.

**Where.** `src/shared/theme/palette.ts`, `src/modules/hud/hud.ts`.

### Debug: config fields

**Decision.** `addConfigFields(folder, target, defaults, path?, sourceOnly?)` walks a config object and adds a
lil-gui control for every field: a slider for numbers, a checkbox for booleans, and a subfolder for nested objects and
arrays. Slider ranges come from the *default* value: from a quarter to three times it, with a step two orders of
magnitude below its size (`sliderRange`). Paths listed in `sourceOnly` are skipped, and `addSourceOnlyNote` shows
them read-only in a closed "Edit in <file>" folder.

Callers pass the live config as `target` and a `structuredClone` of it as `defaults`, taken when the panel is built.

**Why.** The spec wanted every tuning value live in the panel. Generating controls from the config's shape means a
new field appears in the panel without panel code. Ranges anchored to the clone stay stable while you drag (a range
computed from the live value would move under the slider). The source-only list came from commit `a8929c7`: geometry
values that cannot change at runtime without rebuilding colliders "sit read-only under 'Edit in carConfig.ts'", so
the panel never offers an edit that silently does nothing.

**Trade-offs / costs.** Config objects are mutable singletons: the panel edits `defaultTrafficConfig` itself, which is
why "mass edits reach every car" (commit `71e07ae`), and why a "default" in this codebase is really the live value.
A ¼×–3× range cannot reach zero or flip sign, and a field whose default is zero gets a generic 0–1 range.

**Where.** `src/shared/debug/configFields.ts`; callers in each module's `features/debug/` or `*Debug.ts`.

---

## The HUD

**Decision.** The HUD is HTML and CSS over the canvas, not drawn in WebGL. `modules/hud` is a flat module:

- `createHud` builds one glass panel (place name, speed in km/h, gear, clock, health bar) and a separate hint panel
  for prompts such as getting into a car. `update(state)` takes a plain `HudState` and runs at most every
  `UPDATE_INTERVAL_MS`; the place and hint text are written only when they change. The health bar is a fill scaled
  with a CSS `transform`, hidden when health is `null` (the benchmark).
- `createPlaceName(roadIndex)` names the nearest named road within a radius, re-queried every `PLACE_INTERVAL_MS`,
  falling back to "SOUTH BEACH", or "PISTA DE TESTES" on the track.
- `createAttribution` shows the OSM credit from the city manifest.
- `createLoadingOverlay` is the loading screen, reused with a `'report'` modifier for the benchmark's result.
- `showFatalError` is the error screen.
- `hudFormat.ts` holds the formatting (km/h, `HH:MM`, gear label with `R` for reverse and a dash when on foot).

The panels have `pointer-events: none` so mouse drags reach the canvas for camera orbit.

**Why.**
- *DOM rather than WebGL*: crisp text at any pixel ratio, CSS for the art-directed look (glass background with
  `color-mix`, the sunset gradient accent, the two fonts), and no cost in the render pipeline. The spec's HUD is
  minimal ("a minimal speedometer and clock" in v1), which DOM handles easily.
- *Throttled updates*: writing DOM text every frame forces style and layout work for numbers no one can read at 60 Hz.
- *Look*: chosen by the owner from mockups (spec, Art direction): "dark translucent glass panels with a thin
  sunset-gradient accent (orange → coral → violet)", Poiret One for street name and speed, Inter for the rest.
- *English copy*: player-facing strings ("Gear", "Health") are English, since the repository is public; street names
  stay as in OSM. (The game was first written with Brazilian Portuguese UI text for its owner.)
- *Attribution*: OpenStreetMap's ODbL requires "© OpenStreetMap contributors" on screen (spec, Constraints).

**Alternatives considered.** None recorded beyond the mockup choice of style.

**Trade-offs / costs.** The HUD reads at a tenth of a second's resolution. The `hud` module depends on `city` for the
`RoadIndex` type, so it sits above `city` in the dependency direction.

**Where.** `src/modules/hud/`.

---

## The debug panel

**Decision.** The panel is split by ownership:

- `modules/debug/features/panel` is the shell: `createDebugPanel` makes the hidden `GUI` (title "Debug (`)"), the
  Backquote toggle (ignored in editable fields and on key repeat), and the **Time** folder (hour, time scale, day of
  year, a read-only sun elevation). `addRenderControls` adds the **Render** folder: FPS, frame time and GPU time
  (smoothed with an exponential moving average), draw calls, the quality preset select, toggles for each effect, the
  indirect-lighting tunables, shadow map size, water reflections and a collider wireframe drawn from
  `world.debugRender()`.
- Every other folder belongs to the module that owns the values. Modules export `addDebugControls(gui, …)` (vehicle
  exports several: car, damage, fire, telemetry), and `app/debugControls.ts` calls them in a fixed order, nesting
  damage under the car folder and fire under damage.
- `modules/debug` also holds two debug *features* that are not panel folders: `benchmarkDrive` (`?bench`) and
  `launchCar`, a test action that shoves the nearest car at the player on foot and releases its handbrake for a
  moment.

`createDebugControls` returns one `update(frameMs, gpuMs)` that the loop calls last in the frame; it refreshes the
readouts of each folder that has them.

**Why.** The spec listed the panel's contents (time of day, car tuning, assists, quality, FPS, collider wireframes).
The split came from the modular-monolith restructure (commit `a365de8`, "debug controls live with their modules"):
controls live next to the values they edit, so a module's tunables and their panel change together, and the `debug`
module keeps "only the panel shell and what no single module owns" (architecture doc). The architecture doc explains
why a module may export more than one debug-controls function: when its folders are not adjacent in the panel.
Callbacks (`drivenVehicle()`, `setQuality`, `launchCarAtPlayer`) let a module's controls act on things owned above it
without importing them.

**Alternatives considered.** The original single panel file (`src/debug/`) held every folder; it was split as above.

**Trade-offs / costs.**
- Folder order is set by call order in `app/debugControls.ts`, so the panel layout is decided far from the folders'
  code.
- `modules/debug` imports from many modules (rendering, environment, player, traffic, vehicle, city, hud), so it sits
  near the top of the dependency direction; only `app` imports it.

**Where.** `src/modules/debug/`, `src/app/debugControls.ts`, each module's `features/debug/`.

---

## The camera module (brief)

`modules/camera` is a flat module with one export, `createChaseCamera(camera, dom, minHeight)`. It follows the
interpolated root of whatever the player controls, blends between a car framing and a foot framing over a short time
when `setMode` changes, orbits with mouse drag (pointer capture) or the right stick, returns behind the target after
a moment idle, looks into turns from the car's yaw rate, and keeps above the water by `minHeight` in the city. `snap()`
skips the smoothing after a teleport. Its `yaw()` feeds the on-foot controller so movement is camera-relative.

The design and tuning of the chase camera are covered with the car in [05 — Vehicle](05-vehicle.md).

**Where.** `src/modules/camera/chaseCamera.ts`.

---

## Architecture in brief: a modular monolith with vertical slices

[`docs/architecture.md`](../architecture.md) is the reference for the layout, the seven rules and where new code
goes. In one paragraph: `src/main.ts` starts `src/app/`, the composition root; `src/shared/` is the game-agnostic
bottom layer; each folder under `src/modules/` is one capability of the game (vehicle, player, city, traffic, …) with
a single public `index.ts`, its tunables in `config.ts`, and, when it has more than one behaviour, a `model/` its
slices share and one folder per behaviour under `features/`. `pnpm lint:deps` (dependency-cruiser, part of
`pnpm check`) fails the gate on any boundary violation or cycle.

What the architecture doc does not record is the *why* of the change, which comes from the restructure's plan and the v1
design.

### Decision: restructure from layers into capability modules with slices inside

**Decision.** On 2026-11-26 the code was moved from technical layers to modules, with no behaviour change. The v1
spec's initial layout was by layer: `src/core/` (loop, clock, input), `src/world/`, `src/vehicle/`, `src/render/`,
`src/camera/`, `src/debug/`. By stage 10 the game had on-foot play, traffic and a growing `game.ts` holding gameplay
rules. The restructure produced `shared/`, `modules/<capability>/` with `model/` and `features/<slice>/`, and `app/`.

**Why.**
- The owner asked for it: "modular monolith and vertical slice architecture", with the slices inside the modules and
  grouped by type (plan, "The owner's request").
- **Modules** give each capability a small public surface ("start with nothing public and export only what another
  module actually uses") and keep a change to one capability from leaking into others.
- **Vertical slices** group code by behaviour rather than by technical layer, so a behaviour (taking a car, a car
  reset, pedestrians fleeing) is one folder end to end, next to the model it changes. The plan names the known risk
  of slices, duplicated and divergent models, and answers it with one `model/` per module that its slices share.
- **Boundaries enforced by tooling, not convention**: the plan's research cites Spring Modulith, Packwerk and ArchUnit
  in other ecosystems, and picks dependency-cruiser for TypeScript. Each rule was tested against a deliberate bad
  import during the restructure (plan, Review Focus). The architecture doc adds: "the fix is to move code, not to
  loosen the rule".
- It stays one deployable unit (a monolith): no packages, no runtime plugin system, nothing a learner would have to
  understand beyond folders and imports. That keeps faith with the spec's constraint: "plain, small modules with
  clear names, and no clever abstractions a beginner can't follow".

**Alternatives considered** (from the plan).
1. *Slices inside modules* — chosen, the owner's call.
2. *A separate `features/` layer above the modules* — rejected by the owner: a single capability, such as the car,
   would end up split between `modules/` and `features/`.
3. *Slices grouped by category outside the modules* (`features/interactions/`, `features/hud/`) — rejected for the
   same reason.

**Trade-offs / costs.**
- **One-way dependencies need indirection.** A lower module that must affect a higher one takes a structural type or
  a callback. Examples in `app/game.ts`: the lamp posts in `city` take "bodies that can hit" and a `hitByLampPost`
  callback rather than traffic's car type; traffic takes a callback that spawns a fleeing pedestrian when a driver is
  pulled out, because `pedestrians` sits above `traffic`. These callbacks are wired in `app`, so following an
  interaction sometimes means reading `app/game.ts` to see who is on the other end.
- **The public API is curated by hand.** Every outside use needs a named re-export in `index.ts`, and an export that
  loses its last user is deleted (architecture doc), so the index shows the real surface but costs an edit per change.
- **`app/` concentrates the wiring and the call order.** The modules are independent; their *composition* is not,
  and all of it is in one long file.
- **`shared/` must stay honest.** Anything placed there to dodge a dependency direction weakens "game-agnostic"; the
  collision groups and palette are the borderline cases discussed above.

**Where.** [`docs/architecture.md`](../architecture.md), `.dependency-cruiser.cjs`,
commits `e93074e` through `2264e75`.

---

## Where to go next

- [05 — Vehicle](05-vehicle.md): the oldest system and the main user of the fixed step.
- [02 — City data pipeline](02-city-data-pipeline.md): what `loadCity` loads and how it is built.
- [03 — Rendering](03-rendering.md): what `createRenderer`, `createSky` and `createPostProcessing` set up.
- [04 — Performance](04-performance.md): the quality presets, the GPU timer and `?bench` in depth.
