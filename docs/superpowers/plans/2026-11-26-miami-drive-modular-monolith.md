# Modular Monolith + Vertical Slices Restructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restructure `src/` into a modular monolith. Each module has one public API and is organised inside as vertical slices. Behaviour does not change: the game plays exactly as it does on `main` today.

**Architecture:**

```
src/
├── main.ts          entry point, calls app
├── app/             composition root: load, create modules, frame loop, on-foot ↔ driving control routing
├── shared/          game-agnostic kernel: time, input, base physics, theme
└── modules/<name>/
    ├── index.ts     the only file other modules may import
    ├── config.ts    the module's tunables (when it has them)
    ├── <name>.ts    optional module-root composer that wires its slices together
    ├── model/       the module's core model, shared by its slices
    └── features/<slice>/   one behaviour each, end to end
```

The modules are the macro structure and the slices are the micro structure. The slices group themselves by type: the type is the module they live in.

An interaction that crosses modules lives in the module that owns the decision, and reaches the other modules through their `index.ts`. For example, entering a car is the player's action, so it lives in `player/` and uses `vehicle/` and `traffic/`.

**Tech Stack:** TypeScript strict, Vite, three 0.187 WebGPU, Rapier 0.21. New dev dependency: `dependency-cruiser`, which enforces the boundaries.

**Spec:** this plan is its own spec.
- **What it changes:** only how `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md` is laid out in code; the design itself stays as it is.
- **The owner's request (2026-11-26):** "modular monolith and vertical slice architecture", with the slices inside the modules and grouped by type.

## Background (research)

- **Modular monolith:**
  - It is one deployable unit split into modules aligned with capabilities (bounded contexts).
  - Each module hides its internals behind a small public API. Start with nothing public and export only what another module actually uses.
  - Boundaries are enforced by tooling, not convention: Spring Modulith, Packwerk and ArchUnit in other stacks; dependency-cruiser or eslint-plugin-boundaries in TypeScript.
- **Vertical slice architecture (Jimmy Bogard, 2018):**
  - Code is grouped by feature, not by technical layer. A slice owns its whole flow.
  - Each slice may use whatever style fits it.
- **How they combine:** modules are the macro architecture and slices organise the code inside each module. The known risk is duplication and divergent models across slices. Here each module's `model/` is the single model its slices share.

## Approaches considered

1. **Slices inside modules (chosen, owner's call).** Each module is internally sliced. A cross-module interaction picks the owning module and calls the others' public APIs. The tooling rejects any dependency cycle this creates.
2. **A separate `features/` layer above the modules.** Rejected by the owner: a single capability (the car, say) would end up split between `modules/` and `features/`.
3. **Slices grouped by category outside the modules** (`features/interactions/`, `features/hud/`). Rejected for the same reason.

## Module map

Each line gives the target and where its code comes from today. Modules marked *flat* are small, so their files sit at the module root, with no `model/` or `features/`.

**`shared/`:**

| Target | Comes from |
|---|---|
| `shared/time` | `core/gameClock`, `core/fixedStepper`, `render/timeUniforms` |
| `shared/input` | `core/input`, `core/gamepad` |
| `shared/physics` | `physics/*`, `vehicle/vec3` |
| `shared/theme` | `theme/palette` |

**`modules/vehicle`:**

| Part | Contents |
|---|---|
| `model/` | `vehicle`, `tire`, `suspension`, `drivetrain`, `steering`, `assists`, `buoyancy` (the vehicle step calls it), `vehicleView` |
| `config.ts` | `carConfig` |
| `features/lights` | `vehicleLights` |
| `features/telemetry` | `telemetry` |
| `features/reset` | the car R reset onto the nearest road, and the respawn after sinking, both from `game.ts` |

**`modules/player`:**

| Part | Contents |
|---|---|
| `model/` | `player`, `playerView` |
| `config.ts` | `playerConfig` |
| `features/enterExitCar` | `carDoor`, plus the enter, exit, carjack and lock logic from `game.ts`: enterable door, entering animation, exit spot, lock release |
| `features/carHitsPerson` | `carImpact` |
| `features/respawn` | the on-foot R respawn and the fall limit, from `game.ts` |

**`modules/traffic`:**

| Part | Contents |
|---|---|
| `model/` | `trafficGraph`, plus the `traffic.json` loader (today it sits in `world/cityData`); the shared types `Car`, `TrafficObstacles` and `DriverConstraint` |
| `config.ts` | `trafficConfig` |
| `traffic.ts` | the module-root composer (today's `traffic.ts`) |
| `features/aiDriver` | `driver` |
| `features/perception` | `perception` |
| `features/signals` | `signals`, `signalView` |
| `features/spawning` | the spawn ring, despawn and recycling, split out of `traffic.ts` |

**`modules/city`:**

| Part | Contents |
|---|---|
| `model/` | `cityData` (with no traffic), `roadIndex`, and the lamp pool that the scene and the street lights share |
| `city.ts` | the scene composer (today's `cityScene`) |
| `features/surfaces` | `groundMaterial`, `waterMaterial`, `facadeMaterial`, `shoreField` (from `render/`) |
| `features/colliders` | `cityColliders` |
| `features/streetLights` | `streetLights` |
| `features/breakLampPosts` | `lampPosts`, plus `breakablesConfig` as its own config. It takes the cars as a structural type (bodies that can hit), not as traffic's `Car`, because traffic already imports `city`. |
| `features/testTrack` | `testTrack` |

**The other modules:**

| Target | Comes from |
|---|---|
| `modules/environment` (flat) | `world/sky`, `solar`, `lighting` |
| `modules/rendering` (flat) | `render/renderer`, `postProcessing`, `quality`, `gpuFrameTimer` |
| `modules/camera` (flat) | `camera/chaseCamera` |
| `modules/hud` (flat) | `ui/*`, plus the street-name text from `game.ts` (`placeName`) |
| `modules/debug` | `features/panel`: the GUI shell, the toggle key and the Render controls; `features/benchmarkDrive`: `debug/benchmark` and the bench placement from `game.ts`; `features/launchCar`: the launch-car debug action from `game.ts` |

**Debug controls:** each module's debug panel section moves to that module. The module exports `addDebugControls(gui, …)` from its `index.ts`, and `app` calls each one in today's folder order.

**Dependency direction:** this is the expected direction. The tooling makes it binding through the no-cycles rule.

| Module | Imports |
|---|---|
| `environment`, `camera`, `rendering` | shared only (`rendering` also imports `environment`) |
| `vehicle` | `city` |
| `traffic` | `vehicle`, `city` |
| `player` | `vehicle`, `traffic`, `city` |
| `hud` | `city` |
| `debug` | anything; only `app` imports it |

## Global Constraints

- **No behaviour change:**
  - Every tuning value, string, colour and order of operations stays as it is today.
  - The fixed-step order in today's `advanceFrame` is preserved exactly, so physics results don't drift.
- **Boundary rules,** enforced by `dependency-cruiser` in `npm run check`:
  1. Outside a module, only its `index.ts` may be imported.
  2. Inside a module, `features/<a>` never imports `features/<b>`. A piece that two slices need moves to `model/`, or a module-root composer wires the slices together.
  3. `model/` never imports `features/`.
  4. Modules never import `app/`.
  5. `shared/` imports nothing from `modules/` or `app/`.
  6. There are no circular dependencies anywhere in `src/`.
- **Public APIs:**
  - Each `index.ts` re-exports only what something outside the module uses today, with named exports and never `export *`.
  - Delete any export that has no remaining user (no dead code).
- **Moving files:**
  - Move with `git mv` so history follows the files.
  - Keep file names unless the target path makes them redundant (`traffic/trafficConfig.ts` becomes `traffic/config.ts`).
- **Global rules (CLAUDE.md):**
  - Code and docs are English, and UI copy stays pt-BR.
  - Near-zero comments.
  - Docs describe shape, never counts.
  - No automated tests: the gate is `npm run check`.
  - Throwaway scripts go in the scratchpad.
  - Never stop the dev server on port 5199.
- **Out of scope:**
  - `tools/city/` (the node build pipeline) keeps its structure.
  - The `traffic.json` types duplicated between `tools/city/types.ts` and the traffic module stay duplicated, as already ruled in stage 10.

## Review Focus

1. **Physics drift:** after the moves, the car, traffic and player must behave identically. Any reordering of the per-step calls in the loop is a defect.
2. **A leaky API:** an `index.ts` that re-exports internals nobody outside uses, or uses `export *`.
3. **Fake slices:** a slice that is only a thin wrapper while its logic stays in `app/game.ts`. `app/game.ts` must shrink to loading, creation, the frame loop and control routing.
4. **Missed rules:** the dependency-cruiser config must catch each rule. Run it once per rule against a throwaway bad import and confirm it fails.
5. **Debug panel parity:** every folder and control the panel has today still exists, in the same order, and still edits the live values. This includes mass edits reaching every car.

---

### Task 1: Boundary tooling and the shared kernel

**Files:**
- Create `.dependency-cruiser.cjs`.
- Modify `package.json`.
- Move the `shared/` files from the Module map.
- Update every import.

**Steps:**
- [ ] **Step 1:** Add `dependency-cruiser` as a devDependency. Add the script `"lint:deps": "depcruise src --config .dependency-cruiser.cjs"`, and make `check` run `typecheck && lint:deps && build`.
- [ ] **Step 2:** Encode the six rules as `forbidden` rules on path patterns. Use group matches so that same-module and same-slice imports stay allowed:
  - `^src/modules/([^/]+)/` for modules;
  - `^src/modules/([^/]+)/features/([^/]+)/` for slices;
  - `^src/modules/[^/]+/model/` for models;
  - `^src/shared/` and `^src/app/` for the other layers.

  Add `no-circular` for `src/`. The `src/` paths that are not moved yet are exempt until their task moves them.
- [ ] **Step 3:** `git mv` the shared files and fix the imports.
- [ ] **Step 4:** Check the rules:
  - add a throwaway import from `src/shared/` into a not-yet-moved file and run `npm run lint:deps`: it must fail;
  - remove the import;
  - run `npm run check`: it must pass.

### Task 2: Flat modules and vehicle

**Files:** `modules/environment`, `modules/rendering`, `modules/camera`, `modules/hud` (without `placeName`, which moves in Task 4) and `modules/vehicle` (without `features/reset`, which moves in Task 4), each with its `index.ts`.

**Steps:**
- [ ] **Step 1:** Move the files to the Module map layout, and write each `index.ts` with named re-exports of only the outside users.
- [ ] **Step 2:** Check the direction: `rendering` imports the `Sky` and `LightingState` types through `environment/index.ts`, and `environment` imports nothing from `rendering`.
- [ ] **Step 3:** Run `npm run check` and expect a pass.

### Task 3: City and traffic

**Files:** `modules/city` and `modules/traffic`, each with its `index.ts`.

**Steps:**
- [ ] **Step 1:** Move the city files, with the four materials, into `features/surfaces`. Move the lamp pool into `city/model/`, because `city.ts` and `features/streetLights` both use it.
- [ ] **Step 2:** Move the `traffic.json` fetch into `traffic/model/`. `loadCity` stops returning `traffic`, and `app` loads both in parallel, as `Promise.all` does today.
- [ ] **Step 3:** Move the traffic slices:
  - split the spawn and despawn code out of `traffic.ts` into `features/spawning`;
  - `traffic.ts` stays the module-root composer;
  - move the shared types (`Car`, `TrafficObstacles`, `DriverConstraint`) into `traffic/model/`, so that perception doesn't import another slice.
- [ ] **Step 4:** `features/breakLampPosts` takes a structural car type that `city/model/` defines, instead of traffic's `Car`.
- [ ] **Step 5:** Run `npm run check` and expect a pass, with no cycles.

### Task 4: Player, slices out of `game.ts`, and `app/`

**Files:**
- `modules/player`;
- `vehicle/features/reset`;
- `hud` `placeName`;
- `debug/features/{benchmarkDrive,launchCar}`;
- `src/game.ts` → `src/app/game.ts`.

**Interfaces:**
- **Slice API:** each slice extracted from `game.ts` exports one `create<Slice>(deps)` that returns the methods `app` calls, in today's order. For example, `enterExitCar` returns `update(input, now, dt)`, `hint()` and `current()`.
- **Car lists:** a slice that needs "every car" receives the live `readonly Car[]` by reference, as the feel pass fixed.

**Steps:**
- [ ] **Step 1:** Move the player files, then extract `enterExitCar`, `carHitsPerson`, `respawn`, the car `reset`, `placeName`, `benchmarkDrive` and `launchCar` from `game.ts` into their slices.
- [ ] **Step 2:** In `app/game.ts`, keep only the loading, the module and slice creation, the frame loop and the control routing. Keep the per-step call order identical to today's `advanceFrame`.
- [ ] **Step 3:** Run `npm run check` and expect a pass. The old top-level folders (`core/`, `physics/`, `render/`, `world/`, `vehicle/`, `player/`, `traffic/`, `camera/`, `ui/`, `debug/`) are gone, and the Task 1 exemption is removed.

### Task 5: Debug panel ownership, docs and verification

**Files:**
- Modify `debug/features/panel` and every owner's `index.ts`.
- Modify `README.md`.
- Create `docs/architecture.md`.

**Steps:**
- [ ] **Step 1:** Split the debug panel:
  - move each section to its owner as `addDebugControls`;
  - `debug/features/panel` keeps the shell, the toggle key and the Render controls;
  - check that the folders, their order and the live edits match today's panel.
- [ ] **Step 2:** Write `docs/architecture.md`, describing shape and reasoning with no counts or inventories:
  - the module anatomy and the six rules;
  - how to choose a module for a new capability, and which module owns a cross-module interaction;
  - why slices live inside modules.

  Link it from the README.
- [ ] **Step 3:** Verify:
  - `npm run check` passes;
  - the browser smoke test on port 5199: load with no console errors; walk, jog and sprint; enter the coral car; drive; break a lamp post; take a traffic car; exit; press R in both modes; open the debug panel and change one car value and one traffic value;
  - `?pista` loads;
  - `?bench` completes.
- [ ] **Step 4:** Run `git status --porcelain` and confirm only the restructure's own changes are present.
