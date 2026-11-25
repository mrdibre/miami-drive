# Traffic: Cars That Drive Themselves Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cars drive themselves through South Beach on the real streets:
- They keep to their lane, respect one-way streets, stop at traffic lights and take turns at unsignalled junctions.
- They queue behind each other and brake for the player, on foot or driving.
- The player can take any of them: walk up to a stopped car, press F, and drive it away.

**Architecture:**
- **Road graph at build time.** `npm run city:build` turns the OSM roads into a lane graph and writes it to `public/city/traffic.json`: lane segments, junction connectors, junctions and signals. The graph is pruned to its largest strongly connected component, so every lane has somewhere to go.
- **Same physics for everyone.** Every traffic car is a full `createVehicle` car with the player's physics. An AI driver turns the route into a `DriverInput` each fixed step: pure-pursuit steering, plus an IDM-style speed command.
- **Pool and ring.** A fixed pool of cars is created at start. A manager keeps the target number of them in a ring around the player. It spawns them out of view, moving at lane speed, and recycles the far ones.
- **One car list.** `game.ts` stops assuming a single vehicle. Each car has the role `player`, `traffic` or `parked`. Entering, exiting and the car-person impact work against any car.

**Tech Stack:** Rapier 0.21, three 0.187 WebGPU, TypeScript strict, Node build tools in `tools/city/`.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md` listed traffic as a v1 non-goal. v1 is complete.
- **The owner's request:** on 2026-11-25 the owner accepted the recommended "carros de tráfego" stage. The recommendation described traffic following the real streets, queueing and avoiding the player, and every car being takeable. The owner also wants physics and interactions before visuals.
- **Still binding:** the spec's Intent (grow into a full game) and constraints.
- **No separate design doc.** This plan records the design, as stage 9's did.

## Global Constraints

- **Physics and coordinates:**
  - Physics runs at a fixed 60 Hz with render interpolation, and hot paths allocate nothing per step. Traffic cars use `createVehicle` with `defaultCarConfig`, unchanged; there is no simplified physics.
  - Coordinates: +X is east, +Z is south and +Y is up; yaw 0 faces −Z. Traffic drives on the right.
- **Tuning:** all traffic tuning lives in `src/traffic/trafficConfig.ts`, and the debug panel edits it live through a `Traffic` folder that walks the config, as it does for the car and the player. The defaults are:
  - **Lane speeds:** major 13.4 m/s, secondary 12 m/s, local 10 m/s. Turn speed is `sqrt(2.5 · radius)`, capped by the lane speed.
  - **Following (IDM):** time headway 1.5 s, minimum gap 2.5 m, comfortable deceleration 3 m/s², maximum acceleration 2 m/s².
  - **Steering (pure pursuit):** lookahead = clamp(4 + 0.6·speed, 5, 15) m.
  - **Signals:** green 15 s, yellow 3 s, all-red 2 s. The two approach groups alternate. Each junction gets a phase offset from a hash of its id.
  - **Ring:** spawn between 80 and 220 m from the player, despawn beyond 260 m when out of view, and beyond 350 m always. A spawned car needs 12 m of clearance from any other car.
  - **Car count per quality preset:** Baixa 8, Média 16, Alta 24. Add it to `QualityPreset` as `trafficCars`. The debug slider overrides it.
  - **Recovery:** after 2 s of being off its lane by more than 3 m, or heading more than 45° off it, or upside down, a car is "stuck". Stuck cars despawn once out of view.
- **Lanes:**
  - Only `major`, `secondary` and `local` drivable roads carry traffic, never `service` or paths.
  - A road is one-way when `oneway=yes` or `junction=roundabout`.
  - Lane centre offset: two-way roads use one lane per direction at `width/4` right of the centreline; one-way roads use one lane on the centreline.
- **Interaction:**
  - `F — entrar no carro` works for any car within `enterRange` that is slower than `enterMaxSpeed`.
  - Taking a traffic car removes its AI driver. There is no pedestrian yet; that is a later stage.
  - The car the player leaves becomes `parked`. It holds `PARKED_INPUT` and is recyclable once out of view beyond the despawn radius.
- **Modes:** `?bench` has no traffic: it measures rendering, it does not step physics, and it must stay comparable. `?pista` has no traffic either: there is no road graph there.
- **Copy and code:**
  - pt-BR UI copy. The debug panel's folder names stay English, as today.
  - Code is English, with near-zero comments and no dead code. Colours come from palette tokens only. Traffic body colours come from a new `palette.trafficBodies` list of at least five tokens, and the player's coral car stays unique.
- **No automated tests.** The gate is `npm run check`. Behaviour is checked with throwaway headless scripts in the scratchpad (`/private/tmp/claude-501/-Users-cesar-WebstormProjects-shooter/d6c42a4a-db22-484b-b57f-9825d96168b9/scratchpad`, never the repo) and in the browser at http://localhost:5199/. Never stop the dev server on port 5199.

## Review Focus

1. **Gridlock.**
   - Junction reservations, red lights and queues must never freeze the whole ring for good.
   - A car waiting more than 20 s for a reservation proceeds anyway.
   - Stuck cars despawn out of view, and the manager refills the ring.
   - Owned by Task 3.
2. **Cars ploughing into the player.**
   - A traffic car must brake for the player on foot and for the player's car standing in its lane.
   - When it can't (for example, the player steps out right in front), the stage 9 knockback applies to that car exactly as it does to the player's own car.
   - Owned by Tasks 3 and 4.
3. **Taking a car in a bad state.** Pressing F at a traffic car that is moving, mid-junction or being recycled resolves to one clear outcome: enter or refuse. The pool must never recycle the car the player is in, or the one they are entering. Owned by Task 4.
4. **Spawning on top of something.** No car spawns overlapping another car, the player, a building, or water, or in the camera's view closer than 150 m. Owned by Task 3.
5. **Map edges and dead ends.**
   - Every lane in `traffic.json` has at least one successor, via SCC pruning and U-turn connectors at two-way dead ends.
   - A car never reaches a lane end with nowhere to go.
   - Owned by Task 1.

---

### Task 1: Lane graph at build time, loader on the client

**Files:**
- Create: `tools/city/traffic.ts`, `src/traffic/trafficGraph.ts`
- Modify: `tools/city/types.ts`, `tools/city/osm.ts`, `tools/city/build.ts`, `src/world/cityData.ts`, `src/debug/debugPanel.ts`, `src/game.ts`, `README.md`

**Interfaces:**
- **Build side:**
  - `Road` gains `oneway: boolean`.
  - `CityFeatures` gains `signals: Vec2[]`, the OSM nodes tagged `highway=traffic_signals`.
  - `buildTrafficGraph(roads: Road[], signals: Vec2[], mask: LandMask, footprints: FootprintIndex)` in `tools/city/traffic.ts` returns the `TrafficGraphData` plus build stats. `build.ts` writes the graph to `public/city/traffic.json` and logs the lane, connector, junction and signal counts and the share of lane length kept after pruning.
- **The JSON (`TrafficGraphData`):** coordinates are rounded to 2 decimals.
  ```ts
  interface TrafficGraphData {
    junctions: { x: number; z: number; signal: boolean }[];
    segments: {
      points: [number, number][];
      kind: 'major' | 'secondary' | 'local'; // lane speed class, resolved to m/s by trafficConfig; a connector takes the slower of its two lanes
      next: number[];                // segment indices; never empty
      junction: number;              // -1 for a lane; junction index for a connector inside it
      endJunction: number;           // junction a lane ends at (-1 for connectors)
      group: 0 | 1;                  // signal approach group of a lane ending at a signal (0 otherwise)
    }[];
  }
  ```
- **Junction rules:**
  - A junction is a point shared by at least 3 arms of traffic roads, using the existing `pointKey`.
  - Junctions linked by a road too short to hold both stop-line trims plus 6 m of lane (dual-carriageway crossings) merge into one junction cluster with one id, one signal flag and one group axis; connectors run straight across the cluster.
  - A signal snaps to the nearest junction within 20 m.
  - Lanes are trimmed back from each junction by the widest half-width there plus 1 m, or by 5 m plus the widest lane offset if that is more, so a right turn fits the car's turning circle. That trimmed end is the stop line.
  - Each connector is a cubic Bézier from the end of the incoming lane to the start of the outgoing lane, tangent to both lanes (a straight run along the longer leg, then a near-circular arc; or a chord-scaled S-curve when the tangents don't meet ahead). A connector whose minimum radius, lane joins included, is under 4.5 m (the car's turning circle) is dropped, junction U-turns included.
  - No U-turn connector at junctions that offer another way out.
  - A two-way lane end that is not a junction (a dead end or map edge) gets a U-turn connector onto the opposite lane.
- **Signal groups:** each approach's final heading is taken as an undirected axis. The build picks the split axis that leaves the widest angular gap between the two groups: approaches within 45° of it get `group` 0, the rest 1. A junction whose approaches all fall in one group has no crossing streams.
- **Client side:**
  - `cityData.ts` loads `traffic.json` into `CityData.traffic`.
  - `createTrafficGraph(data)` returns `TrafficGraph` with:
    - `segments` (each with its precomputed `length` and cumulative distances)
    - `sample(segment, distance, out: { x; z; yaw })`
    - `segmentsNear(x, z, radius, visit)`, using a 50 m grid like `roadIndex`
- **Debug:** a `Traffic lanes` checkbox in the debug panel's `Traffic` folder draws all segments as lines. Lanes are cream, connectors violet, and red/green dots mark the signal stop lines.

- [ ] **Step 1:** Extend `osm.ts`/`types.ts` with `oneway` and `signals`.
- [ ] **Step 2:** Implement `tools/city/traffic.ts`: junctions, trimmed and offset lanes, connectors, U-turns, SCC pruning (Tarjan or Kosaraju over segments), and signals.
- [ ] **Step 3:** Hook it into `build.ts`. Run `npm run city:build`. Expected: the counts are logged, more than 70% of traffic-road length is kept, and the build finishes without errors.
- [ ] **Step 4:** Write a scratchpad script that reads `public/city/traffic.json`. It must assert:
  - every `next` is non-empty and in range;
  - every connector starts within 0.5 m of its predecessor lane's end;
  - no two-way road's lanes overlap (opposite lanes are ≥ `width/2 − 0.1` apart).

  Print the result.
- [ ] **Step 5:** Add the loader, the graph and the debug overlay. Run `npm run check` and expect it to pass. In the browser, toggle `Traffic lanes` over Ocean Drive, Collins Avenue (one-way) and Washington Avenue. Lanes should sit on the right side of two-way streets, and connectors should curve through junctions.
- [ ] **Step 6:** Update `README.md`: one sentence on `traffic.json` in the city build paragraph.

### Task 2: AI driver

**Files:**
- Create: `src/traffic/trafficConfig.ts`, `src/traffic/driver.ts`

**Interfaces:**
- **`trafficConfig.ts`:** exports `TrafficConfig` and `defaultTrafficConfig`, holding every number in Global Constraints. Task 3 adds the ring and recovery fields.
- **`createDriver(vehicle: Vehicle, graph: TrafficGraph, cfg: TrafficConfig)`** returns `Driver`:
  - `place(segment, distance)` puts the car on the lane at lane speed: `vehicle.placeAt`, then a linear velocity along the heading. Wheel ω is set to match.
  - `limitSpeed(maxSpeed)` lowers that launch speed, so a car spawned behind another can stop in time.
  - `step(dt, constraint: { gap: number; leaderSpeed: number } | null, out: DriverInput): void` writes the inputs.
  - `lateralError(): number`
  - `headingError(): number`
  - `upcoming(visit)` visits every queued route segment, starting with the current one, whose start is less than `perception.horizon` (default 60 m) ahead, with the distance from the car to its start (negative for the current segment). Task 3 uses it for perception.
- **Cursor and routing:** the cursor is internal state. It advances by projecting the car onto its current segment. It moves to `next` when it passes the end. At a lane end it picks the next segment at random from `next`, decided once when the lane is entered so perception can see it.
- **Steering:**
  - Pure pursuit to the point one lookahead ahead along the route: `steer = atan(2·wheelbase·sin α / L) / maxSteerAngle(speed)`, clamped to [−1, 1], with `analogSteer: true`.
  - Check the sign against `Vehicle.step`: there, `steerAngle = −steer · max`. Positive steer must turn toward +X when facing −Z.
- **Speed:**
  - The target speed is the minimum of the lane speed and the curvature speed over the next 30 m, from the connectors' radius.
  - The command is IDM acceleration toward the target speed, with `constraint` as the leader.
  - Map it to pedals: throttle = clamp(a/maxAccel + P·(v* − v), 0, 1); brake = clamp(−a/comfortDecel, 0, 1).
  - **Standstill:** below the drivetrain's standstill speed with a stop wanted, output `brake 0, throttle 0, handbrake true`. This matters because `resolvePedals` turns brake at a standstill into reverse.

- [ ] **Step 1:** Write `trafficConfig.ts` and `driver.ts`.
- [ ] **Step 2:** Write a headless scratchpad sim: Rapier with a HalfSpace ground, a hand-built `TrafficGraph` of a 200 m straight, a 90° right turn of radius 12 m and another straight, and one car with the real `createVehicle`. Measure it against these thresholds:
  - On straights the car holds 13.4 m/s ±1 and its lateral error stays under 0.4 m. In the turn the lateral error stays under 1.2 m, with no spin (|yaw rate| < 1 rad/s).
  - With a fixed `constraint` of a stopped leader 60 m ahead, the car stops 2–4 m short of it and never reverses (`drivetrain.gear` stays ≥ 1).
  - Following a leader that runs at 8 m/s, the gap settles within ±20% of 2.5 + 1.5·8 m.

  Print the measurements. Run `npm run check` and expect it to pass.

### Task 3: Traffic manager, signals, perception

**Files:**
- Create: `src/traffic/traffic.ts`, `src/traffic/perception.ts`, `src/traffic/signals.ts`, `src/traffic/signalView.ts`
- Modify: `src/traffic/trafficConfig.ts`, `src/vehicle/vehicleView.ts`, `src/vehicle/vehicleLights.ts`, `src/vehicle/vehicle.ts`, `src/theme/palette.ts`, `src/render/quality.ts`, `src/game.ts`, `src/debug/debugPanel.ts`

**Interfaces:**
- **`Car` (`src/traffic/traffic.ts`):** `{ vehicle; view; lights; snapshot; role: 'player' | 'traffic' | 'parked'; driver: Driver | null; inputs: DriverInput }`. The player's car is a `Car` too, created by `game.ts` and handed to the manager.
- **`createTraffic(world, scene, graph, cfg, playerCar: Car, waterLevel)`** returns `Traffic`. The pool cars float like the player's car:
  - `cars: readonly Car[]`: the active ones, including player and parked.
  - `setTarget(count)`
  - `step(dt, obstacles: { player: { x; z; radius } | null })`: one fixed step. It runs perception, drivers and `vehicle.step` for every non-player active car. The player's car is stepped by `game.ts`.
  - `syncViews(alpha)`
  - `updateRing(focus, camera)`: spawns and despawns, once per frame.
  - `release(car)`: the player took this car, so its role becomes `player` and its driver is dropped.
  - `park(car)`: the player left it, so its role becomes `parked`.
  - `lock(car | null)`: never recycle this car. The player's own coral car is never recycled either.
  - `applyMassProperties()`: re-applies chassis mass and inertia to every pooled car after a debug edit, since all cars share `defaultCarConfig`.
  - `trafficCount` and `recyclableCount` back the debug readouts.
- **`vehicle.ts`:** `Vehicle` gains `setEnabled(on: boolean)`. It wraps `body.setEnabled` and keeps the pool's idle bodies out of the world.
- **`vehicleView.ts`:** `createVehicleView(cfg, bodyColor = palette.coral)`.
- **`vehicleLights.ts`:** `createVehicleLights(cfg, root, { beams })`. Traffic cars get `beams: false`, emissive lamps only; the player's car keeps its SpotLights. When the player takes a traffic car, the beams are not transferred. Make that a ruling here and keep it simple.
- **`signals.ts`:**
  - `createSignals(graph, cfg)` returns `{ update(seconds): void; state(junction, group): 'green' | 'yellow' | 'red' }`.
  - It uses real elapsed seconds, not game hours.
  - `signalView.ts` adds one `InstancedMesh` of small emissive spheres, one per signalled stop line, 4 m up at the right road edge, coloured by state each frame. The colours are palette tokens `signalGreen`, `signalYellow` and `signalRed`.
- **Perception (`perception.ts`, per car, per step):** take the nearest of the following as the `constraint`:
  - Any other active car, the player's car or the player on foot that is ahead within 40 m.
    - The path test applies to everything: the obstacle occupies the car's upcoming segments within 1.6 m of them. For a car, its centre or any corner ahead of this car's front bumper counts.
    - The heading-line test applies only to obstacles that are not moving traffic: the player, the player's car, parked cars and stuck cars. It means forward distance > 0 and < 10 m, with lateral offset from this car's heading line < 1.6 m. It is not used between moving traffic cars, because a turning car's heading sweeps across other lanes.
    - When nearest-car leaders form a cycle and every car in it has stood still for 1 s, the car with the most room to its leader stops waiting on it, unless that leader is closer than 1 m.
  - The stop line, as a stopped leader at gap 0, when the car's upcoming lane ends at a signal that is red, or yellow while the car can still stop at 3 m/s².
  - The stop line, when the car's next segment is a connector of an unsignalled junction reserved by another car.
    - A car reserves the junction when it is first in line and within stopping distance of the line.
    - It frees the junction once no upcoming segment is in it or ends at it, and also on despawn, stuck, release or park.
    - A car first in line within a few metres of the line that has waited more than 20 s goes anyway.
  - The stop line, at any junction, when the car's exit is queued (a slow leader closer than the connector plus one car length). It also applies when a connector that crosses the car's own is occupied, already entered, or about to be entered by a first-in-line car with priority. Priority goes to the car that has been at its line more than 3 s longer. Failing that, a left turner gives way to the other car, and then the car nearer its line goes first. A left turner also gives way to an oncoming car that would arrive within 4 s, unless it has been waiting longer.
- **Ring:** per frame, `updateRing` despawns per Global Constraints, then spawns at most one car per frame until the target count is reached.
  - Candidate spots are random lane points 80–220 m away that are not visible (outside the camera frustum, or beyond 150 m), with 12 m clearance from every car and from the player.
  - The spot must also pass `isOpenStreet`.
  - The car comes out of the pool, `setEnabled(true)`, and is placed with `driver.place`. Its perception timers are reset. Its launch speed is capped so it can stop behind the nearest car on its route.
  - Every traffic-role car counts toward the target, including stuck and blocked ones, so the ring never exceeds the target.
- **Stuck:** per Global Constraints. A stuck car gets `PARKED_INPUT` and its driver idles.
- **Blocked:** a traffic car standing still for 60 s, for example behind the player's car in its lane, keeps driving but is recycled like a stuck one once out of view. Parked cars are exempt; they follow only the despawn radii.
- **Debug `Traffic` folder:** the config fields, a `Cars` slider (0–32, defaulting to the preset), the active count and the stuck-or-blocked count, and the `Traffic lanes` overlay from Task 1.

- [ ] **Step 1:** Make the `vehicleView`, `vehicleLights`, `vehicle.setEnabled`, palette and quality changes.
- [ ] **Step 2:** Implement `signals.ts`, `signalView.ts` and `traffic.ts`.
- [ ] **Step 3:** In `game.ts`, wrap the player's car in a `Car`.
  - Create traffic only in the city and not with `?bench`.
  - Call `traffic.step` inside the fixed loop before `world.step()`, and `updateRing` and `syncViews` per frame.
  - The player and their car keep working exactly as before.
- [ ] **Step 4:** Write a headless scratchpad sim on the real `traffic.json`, with the city colliders built from the real tiles the way `addCityColliders` does. Run 16 cars for 300 simulated seconds with the focus fixed at the spawn. It must report:
  - throughput as average speed over all cars, above 5 m/s;
  - the number of stuck cars;
  - the longest wait at a stop line, under 40 s;
  - zero spawns overlapping.

  Also report the average wall time of `traffic.step`; it must stay under 4 ms per step for 16 cars on this machine.
- [ ] **Step 5:** Run `npm run check` and expect it to pass. In the browser, check:
  - cars queue at a red on Collins Avenue and go on green;
  - cars stop for the player standing in the lane;
  - the debug counts move as you drive away.

  Record the draw calls and CPU frame time at Média with 16 cars versus 0.

### Task 4: Take any car

**Files:**
- Modify: `src/game.ts`, `src/player/carImpact.ts`, `src/player/carDoor.ts`, `src/traffic/traffic.ts`, `README.md`

**Interfaces:**
- **`game.ts`:**
  - `vehicle` becomes `current: Car`, the car the player drives or last left.
  - `enterableDoor()` searches every active car within `enterRange + car length` for the nearest reachable door, and returns `{ car, door }`.
  - `startEntering` locks that car (`traffic.lock`) so it is never recycled. Entering a traffic car: `traffic.release(car)` at the start of entering, so its AI stops driving. It holds `PARKED_INPUT` until the player is seated.
  - On exit: `traffic.park(current)`, and the lock stays on until the player is more than 260 m away.
  - Telemetry, the HUD, the camera and the player's car lights follow `current`.
- **`carDoor.ts`:** `createLineOfSight(world, player)` returns `(from, to, margin, car)`. It excludes the given car's body per call, without allocating per call.
- **`carImpact.ts`:** `createCarImpact(world, player, cfg)` returns `(cars: readonly Car[]) => void`.
  - It checks every car within 8 m of the player, and keeps the knock latch per car body.
  - `setPushesBodies` is true only when every nearby car is at or below `pushMaxBodySpeed`.
- **Debug:** `Lançar carro no jogador` launches the nearest car.
- **`README.md`:** the Controls paragraph says F enters any car that is stopped or nearly stopped, and gives one line on traffic.

- [ ] **Step 1:** Make the changes.
- [ ] **Step 2:** Write a headless check reusing the Task 3 sim. Stop a traffic car, enter it, drive 50 m, exit, and verify:
  - the old car is `parked`, the taken car is `player`, and neither is recycled while the player is near;
  - a traffic car driving into the player on foot at 30 km/h knocks the player back, just as the stage 9 numbers did (4–6 m).
- [ ] **Step 3:** Run `npm run check` and expect it to pass. In the browser, walk up to a car stopped at a light, take it, drive off, get out, and walk back into the original coral car.
