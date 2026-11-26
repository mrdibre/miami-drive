# Stage 11: Pedestrians Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People walk South Beach's sidewalks, cross at corners, flee danger, get knocked down by cars and get up, and step out of a car the player takes. Traffic brakes for them.

**Architecture:**
- **Offline graph:** the city build writes `public/city/walkways.json`, a graph of sidewalks, crosswalks and footpaths.
- **Runtime module:** a new `modules/pedestrians/` follows `docs/architecture.md`: `index.ts`, `config.ts`, a `pedestrians.ts` composer, `model/` and `features/<slice>/`.
- **Movement:** walking pedestrians move along the graph with no physics. Each one has a kinematic capsule that only the player collides with. A knocked-down pedestrian follows a ballistic arc.
- **Rendering:** one `InstancedMesh`.
- **Dependencies:** pedestrians → traffic, vehicle, city. Traffic never imports pedestrians: `app` feeds pedestrian positions into `TrafficObstacles`. The carjack driver is requested through a callback that `app` wires into `enterExitCar`.

**Tech Stack:** three 0.187 WebGPU, Rapier 0.21 compat, TypeScript strict, Node build tools (`tools/city/`).

**Spec:** `docs/superpowers/specs/2026-11-26-miami-drive-pedestrians-design.md`

## Global Constraints

- **Architecture:** follow `docs/architecture.md`, and keep `npm run lint:deps` passing; never loosen a rule.
- **Config:**
  - Every tunable lives in `modules/pedestrians/config.ts` (or a slice `config.ts` if only that slice uses it), and is editable in a `Pedestrians` debug panel folder.
  - The folder is added after `Traffic`, through `addDebugControls`.
- **Performance:**
  - Fixed 60 Hz physics, with no per-step allocation in hot paths.
  - The pedestrian update costs at most 0.3 ms per step at the Alta count.
  - Pedestrians add a constant number of draw calls whatever their count.
- **Counts by quality preset** (a new `pedestrians` field next to `trafficCars` in `rendering/quality.ts`): Baixa 12, Média 24, Alta 40.
- **Modes:** `?bench` and `?pista` have no pedestrians.
- **Colours:** palette tokens only. Add `pedestrianBodies` (a list, like `trafficBodies`) to `shared/theme/palette.ts`.
- **Code style:**
  - Code is English, UI copy is pt-BR.
  - Near-zero comments, no dead code.
  - Docs describe shape, never counts.
- **Testing:**
  - No automated tests (owner decision). The gate is `npm run check`.
  - Headless checks are throwaway scripts in the scratchpad (`/private/tmp/claude-501/-Users-cesar-WebstormProjects-shooter/d6c42a4a-db22-484b-b57f-9825d96168b9/scratchpad`).
  - Never stop the dev server on port 5199.

## Review Focus

1. **Never on the road outside a crossing:** a walking pedestrian's position is always on a walkway edge; there is no free movement while walking.
2. **Crossing on red:**
   - At a signalled crosswalk a pedestrian starts only when the crossed road's traffic group is `red`.
   - Once started, it finishes the crossing.
   - The traffic sim must show no car striking a pedestrian.
3. **Hit while already down or in the air:**
   - A knocked pedestrian is not re-launched every step while a car rests on it. Use a per-car latch like `carImpact`'s.
   - It lands on the ground, never inside a building or below the street. Ray-cast the arc against the world.
4. **Despawn while visible:**
   - A fleeing, knocked-down or carjacked pedestrian in view is never recycled.
   - The ring only recycles hidden pedestrians beyond the despawn radius.
5. **Traffic gridlock:**
   - A pedestrian standing in a lane must not freeze traffic for good.
   - Pedestrians only stand still on sidewalks or at crossing ends, and traffic's existing 20 s override still applies.

---

### Task 1: Walkway graph (build time)

**Files:**
- Create: `tools/city/walkways.ts`.
- Modify: `tools/city/build.ts` (call it, and write `walkways.json`), `tools/city/types.ts` (types), `README.md` (one sentence beside `traffic.json`).

**Interfaces:**
- Produces, in `tools/city/types.ts` (the client mirrors it in Task 2):

```ts
export interface WalkwayCrossing { junction: number; group: 0 | 1 }   // junction index into traffic.json; -1 when unsignalled
export interface WalkwayEdge { a: number; b: number; points: [number, number][]; y: number; crossing: WalkwayCrossing | null }
export interface WalkwayGraphData { nodes: [number, number][]; edges: WalkwayEdge[] }
```

- `buildWalkwayGraph(roads: Road[], cutsFor: (road: Road) => [number, number][], traffic: TrafficGraphData): { graph: WalkwayGraphData; stats: { edges: number; crossings: number; keptShare: number } }`.

**Steps:**
- [ ] **Step 1: Sidewalk edges.**
  - For each road with `sidewalks`, take each `sidewalkPieces` piece on both sides.
  - Offset the polyline by `road.width / 2 + SIDEWALK_WIDTH / 2` from the centreline.
  - Set `y = CURB_HEIGHT`. Export `sidewalkPieces`, `SIDEWALK_WIDTH` and `CURB_HEIGHT` from `build.ts` or move them to a shared tools file, whichever creates no import cycle.
- [ ] **Step 2: Corners.**
  - Join sidewalk piece ends of different roads that are within 12 m of each other.
  - Only join when the join segment crosses no drivable road centreline (reuse `segmentsCross`).
  - Each join is an edge with `y = CURB_HEIGHT`.
- [ ] **Step 3: Crosswalks.**
  - At each junction-cut end of a drivable road, join its left and right sidewalk ends with an edge across the carriageway, with `y = 0`.
  - Set `crossing.junction` to the traffic junction nearest the crosswalk midpoint, if one is within 20 m. Otherwise use −1.
  - Set `crossing.group` to the `group` of the traffic segment whose `junction` is that junction and whose first point is nearest the crosswalk midpoint.
- [ ] **Step 4: Footpaths.**
  - Add `kind: 'path'` roads as centreline edges with `y = 0`.
  - Where a path end lies within 3 m of a sidewalk edge, split that edge and connect the path end to it.
- [ ] **Step 5: Prune and write.**
  - Keep the largest connected component (undirected).
  - Write `public/city/walkways.json`, and log a one-line summary like the traffic one.
  - Run `npm run city:build` and record the edge count, the crossing count and the kept share in the report.
- [ ] **Step 6: Check the graph.** Write a scratchpad script that loads `walkways.json` and checks:
  - every non-crossing edge point is at least `road.width / 2` from every drivable centreline it runs beside, except at its ends;
  - every crossing edge's length is within 2 m of the crossed road's width plus `SIDEWALK_WIDTH`.

  Report any failures, then run `npm run check`.

### Task 2: Pedestrians module (walking, spawning, rendering, player collision)

**Files:**
- Create in `src/modules/pedestrians/`:
  - `index.ts`, `config.ts`, `pedestrians.ts` (the composer);
  - `model/walkwayGraph.ts` (types, loader `loadWalkwayGraphData()`, `createWalkwayGraph(data)` with point sampling along edges);
  - `model/pedestrian.ts` (the pooled state);
  - `features/walking/`, `features/spawning/`, `features/view/`, `features/debug/`.
- Modify:
  - `src/shared/physics/collisionGroups.ts`: add `GROUP_PEDESTRIAN`. `PEDESTRIAN_COLLISION_GROUPS` collides with the player only. `PLAYER_COLLISION_GROUPS` and the player's KCC obstacle filter add `GROUP_PEDESTRIAN`.
  - `src/modules/player/model/player.ts`: the filter only.
  - `src/modules/rendering/quality.ts`: the `pedestrians` count; `applyQuality` calls `pedestrians?.setTarget(...)` like traffic.
  - `src/app/game.ts`: load the walkways in the same `Promise.all` as the city and traffic, wrapped in `CityLoadError` like traffic. Create and step the pedestrians after traffic in the fixed step, and sync views per frame.
  - `src/shared/theme/palette.ts`.

**Interfaces (Produces):**

```ts
export interface Pedestrians {
  readonly people: readonly PedestrianPose[];        // live array; PedestrianPose = { x: number; z: number; radius: number; active: boolean }
  setTarget(count: number): void;
  step(dt: number, world: PedestrianWorld): void;   // PedestrianWorld filled by app: { cars: readonly Car[]; signalState(junction: number, group: 0 | 1): 'green' | 'yellow' | 'red'; player: { x: number; z: number; driving: boolean } }
  syncViews(alpha: number): void;
  updateRing(focus: { x: number; z: number }, camera: Camera): void;
  spawnFleeing(x: number, z: number, awayX: number, awayZ: number): void;   // used in Task 4
}
export function createPedestrians(world: RAPIER.World, scene: Scene, graph: WalkwayGraph, cfg: PedestrianConfig): Pedestrians;
```

**Steps:**
- [ ] **Step 1: Walking.**
  - Each pedestrian sits on an edge, at a distance and direction along it, with a speed drawn from `walkSpeed: [1.2, 1.6]` m/s.
  - At a node it picks a random other edge, never the one it came from unless the node is a dead end.
  - Crossing edges are skipped for now (Task 3 enables them).
  - The kinematic capsule (radius 0.3, half-height 0.55, matching the player) follows with `setNextKinematicTranslation`.
- [ ] **Step 2: Spawning.**
  - The spawn ring is `ring: { spawnMin: 40, spawnMax: 120, despawnHidden: 150, despawnAlways: 220 }` m, around the player and out of the camera frustum.
  - Use a fixed pool sized to the Alta count. Inactive bodies are disabled.
  - Recycle only hidden pedestrians in the `walking` state.
- [ ] **Step 3: View.**
  - One `InstancedMesh` of the player's capsule-plus-marker shape. Per-instance colour comes from `palette.pedestrianBodies`.
  - Interpolate the instance transforms with the same alpha scheme as the cars.
- [ ] **Step 4: Debug.** Add the `Pedestrians` folder with the config fields, plus a read-only Active count.
- [ ] **Step 5: Checks.**
  - Headless scratchpad sim on the real city: 24 pedestrians for 300 s. Report:
    - 0 pedestrians off the graph;
    - 0 stuck (no motion for 30 s while walking);
    - average ms per step.
  - Browser on port 5199: pedestrians walk on the sidewalks near the spawn.
  - Run `npm run check`.

### Task 3: Crossing, fleeing, and traffic braking for pedestrians

**Files:**
- Create: `modules/pedestrians/features/crossing/`, `modules/pedestrians/features/fleeing/`.
- Modify:
  - `modules/traffic/model/types.ts`: `TrafficObstacles` becomes `{ people: readonly { x: number; z: number; radius: number }[] }`, replacing `player`.
  - `modules/traffic/features/perception/perception.ts`: sense each entry with today's `sensePlayer` logic, renamed `sensePerson`.
  - `modules/traffic/traffic.ts`: expose `signalState(junction, group)` on `Traffic`.
  - `src/app/game.ts`: fill `people` with the on-foot player plus the active pedestrians, reusing one array with no per-step allocation.

**Steps:**
- [ ] **Step 1: Crossing.** At a node whose next edge is a crossing, the pedestrian waits at the kerb and may start when:
  - **Signalled** (`junction ≥ 0`): `signalState(junction, group) === 'red'`.
  - **Unsignalled:** no car within `crossing.clearRadius: 25` m of the crosswalk midpoint is moving toward it faster than 1 m/s, and no car at all is within 6 m.
  - **Once started:** it always finishes the crossing.
  - **Patience:** after `crossing.maxWait: 40` s it picks another edge instead.
- [ ] **Step 2: Fleeing.** A pedestrian switches to `fleeing` for `flee.seconds: 4` at `flee.speed: 4.5` m/s when:
  - a car within 15 m closes on it faster than 8 m/s and its heading line passes within 3 m of it; or
  - the player's car is within 10 m and less than 1 m from a sidewalk edge, which means it is on the sidewalk.

  Pedestrians within `flee.spread: 12` m of a fleeing one also flee. Fleeing walks the graph, choosing at each node the edge whose far end is furthest from the threat, and never takes a crossing.
- [ ] **Step 3: Traffic braking.** The traffic perception treats every `people` entry as it treats the player today.
- [ ] **Step 4: Checks.**
  - Headless sim: 16 cars and 24 pedestrians for 300 s, seeds 11, 23 and 37. Report:
    - car–pedestrian contacts, which must be 0;
    - pedestrians that started a crossing on a non-red signal, which must be 0;
    - the traffic average speed, at least 5 m/s;
    - the longest traffic wait, under 40 s;
    - 0 stuck cars;
    - ms per step.
  - Run `npm run check`.

### Task 4: Knockdown, carjacked driver, docs

**Files:**
- Create:
  - `modules/vehicle/features/personContact/personContact.ts`: `createPersonContact(radius: number, halfHeight: number): { touching(body: RAPIER.RigidBody, x: number, y: number, z: number): boolean }`. It is the chassis-vs-capsule test moved out of `carImpact`, exported from vehicle's index.
  - `modules/pedestrians/features/knockdown/`.
- Modify:
  - `modules/player/features/carHitsPerson/carImpact.ts`: use `personContact`. Behaviour is unchanged.
  - `modules/player/features/enterExitCar/enterExitCar.ts`: add an `onCarjack(car: Car, doorX: number, doorZ: number)` dependency, called where a traffic car is taken from its driver.
  - `src/app/game.ts`: wire `onCarjack` to `pedestrians.spawnFleeing`.
  - `README.md`: one line on pedestrians in the intro paragraph.

**Steps:**
- [ ] **Step 1: Knockdown.**
  - A car touching a pedestrian at a relative speed above `knockdown.minRelativeSpeed: 2.5` m/s launches it with the car velocity × 1.1, plus 2 m/s sideways and 3 m/s up.
  - It falls under gravity, and each step's arc segment is ray-cast against `GROUP_WORLD` so it stops on contact.
  - It lies flat (the instance rotated 90°) for `knockdown.downSeconds: 3`.
  - It then returns to the nearest walkway point, at most 3 m away, walking there in a straight line. If no point is that close, it is recycled when hidden.
  - After that it flees.
  - A per-car latch prevents re-launching while the car stays in contact.
  - Below the threshold, the pedestrian is pushed to the nearest point outside the chassis.
- [ ] **Step 2: Carjacked driver.**
  - `spawnFleeing` activates a pool pedestrian at the driver door, with the away vector from the player.
  - It walks straight to the nearest walkway point, then flees.
  - If the pool is full, it reuses the hidden walking pedestrian furthest from the player.
- [ ] **Step 3: Checks.**
  - Headless sim:
    - a car at 30 km/h into a standing pedestrian launches it, and it lands at y ≥ 0 within 12 m;
    - a car at 3 km/h pushes it without a launch;
    - the player's own knockback distance at 30 km/h is unchanged from today (about 5.6 m).
  - Browser:
    - hit a pedestrian, see it fall and get up;
    - take a traffic car and see the driver run;
    - drive onto a sidewalk and see people flee.
  - Run `npm run check`.
