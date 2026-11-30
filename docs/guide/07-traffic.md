# 07 — Traffic

The cars that drive themselves around South Beach. This chapter covers the runtime side: how the lane graph is held
in memory, how an AI driver turns a route into pedal and steering inputs, how traffic lights work, how each car
perceives the cars, people and stop lines around it, how cars appear and disappear in a ring around the player, and how
the player takes any of them. How the lane graph is *built* from OpenStreetMap (junctions, lane offsets, connectors,
signal groups, pruning) is in [02 — City data pipeline](02-city-data-pipeline.md). The car physics every traffic car
runs is in [05 — Vehicle](05-vehicle.md), and the boarding animation is in [06 — Player](06-player.md).

## How traffic works

Everything lives in `src/modules/traffic/`. The composer `traffic.ts` wires five slices:

```
traffic.ts (composer, owns the pool of Slots)
├── model/trafficGraph.ts        lane segments, sampling, spatial grid
├── model/types.ts               Car, Driver, Sense, Slot, Signals …
├── features/aiDriver/driver.ts  route → DriverInput (steer, throttle, brake, handbrake)
├── features/perception/         who is ahead, stop lines, junction rules → a "constraint"
├── features/signals/            the light cycle (signals.ts) and the lamp heads (signalView.ts)
├── features/spawning/           the ring: spawn out of view, recycle far or stuck cars
└── features/debug/              the Traffic folder and the lane overlay
```

The data that crosses the module boundary is small. `app/game.ts` hands traffic the player's own `Car`, the car models,
and each fixed step a list of people to avoid (`TrafficObstacles`). Traffic hands back the list of active cars, a
`signalState(junction, group)` query (pedestrians use it to cross on red), and a callback when a driver gets out of a
car. Traffic never imports the player or pedestrian modules; see [`docs/architecture.md`](../architecture.md) for the
dependency rules.

One fixed step (60 Hz, see [01 — Foundations](01-foundations.md)) for traffic looks like this:

```mermaid
flowchart LR
  A[signals.update dt] --> B[captureSnapshot<br/>every non-player car]
  B --> C[perception.perceive<br/>cars, people, stop lines]
  C --> D[for each AI car:<br/>driver.step → inputs<br/>recovery check]
  D --> E[vehicle.step inputs<br/>for every non-player car]
  E --> F[world.step<br/>in game.ts]
```

Once per rendered frame, `updateRing` despawns and spawns cars, and `syncViews` interpolates every car's model and
updates its lamps and the signal heads.

Every car, the player's included, is a `Car`: `{ vehicle, view, lights, snapshot, role, driver, inputs }`. The `role`
is `'player'`, `'traffic'` or `'parked'`, and it alone decides who drives the car: `game.ts` steps the `'player'` car
with the keyboard; traffic steps the others, with the AI driver for `'traffic'` and `PARKED_INPUT` for `'parked'`.

---

## The lane graph at runtime

### Typed arrays and a 50 m grid over the JSON graph

**Decision.** `loadTrafficGraphData()` fetches `public/city/traffic.json`; `createTrafficGraph()` turns each segment's
`[x, z]` point list into `Float32Array`s of x, z and cumulative distance, plus its total length and bounding box. It
offers two queries: `sample(segment, distance, out)`, which binary-searches the cumulative distances and interpolates
a position and yaw, and `segmentsNear(x, z, radius, visit)`, a 50 m uniform grid (`CELL_SIZE`) with a per-query
stamp (`visitedAt`) so a segment spanning several cells is visited once.

**Why.** The driver and perception sample lanes hundreds of times per step, so distance-along-the-lane must be cheap
(binary search, not a walk), and nothing may allocate per step (a global constraint of every stage plan: physics at
60 Hz with "no per-step allocation in hot paths"). The `out` parameter pattern and the visit callback exist for the
same reason. The grid mirrors the one `roadIndex` already used in the city module, as the stage 10 plan asked.

**Alternatives considered.** Not recorded. A tree (k-d or BVH) would be the textbook answer, but with segments of
similar size spread over a flat city, a uniform grid is simpler and just as fast (inference).

**Trade-offs.** Segment data is copied once into typed arrays; the original JSON is dropped. Cell keys pack two
16-bit-offset integers into one number (`CELL_KEY_OFFSET`, `CELL_KEY_STRIDE`), which limits the map to ±32 768 cells
per axis, far beyond the city.

**Where.** `src/modules/traffic/model/trafficGraph.ts`.

### Lanes and connectors are the same kind of segment

**Decision.** A segment is either a *lane* (`junction === -1`, ends at `endJunction` or nowhere) or a *connector*
inside a junction (`junction >= 0`). Both are polylines with a `next` list, a road `kind` that sets the lane speed,
and a signal `group` (0 or 1) for lanes ending at a light. The runtime treats them uniformly for driving; perception
uses the distinction to find stop lines (the end of a lane whose `endJunction` is set) and junction conflicts
(connectors of the same junction).

**Why.** One representation means the driver never needs a special case for "inside a junction": the route is just a
queue of segment indices. The build guarantees every `next` is non-empty (pruning to the largest strongly connected
component, U-turns at dead ends; see [02](02-city-data-pipeline.md)), so `pickNext` can throw if it ever finds a
segment with nowhere to go, which surfaces a build bug instead of a car parked forever.

**Where.** `src/modules/traffic/model/trafficGraph.ts`, `tools/city/traffic.ts`.

---

## The AI driver

### Traffic cars use the full player car physics

**Decision.** Every traffic car is a complete `createVehicle` with `defaultCarConfig`: the same tyres, suspension,
drivetrain and assists the player drives. The AI only produces a `DriverInput` (steer, throttle, brake, handbrake),
exactly what the keyboard produces for the player.

**Why.** The stage 10 plan made it a global constraint: "Traffic cars use `createVehicle` with `defaultCarConfig`,
unchanged; there is no simplified physics." The owner wanted physics and interactions before visuals, and every car
must be takeable, so a traffic car the player jumps into must drive exactly like any other. It also means crashes,
damage, fire, water and lamp posts work for traffic for free (stage 12 relied on that).

**Alternatives considered.** Kinematic cars that slide along the lane (cheap, perfect lane keeping) were the obvious
alternative; they would need a hand-off to dynamic physics whenever the player touches or takes one, and would never
skid, bump or crash convincingly. Not explicitly recorded beyond the constraint above.

**Trade-offs.** Each car costs a full vehicle step (ray-cast wheels, tyre model) every fixed step, which is why the
pool is capped (`MAX_TRAFFIC_CARS`) and the per-preset count (`trafficCars` in `rendering/quality.ts`) is modest. The
AI must cope with real dynamics: understeer, wheelspin from a standstill, and the drivetrain's behaviour at zero speed
(see the handbrake decision below). Any change to the car's feel can break the AI; the stage 10b feel pass re-ran the
traffic sim after changing grip for this reason. Because all cars share one config object, a mass edit in the debug
panel must be pushed to every pooled body (`applyMassProperties`).

**Where.** `src/modules/traffic/traffic.ts`, `src/modules/vehicle/`.

### The route is a short queue chosen at random, a fixed distance ahead

**Decision.** The driver keeps a ring of at most `ROUTE_CAPACITY` segment indices and a cursor (distance along the
first one). `fillRoute` appends random picks from `next` until the queue reaches far enough ahead to cover the longest
look-ahead anyone needs: the curve-speed horizon plus its window, the maximum steering look-ahead, a projection margin,
and the perception horizon. Each step, `project()` finds the closest point to the car on the queued polylines within a
small window behind and ahead of the cursor, advances the cursor, and drops segments the car has passed (remembering the
last one as `previous`, so samples slightly behind the car still work).

**Why.** Cars have no destinations; they wander like ambient traffic. The stage 10 plan required the turn to be
"decided once when the lane is entered so perception can see it": perception needs to know which connector a car
will take to decide junction priority and to see what is in its path, so the choice must be made before the car
reaches the junction, not at the stop line. Projecting onto the route rather than integrating speed keeps the cursor
honest when the car drifts, is pushed, or skids.

**Alternatives considered.** Pathfinding to random destinations (A* over the graph) would give purposeful routes but
nothing in the game needs them. Not recorded as considered.

**Trade-offs.** Random turns mean traffic density follows the graph's topology rather than real traffic patterns.
Projection only searches a few metres around the cursor (`PROJECTION_BEHIND`, `PROJECTION_AHEAD`), so a car knocked
far off its lane loses its place; that case is handled by recovery (below), not by re-routing.

**Where.** `src/modules/traffic/features/aiDriver/driver.ts` (`fillRoute`, `project`, `sampleAhead`).

### Pure-pursuit steering from the rear axle

**Decision.** Steering is pure pursuit. The driver picks a target point on the route one look-ahead distance ahead,
with the look-ahead growing with speed between a minimum and maximum (`cfg.steering`). It measures the angle α between
the car's heading and the line from the *rear axle* to that point, and steers by the bicycle-model formula
`δ = atan(2·L·sin α / d)` (L the wheelbase, d the distance to the target). The angle is divided by the vehicle's own
speed-dependent `maxSteerAngle` and clamped to [−1, 1], sent as analog steering.

**Why.** Pure pursuit is the standard geometric path follower: it needs no tuning beyond the look-ahead, is stable,
and naturally smooths corners. Measuring from the rear axle is what the formula assumes (a bicycle model turns about
its rear axle). A speed-scaled look-ahead stops weaving at speed while keeping tight corners tight at low speed. The
normalisation by `maxSteerAngle` matters because the car's steering limit shrinks with speed (a feel feature of the
player's car); dividing by it makes `steer = 1` mean "full lock at this speed", which is what `Vehicle.step` expects.
The stage 10 plan's Task 2 thresholds (lateral error under 0.4 m on straights and under 1.2 m in a 12 m radius turn)
were measured in a headless sim against this controller.

**Alternatives considered.** Stanley control or a PID on lateral error are the usual alternatives; neither is
recorded as considered.

**Trade-offs.** Pure pursuit cuts corners slightly by design (it aims at a point ahead on the curve). Connectors are
built tangent to the lanes and wider than the car's turning circle (see [02](02-city-data-pipeline.md)) partly so this
is harmless.

**Where.** `driver.ts` (`steerToward`).

### Speed: a curvature profile, then IDM

**Decision.** The desired speed comes from `targetSpeed()`:

1. Sample the route's heading every `CURVE_SAMPLE_SPACING` metre from a little behind the car to the turn horizon
   (`cfg.turn.horizon`), building a running sum of absolute heading change.
2. Over each sliding window (`cfg.turn.window`), curvature κ = heading change / window length. The comfortable speed
   there is `min(sqrt(lateralAccel / κ), laneSpeed[kind])`.
3. The target now is the minimum over every sample ahead of `sqrt(limit² + 2·comfortDecel·distanceAhead)`, the
   fastest speed from which the car can still brake comfortably down to that sample's limit before reaching it.

That target feeds an Intelligent Driver Model (IDM) acceleration, `a = maxAccel · (1 − (v/v₀)^δ − (s*/s)²)`, where the
second term only applies when perception reports a constraint (a leader or stop line at gap `s`, moving at
`leaderSpeed`), and `s* = minGap + v·T + v·Δv / (2·sqrt(maxAccel·comfortDecel))`.

**Why.** IDM is the standard car-following model: one formula handles free driving, following, and stopping behind a
standing obstacle, and it is collision-free in theory with smooth accelerations. Representing every obstacle (a car, a
person, a red light) as a "leader with a gap and a speed" lets perception reduce all its rules to one number pair. The
curvature profile replaces the plan's simpler "speed from the connector radius" because it works for any bend, not just
connectors, and it brakes *before* the bend rather than in it.

The samples sit on a grid fixed to the route (phased by the driver's `odometer`), not to the car. The code comment
states why: "so the distance to a bend shrinks smoothly instead of in steps". A grid that moved with the car would
re-sample the bend at slightly different points each step and the target speed would jitter (commit `5e17857`,
"odometer-phased curvature").

**Alternatives considered.** The plan's original "minimum of lane speed and curvature speed over the next 30 m, from
the connectors' radius" was the first version; the windowed heading-change estimate superseded it. Not recorded:
Gipps or simple proportional following.

**Trade-offs.** `targetSpeed` samples up to `CURVE_SAMPLE_CAPACITY` points per car per step, each a binary search; this
is the driver's main cost. IDM's `accelExponent` and gaps are config, editable live in the debug panel.

**Where.** `driver.ts` (`targetSpeed`, `idmAccel`), `src/modules/traffic/config.ts` (`turn`, `following`, `laneSpeed`).

### From acceleration to pedals: a reference speed with feedback

**Decision.** The IDM acceleration is integrated into a `speedReference` that is clamped to within
`pedals.referenceBand` of the actual speed. The pedal effort is feed-forward plus feedback:
`effort = a / (a ≥ 0 ? maxAccel : comfortDecel) + speedGain · (speedReference − speed)`. Positive effort is throttle,
negative is brake.

**Why.** An acceleration command cannot be sent to a car directly; the car has pedals, and how much acceleration a
given throttle produces depends on gear, grip and slope. The feed-forward term gets close; the proportional term on an
integrated reference speed removes the steady error (a car asked to hold 12 m/s actually holds it). Clamping the
reference to a band around the true speed stops it running away when the car cannot follow (wind-up), for example
when stuck against something. The plan specified the feed-forward-plus-P mapping; the reference clamp is a refinement
in the code (reason not recorded beyond the code; wind-up protection is the inference).

**Where.** `driver.ts` (`step`), `config.ts` (`pedals`).

### Standing still is held with the handbrake

**Decision.** When the effort is negative (wants to stop) and the car is below the drivetrain's `STANDSTILL_SPEED_MS`,
the driver outputs throttle 0, brake 0, handbrake on, and resets its reference speed.

**Why.** The code comment says it directly: "resolvePedals turns brake at a standstill into reverse, so a stop is held
with the handbrake instead." The player's car uses the brake key as reverse once stopped (a common driving-game
control). An AI holding the brake at a red light would start reversing. The stage 10 plan's check required that a car
stopping behind a leader "never reverses (`drivetrain.gear` stays ≥ 1)". The stage 10b feel pass later made the
handbrake bypass ABS and ESC (commit `e509b98`), which keeps this hold firm.

**Where.** `driver.ts` (`step`), `src/modules/vehicle/` (`resolvePedals`, `STANDSTILL_SPEED_MS`).

### Spawned cars are launched at speed, wheels already turning

**Decision.** `place(segment, distance)` puts the car on the lane (`vehicle.placeAt`), sets its linear velocity along
the heading to the current target speed, and sets every wheel's angular velocity to `speed / radius`. `limitSpeed`
lowers that launch speed when the spawning code finds a car ahead: to `sqrt(2·comfortDecel·room)`, the speed from
which it can stop in the room available.

**Why.** Cars spawn out of view but may be seen seconds later; a car accelerating from zero in the middle of a road
looks wrong and blocks the lane. Matching wheel spin to ground speed avoids a frame of huge tyre slip (the tyre model
would read a stationary wheel on a moving car as locked brakes). The plan required "launch speed capped so it can stop
behind the nearest car on its route".

**Where.** `driver.ts` (`place`, `launch`, `limitSpeed`), `features/spawning/spawning.ts` (`trySpawn`).

### Recovery: off the lane, upside down, or standing still too long

**Decision.** Each step the composer checks the driver's `lateralError()` and `headingError()` against
`cfg.recovery`, plus whether the car is upside down. If the car stays off for longer than `recovery.seconds`, it is
marked `stuck`: its junction reservation is released, its inputs become `PARKED_INPUT`, and its driver stops being
stepped. Separately, a car that has stood still longer than `recovery.standstillSeconds` is *recyclable* but keeps
driving.

**Why.** With real physics, cars do get knocked off their lanes, flipped by blasts, or wedged against things. Rather
than trying to drive back (hard to make reliable), a stuck car becomes a parked obstacle and is recycled once out of
view. The standstill rule handles a different case, described by the code comment: a car "held by something it cannot
pass, such as the player's car in its lane". It must not vanish while visible, and it might yet move, so it keeps
driving but becomes a candidate for recycling.

**Alternatives considered.** Teleporting a stuck car back onto its lane: not recorded, and it would be visible.

**Where.** `traffic.ts` (`recover`, `markStuck`), `features/spawning/spawning.ts` (`isRecyclable`).

---

## Traffic lights

### A stateless clock with a hashed offset per junction

**Decision.** `createSignals` keeps one elapsed-seconds counter, advanced by the fixed step. `state(junction, group)`
computes the light from it: a cycle of two halves, each `green + yellow + allRed` long, with group 1 running half a
cycle behind group 0. Each signalled junction adds its own phase offset, a fraction from an integer hash of the
junction index (`phaseFraction`, a MurmurHash3-style finalizer). Junctions without a signal always answer `'green'`.

**Why.** Being stateless makes the light at any junction a pure function of time; there is nothing to update per
junction, nothing to save, and pedestrians and cars always agree because they ask the same function. The plan
specified "a phase offset from a hash of its id" and "real elapsed seconds, not game hours", so lights do not run
faster when the day-night clock is sped up. The hash spreads junctions out so the whole city does not switch at once
(inference; the plan states the hash, not the reason).

**Alternatives considered.** Coordinated green waves or actuated (sensor-driven) lights; not recorded. With two
groups by approach axis, there is no protected left-turn phase; left turns yield instead (see perception).

**Trade-offs.** No coordination along avenues, so a car may meet a red at every block. The two groups come from the
build's approach-axis split (commit `5c87fca`, "split signal groups by approach axis"; see [02](02-city-data-pipeline.md)).

**Where.** `src/modules/traffic/features/signals/signals.ts`, `config.ts` (`signals`).

### Signal heads are one instanced mesh, recoloured only on change

**Decision.** `createSignalView` places one small sphere per signalled stop line, at a fixed height and offset to the
right road edge, in a single `InstancedMesh` with an unlit `MeshBasicMaterial`. Each frame it compares each head's
state with the one last shown (`shown`) and only writes instance colours that changed.

**Why.** One draw call for every light in the city, and a colour buffer upload only on frames when some light changes.
The stage 10 plan asked for exactly this; the heads are deliberately simple markers rather than modelled signal poles
(the visual stages later concentrated on cars, people and scenery).

**Trade-offs.** `frustumCulled = false` because the instances span the city and the mesh's bounds would be computed
from the base sphere; the cost is drawing every head every frame, which is trivial.

**Where.** `src/modules/traffic/features/signals/signalView.ts`, `palette.signalGreen/Yellow/Red`.

---

## Perception

Perception decides, for each AI car, the single *constraint* it must respect this step: the nearest thing ahead,
expressed as `{ gap, leaderSpeed }`. A stop line is a leader with speed 0 at the line. If nothing constrains the car,
the gap is infinite and the driver runs free. All the junction rules below reduce to "hold at the line" or "don't".

```mermaid
flowchart TB
  P[readPose: position, forward, speed,<br/>still-seconds, for every car] --> R[collect upcoming route segments<br/>release passed reservations<br/>note approach lane and connector]
  R --> C[senseCars: nearest car ahead → leader]
  C --> H[sensePerson: each person ahead → hold]
  H --> S[senseStopLines: lights, reservations,<br/>conflicts, blocked exit]
  S --> D[yieldsInCycle: break leader cycles]
  D --> K[constraint = min of leader gap and holds]
```

### One `Sense` per car, reused, with fixed-size route buffers

**Decision.** Each pooled car owns a `Sense` object created once: pose, speed, timers (`stillSeconds`, `lineSeconds`,
`waitSeconds`, `yieldSeconds`), the current leader, approach info, and `Int32Array`/`Float64Array` buffers for up to
`ROUTE_SLOTS` upcoming segments, filled through the driver's `upcoming(visit)` callback. `forget` and `reset` clear the
junction-related state when a car is recycled, stuck, released or parked.

**Why.** No allocation per step, and perception can compare cars against each other's *routes*, not just positions.
Commit `71e07ae` ("reset wait timers on respawn") is the history of why `reset` exists: a recycled car must not inherit
the previous occupant's patience.

**Where.** `src/modules/traffic/features/perception/perception.ts`, `model/types.ts` (`Sense`).

### Path test for moving traffic, heading test for everything else

**Decision.** "Is X ahead of me, and how far?" has two tests. The *path test* (`alongPath`) projects X onto the car's
upcoming route segments within `perception.range`, and accepts it if it is within `perception.halfWidth` of the path;
the answer is the distance along the route. The *heading test* accepts X if it is ahead on a short straight line from
the car's nose (within `perception.headingRange` forward and `halfWidth` sideways). Moving traffic cars are checked with
the path test only; the player, the player's car, parked and stuck cars, and people get both. For cars off the path
centre, each corner of the other car is tried too.

**Why.** The code comment gives the reason: "Driving traffic stays on its lanes, so only the path test applies to it.
For anything else the heading line is kept short: a turning car's heading sweeps across other lanes and kerbs." The
path test sees around corners (a car in the connector you are about to take), which a heading line cannot; but things
not on a lane (a person stepping out, a car parked half on the kerb) may be off the path polyline yet right in front
of the bumper, which the short heading line catches. Making the heading line long would make cars brake for things in
neighbouring lanes during every turn.

**Trade-offs.** Two tests per obstacle; O(n²) between cars. With the pool capped this is cheap: the plan's budget was
4 ms per step for 16 cars and the headless sim checked it.

**Where.** `perception.ts` (`alongPath`, `distanceAhead`, `gapToCar`, `senseCars`, `sensePerson`).

### People are obstacles fed in by the app

**Decision.** `step(dt, obstacles)` takes `TrafficObstacles = { people: { x, z, radius }[] }`. `game.ts` fills it every
step with the player on foot plus every active pedestrian whose `obstructsTraffic` flag is set, reusing one array.
Perception treats each like a standing leader (`holdAt(gap)` with speed 0).

**Why.** Traffic must not import pedestrians or the player (dependency direction). An interface of plain circles is all
it needs. Stage 11 replaced the original `player` field with the `people` list (the plan: "sense each entry with
today's `sensePlayer` logic, renamed `sensePerson`"). Pedestrians decide for themselves whether they block traffic:
a stranded pedestrian, or a dead one lying beside a sidewalk, does not, so cars do not queue forever behind them (see
[08 — Pedestrians](08-pedestrians.md)).

**Where.** `model/types.ts` (`TrafficObstacles`), `perception.ts` (`sensePerson`), `src/app/game.ts` (fills `people`).

### Lights: stop on red, and on yellow if you can

**Decision.** For each upcoming lane ending at a signalled junction, the car holds at the line on red, and on yellow
when it can stop at `perception.yellowDecel` before the line. The hold is `holdAt(front + minGap)`, so IDM's own
minimum gap puts the bumper on the line.

**Why.** A car that cannot stop comfortably on yellow continues, as a real driver would. Adding `minGap` compensates
for IDM always keeping `minGap` from its leader.

**Where.** `perception.ts` (`senseStopLines`).

### Unsignalled junctions: first-in-line reservations with a timeout

**Decision.** At an unsignalled junction, the first car in line that is within stopping distance (plus
`reserveMargin`) of the line *reserves* the junction (`reservedBy[junction]`). Other cars approaching that junction
hold at their line. The reservation is released once none of the holder's upcoming segments is in or ends at the
junction (`releasePassed`), or when it is recycled, stuck, released or parked. A car first in line that has waited more
than `perception.reservationTimeout` goes anyway.

**Why.** A simple, deadlock-resistant model of "take turns at an all-way stop". Only first-in-line cars may reserve
(commit `645d817`, "first-in-line reservations"), otherwise a car further back could claim the junction and freeze
the queue in front of it. The timeout is the plan's gridlock rule: "A car waiting more than 20 s for a reservation
proceeds anyway" (the value lives in `reservationTimeout`). Gridlock was the first item of the stage 10 review focus.

**Trade-offs.** One car at a time per unsignalled junction is conservative; busy unsignalled crossings flow slowly.

**Where.** `perception.ts` (`senseStopLines`, `releasePassed`, `forget`).

### Crossing paths: conflicts precomputed, priority by waiting time, then left turns yield

**Decision.** At load, `findConflicts` compares every pair of connectors in each junction and records those whose
polylines pass within a car's width (plus `CONFLICT_MARGIN`) of each other, using a true segment-to-segment distance
with an intersection test. Siblings leaving the same lane are excluded, because ordinary following already orders them.
At run time, a car about to enter (`committing`) holds at its line (`mustYield`) if:

- a conflicting connector is occupied, or a car has already crossed its line into one; or
- a first-in-line car about to enter a conflicting connector on green *outranks* it. `outranks` gives priority to the
  car that has waited at its line clearly longer (`waitPriority`), then makes a left turner yield to a non-left turner,
  then lets the car nearer its line go first, with ties to the older car (lower `id`); or
- this car turns left and an oncoming non-left car would arrive within `leftYieldSeconds`, unless this car has waited
  longer and that one can still stop.

A connector is a left turn when its heading changes by more than `LEFT_TURN` to the left.

**Why.** Lights alone don't prevent collisions: with two signal groups, opposing left turns and oncoming traffic share
the same green. The plan spelt out these rules. The conflict test started as a rough check and became exact
(commit `55ed82c`, "true polyline conflicts"), because junction connectors curve and a straight-line approximation
missed or invented conflicts. Waiting time comes first so "a queue on one side cannot starve the other" (code comment);
the left-turn ordering was added in `135b4c1` ("order opposing left turns and yield by arrival time").

**Alternatives considered.** A per-junction scheduler or a reservation grid of cells (the "autonomous intersection
management" approach) would be more general; not recorded as considered.

**Trade-offs.** This is the most intricate code in the module, and every rule interacts with the others. The rules
are local (each car decides from what it sees), which avoids a central junction controller but makes deadlock possible,
hence the next two decisions.

**Where.** `perception.ts` (`findConflicts`, `closestApproach`, `mustYield`, `outranks`, `isCommitting`, `mayGo`).

### Don't block the box

**Decision.** `exitBlocked` holds a car at its line when its leader beyond the junction is slow (below
`perception.clearSpeed`) and too close to leave room for the whole connector plus one car length plus `minGap`.

**Why.** The code comment: "Entering a junction whose exit is queued would leave the car standing across it, in the way
of the other approaches." This is the real-world "don't enter the box" rule, and without it a queue spilling back
through a junction freezes the cross street.

**Where.** `perception.ts` (`exitBlocked`).

### Patience, a latched hold, and cycle breaking against deadlock

**Decision.** Three mechanisms stop local rules from freezing traffic:

1. **Patience.** A first-in-line car that has been yielding (from `mustYield` or `exitBlocked`) for longer than
   `reservationTimeout` becomes *patient*: it re-checks the hold while ignoring other cars that have themselves stood
   still for `deadlockSeconds`, since "those may be waiting on this car" (code comment). The wait keeps counting while
   the hold would apply without patience, so the override stays on until the car is past the line (commit `4c092b3`,
   "latch the junction hold override until the car crosses").
2. **Held at line.** A held car that creeps a few centimetres over its line is still held until a step passes with no
   hold (`heldAtLine`; commit `bae308a`, "a car held at its line stays held until released, never creeps in").
   Otherwise a car that overshot by a few centimetres would count as "already in the junction" and other cars would
   yield to it.
3. **Leader cycles.** If following leaders from a car leads back to itself, and every car in the cycle has stood
   still for `deadlockSeconds`, the car with the most room to its leader stops treating that leader as a constraint
   (unless the gap is under `deadlockGap`). `yieldsInCycle` implements it; the code comment: "A cycle of cars each
   waiting on the next never clears by itself."

**Why.** The stage 10 review focus listed gridlock first: "Junction reservations, red lights and queues must never
freeze the whole ring for good." Real physics guarantees odd geometric situations (two cars nose to nose across a
junction, each in the other's path), and local rules alone cannot resolve them. Each mechanism here came from a headless
simulation run that froze; the commit history of `perception.ts` in stage 10 is a sequence of such fixes.

**Trade-offs.** Breaking a deadlock means one car briefly ignores another; at the speeds involved the physics resolves
the contact. If everything else fails, stuck and long-standing cars are recycled out of view.

**Where.** `perception.ts` (`senseStopLines`, `holdsAtLine`, `yieldsInCycle`, `perceive`).

---

## The spawning ring

### A fixed pool, created at start

**Decision.** `createTraffic` builds `MAX_TRAFFIC_CARS` complete cars up front: vehicle body (disabled with
`setEnabled(false)`), view (hidden), lamps and driver. The player's car joins the slot list as a non-spawnable slot.
Spawning and despawning only toggle `active`, enable or disable the body, and show or hide the view. The desired count
comes from the quality preset (`trafficCars`) through `setTarget`, and the debug slider overrides it.

**Why.** Creating a car means creating Rapier bodies and colliders, cloning a glTF model and compiling material
variants, all far too slow to do while driving. A pool pays once behind the loading overlay. Disabled bodies are
invisible to the physics world, so idle cars cost nothing per step.

**Trade-offs.** Memory for every pooled car is paid even on the lowest preset, which uses only part of the pool. The
pool size is a hard ceiling for the debug slider.

**Where.** `traffic.ts`, `config.ts` (`MAX_TRAFFIC_CARS`), `src/modules/rendering/quality.ts`.

### Car models rotate through the pool, repainted

**Decision.** Pool car *i* gets model `carModels[i % carModels.length]` and paint
`palette.trafficBodies[i % palette.trafficBodies.length]`. The player's own car uses the first model with its original
paint (no `paintColor`).

**Why.** Variety without per-spawn work. Because the model list and the colour list have different lengths, the pairs
cycle through many combinations. The stage 10 plan asked that "the player's coral car stays unique", and the README
says traffic "rotates through [the Sketchfab models] and repaints each one". Colours come from palette tokens only, a
project-wide rule.

**Trade-offs.** A given pool slot always looks the same, so a car recycled and respawned keeps its model and colour.
Nobody can tell, since it reappears far away.

**Where.** `traffic.ts`, `src/modules/vehicle/model/vehicleView.ts` (`paintColor`), `src/shared/theme/palette.ts`.

### Spawn out of view, between two radii, on open street

**Decision.** Once per frame, if the ring is below target, `trySpawn` tries up to `SPAWN_ATTEMPTS` random lane points
(lanes only, never connectors) from segments within `ring.spawnMax` of the focus. A point is accepted if it is between
`ring.spawnMin` and `ring.spawnMax` away, not visible (outside the camera frustum or beyond `ring.hiddenBeyond`), at
least `ring.clearance` from every active car, and passes the city's `isOpenStreet` check (street level, no building or
water around it). At most one car spawns per frame.

**Why.** Cars must never pop into existence in view, overlap something, or appear inside a building or the sea; these
were the stage 10 review focus item "Spawning on top of something". The frustum test uses the shared
`createViewFrustum` helper with the current frame's camera (commit `645d817`, "current frustum"; later shared with
pedestrians in `525381b`). Excluding connectors avoids spawning a car in the middle of a junction. One spawn per frame
spreads the cost and the ring fills within a second or so.

**Trade-offs.** Choosing a segment uniformly and then a point on it means short lanes get as many spawns as long ones,
so spawns are denser per metre on short lanes (inference from the code; pedestrians sample by length instead, see
[08](08-pedestrians.md)). Failed attempts simply retry next frame.

**Where.** `src/modules/traffic/features/spawning/spawning.ts` (`trySpawn`, `isVisible`, `hasClearance`),
`src/modules/city/model/roadIndex.ts` (`isOpenStreet`).

### Despawn rules by role and damage

**Decision.** Each frame `updateRing` walks the active cars and deactivates:

- any car beyond `ring.despawnAlways`;
- any car beyond `ring.despawnHidden` that is not visible;
- a recyclable traffic car (stuck, or standing still too long) once hidden;
- surplus traffic cars, while hidden, when the target dropped;
- a wreck once it is not visible and beyond `ring.wreckHiddenBeyond`, or beyond `despawnAlways`.

It never touches the player's own car, the car the player is in, the car locked by `lock()`, or a burning car. Every
`'traffic'` car counts toward the target, stuck ones included, so the ring never exceeds it.

**Why.** "Despawn while visible" was a review focus in stages 11 and 12: nothing may vanish on screen. Burning cars are
about to explode, which the player should see, so they are exempt until they become wrecks. Wrecks get a much smaller
hidden radius (commit `525381b`, "recycle far wrecks"; `8a3a9da`, "wreck recycle floor") because a wreck blocking a lane
otherwise sits there until the player is far away, and the queue behind it piles up. Counting stuck cars toward the
target is from the plan: it keeps the number of physics bodies bounded even when many cars are stuck.

**Where.** `spawning.ts` (`updateRing`, `isRecyclable`, `deactivate`).

---

## Cars the player takes and leaves

### Any car can be taken; the AI is removed at the first step of entering

**Decision.** `enterExitCar` (player module) searches every active car for a reachable door. When the player starts
entering a traffic car, it calls `traffic.release(car)`, which drops the car's reservation, clears `stuck`, sets
`role = 'player'` and removes the driver, and `traffic.lock(car)` so the pool never recycles it. From then on `game.ts` steps the car itself (traffic skips `'player'` cars), feeding
it parked input until the player is seated and driving.

**Why.** The stage 10 goal was "The player can take any of them: walk up to a stopped car, press F, and drive it away".
Releasing at the *start* of entering, not on arrival in the seat, means the car stops being an AI car the moment the
player commits; otherwise it could drive off while the player walks to the door. The review focus "Taking a car in a
bad state" required one clear outcome (enter or refuse) for a moving car, a car mid-junction or one being recycled: the
speed limit (`enterMaxSpeed` in the player config) refuses moving cars, and `lock` prevents recycling. Wrecked cars are
not enterable (stage 12).

**Where.** `src/modules/traffic/traffic.ts` (`release`, `lock`), `src/modules/player/features/enterExitCar/enterExitCar.ts`.

### The carjacked driver runs away

**Decision.** When the player takes a traffic car, `enterExitCar` calls its `onCarjack(car, doorX, doorZ)`
dependency. `game.ts` wires that to `pedestrians.spawnFleeing` at the driver's door, fleeing away from the player.
Separately, a traffic car whose damage phase leaves `'running'` (stalled or burning) is `abandon`ed: parked, and
`onDriverOut` reports a driver-door position (computed from the chassis half-width plus `DRIVER_DOOR_GAP`) so
`game.ts` can spawn the fleeing driver there too.

**Why.** From the pedestrians spec: "When the player takes a traffic car, its driver gets out and runs instead of
vanishing." Stage 12 added the same for burning cars ("Its driver leaves through the existing flee spawn"). Both go
through callbacks that `app` wires, because neither traffic nor player may import pedestrians.

**Where.** `traffic.ts` (`abandon`, `onDriverOut`), `enterExitCar.ts` (`onCarjack`), `src/app/game.ts`.

### Leaving a car parks it; the lock lasts until the player is far away

**Decision.** When the player gets out, `enterExitCar` calls `traffic.park(car)`: role `'parked'`, no driver,
`PARKED_INPUT`. The lock stays on until the player, on foot, is farther than `ring.despawnHidden` from the car
(`releaseLockWhenFar`), after which the car is an ordinary parked car and follows the despawn radii. The player's own
original car is parked at start (`traffic.park(ownCar)`) and is never recycled; when wrecked it is replaced at the kerb
out of view (stage 12; see [05](05-vehicle.md)).

**Why.** The player expects a car they just left to still be there when they turn around. Parked cars are exempt from
the standstill rule (commit `55ed82c`, "parked cars outlive the standstill rule"), since standing still is their job.
Holding `PARKED_INPUT` (handbrake on) keeps a parked car from rolling.

**Where.** `traffic.ts` (`park`), `enterExitCar.ts` (`exitTo`, `releaseLockWhenFar`), `src/app/game.ts`.

---

## Modes and debugging

### No traffic in `?bench`

**Decision.** `game.ts` creates traffic only when the city's lane graph loaded and the run is not a benchmark.

**Why.** From the stage 10 plan: "`?bench` has no traffic: it measures rendering, it does not step physics, and it must
stay comparable." See [04 — Performance](04-performance.md).

**Where.** `src/app/game.ts`.

### A debug folder that walks the config

**Decision.** The `Traffic` folder exposes every field of `defaultTrafficConfig` through the shared `addConfigFields`
walker, a `Cars` slider, live counts of active and stuck-or-blocked cars, and a `Traffic lanes` overlay that draws
lanes, connectors and signal stop lines (built lazily on first toggle).

**Why.** Every stage plan required tuning to live in one config, editable live through a folder that walks it, as for
the car and the player. The overlay was the stage 10 tool for checking that lanes sit on the right side of the street
and connectors curve through junctions.

**Where.** `src/modules/traffic/features/debug/debugControls.ts`, `src/shared/debug/configFields.ts`.

---

## How it was verified

There are no automated tests by the owner's choice (see [10 — Workflow and history](10-workflow-and-history.md)).
Stage 10 was checked with throwaway headless scripts that ran the real `createVehicle`, the real `traffic.json` and the
city colliders in Node: a single-car sim for the driver thresholds (lane holding, stopping 2–4 m short of a stopped
leader without reversing, settling at the IDM gap), and a ring sim reporting average speed, stuck cars, the longest wait
at a stop line and step time. Stages 10b, 11 and 12 re-ran the ring sim with fixed seeds after every change that could
affect traffic (grip, pedestrians, damage). Then each stage closed with the browser checks listed in its plan.
