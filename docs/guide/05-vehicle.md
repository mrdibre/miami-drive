# 05 — The vehicle and the camera

This chapter covers `src/modules/vehicle/` (the car's physics, its damage, fire and lights, its view) and
`src/modules/camera/` (the chase camera that follows both the car and the person on foot). How the car models are
prepared in Blender is only summarised here; the full story is in [09-asset-pipeline.md](09-asset-pipeline.md).
Getting in and out of cars is the player's action and lives in [06-player.md](06-player.md); AI driving is in
[07-traffic.md](07-traffic.md).

## How this area works

Every car in the game, the player's own and every traffic car, is the same thing: a `Vehicle` built by
`createVehicle` in `src/modules/vehicle/model/vehicle.ts`, configured by `defaultCarConfig` in
`src/modules/vehicle/config.ts`, and drawn by a `VehicleView` from `src/modules/vehicle/model/vehicleView.ts`. Traffic
does not have its own car physics; it feeds a `DriverInput` (throttle, brake, steer, handbrake) into the same
`vehicle.step` the keyboard feeds.

A `Vehicle` is one Rapier dynamic rigid body with a box collider. There are no wheel bodies. Each physics step the
vehicle casts four rays down from the wheel mounts, turns the ray hits into spring forces, works out how much grip each
tyre has, spins each wheel under drive, brake and tyre torque, and pushes the body with the resulting forces at the
contact points. Rapier then integrates the body and resolves its collisions with the world. Everything a car "is"
beyond the rigid body (suspension, tyres, engine, gearbox, differential, brakes, assists, buoyancy, damage) is plain
TypeScript in `model/`, built from small pure functions.

```mermaid
flowchart TD
  input[DriverInput] --> pedals[resolvePedals: gear, reverse delay]
  pedals --> steer[smoothSteer x maxSteerAngle + damage toe]
  steer --> rays[4 suspension raycasts]
  rays --> loads[spring + damper + anti-roll = wheel load]
  loads --> frames[contact frame per wheel: forward, right, vLong, vLat]
  frames --> drive[engine rpm, clutch, TC, power scale, misfire, LSD split]
  drive --> brakes[service brakes + ESC + ABS, handbrake]
  brakes --> sub[50 wheel-spin substeps: slip -> Pacejka -> integrate omega]
  sub --> forces[average tyre forces, low-speed hold, rolling resistance]
  forces --> body[addForceAtPoint on the Rapier body, aero drag, buoyancy]
  body --> shift[autoShift]
```

Around that core sit the vehicle module's slices in `src/modules/vehicle/features/`:

| Slice | What it does |
|---|---|
| `damage/` | Measures each car's crash severity across `world.step` and applies zone damage. |
| `fire/` | Smoke, burning, explosion, blast impulse and blast damage, pooled particle visuals. |
| `lights/` | Head, tail and brake lamps on the model; real spot lights for the player's car only. |
| `reset/` | Puts a car back upright on the nearest open road, and detects a sunk car. |
| `personContact/` | A shape-overlap test between a car's box and a person's capsule. |
| `telemetry/` | 0–100 km/h, 100–0 km/h and sustained lateral g, for tuning. |
| `debug/` | The `Car` and `Assists` panel folders, generated from the config. |

The physics step order is set in `src/app/game.ts` (see [01-foundations.md](01-foundations.md) for the fixed
timestep and the frame loop). For each 1/60 s step it does, in order: capture the car's previous pose, `vehicle.step`,
the player and traffic and pedestrian steps, lamp-post breaking, `carDamage.beforeStep`,
`world.step(carDamage.events)`, `carDamage.afterStep`, `carFire.step`, then telemetry. After the steps, the frame
interpolates each car's view between the previous and current pose and updates the camera.

## The physics model

### Own raycast vehicle instead of Rapier's vehicle controller

**Decision.** The car is a single dynamic rigid body with four raycast wheels written in our own code. Rapier's
built-in vehicle controller is not used.

**Why.** The v1 design asked for a "realistic core, forgiving feel" car: real mass, suspension, body roll,
load-sensitive tyre grip and weight transfer, with ABS, traction control and stability control that can be switched
off one by one. The spec records the choice of own code but not its reason. Likely because those goals need direct
access to each wheel's slip ratio, slip angle, spin speed and load. Our own tyre model and assists read and write
exactly those values, and a built-in controller hides them behind its own friction model.

**Alternatives considered.** Rapier's built-in vehicle controller (named and rejected in the v1 spec). Wheels as
separate rigid bodies joined to the chassis were not discussed; they are the usual source of jitter at 60 Hz, and the
raycast model avoids them.

**Trade-offs / costs.** All of the vehicle dynamics are ours to keep stable, which is why the code has a wheel-spin
substep loop and a special low-speed hold (both below). A raycast wheel has no width, so a wheel can drop into a gap
narrower than the tyre, and kerbs are felt as a step rather than a rolling contact.

**Where.** `src/modules/vehicle/model/vehicle.ts`, with the pure pieces in `tire.ts`, `suspension.ts`,
`drivetrain.ts`, `steering.ts` and `assists.ts` beside it.

### Mass, centre of mass and inertia set explicitly

**Decision.** The chassis collider has density 0, and the body's mass, centre of mass and inertia tensor are set
with `setAdditionalMassProperties` from `chassis.mass`, `chassis.centerOfMassHeight` and a box inertia computed by
`boxInertia`. The centre-of-mass offset is measured from the body origin as
`centerOfMassHeight − restingOriginHeight(cfg)`, so the config value means "height above the ground when the car rests
on its springs".

**Why.** A collider's shape is a collision decision (how big is the car when it hits things); its mass distribution is
a handling decision (how does it roll and pitch). Tying the two together would mean that growing the box to fit the
new car models (commit `70b844a`) also changed the handling. A low centre of mass is the standard way to keep a
raycast car from rolling over in hard turns.

**Alternatives considered.** Letting Rapier derive mass from collider density. Not recorded as discussed; the code
choice speaks for itself.

**Trade-offs / costs.** `boxInertia` still reads `halfExtents`, so inertia does follow the box size. The values are
live in the debug panel: an edit to `chassis` calls `applyMassProperties` on the player's car and on the whole
traffic fleet.

**Where.** `createVehicle` and `restingOriginHeight` in `model/vehicle.ts`; `boxInertia` in `config.ts`;
`features/debug/debugControls.ts`.

### Suspension: rays, springs, dampers and anti-roll bars

**Decision.** Each wheel casts a ray from its mount point along the body's down axis, with length
`suspension.restLength + wheels.radius`. Compression is how much shorter the hit is than the full reach, capped at
`suspension.travel`. The wheel load is `stiffness · compression + damping · compressionVelocity`, never negative,
plus an anti-roll force per axle equal to `antiRoll · (compLeft − compRight)` pushed into one side and pulled from the
other. The load is applied along the ground normal at the hit point.

**Why.** This is the textbook raycast suspension; the spec asks for "per-wheel spring and damper, anti-roll bars". The
anti-roll bar is what makes weight transfer in a corner land on the outside wheels without the body leaning too far,
and its front/rear split (`antiRoll.front` stiffer than `antiRoll.rear`) is a classic understeer bias that makes a
rear-drive car forgiving. The spring force is clamped at zero so a wheel in the air never pulls the body down.

**Alternatives considered.** None recorded.

**Trade-offs / costs.** There is no bump stop: past `travel` the spring force stops growing and the box collider
takes the hit. The rays use `GROUP_WORLD | GROUP_CAR`, so a car can drive over another car, and they exclude the car's
own body. Compression velocity is a finite difference across one step, which is fine at 60 Hz but would get noisy at a
lower rate.

**Where.** The ray pass and loads in `step` inside `model/vehicle.ts`; `springForce` and `antiRollForces` in
`model/suspension.ts`; `CAR_COLLISION_GROUPS` and `queryGroups` in `src/shared/physics/collisionGroups.ts`.

### Tyres: simplified Pacejka with load sensitivity and a friction ellipse

**Decision.** Each tyre's force comes from the Pacejka "magic formula" `sin(C · atan(Bx − E(Bx − atan Bx)))`,
evaluated separately for slip ratio (longitudinal, curve `tire.longitudinal`) and slip angle (lateral, curve
`tire.lateral`). The peak is `μ_eff · load`, with `μ_eff = mu · (1 − loadSensitivity · (load / nominalLoad − 1))`. When
the two pure forces together ask for more than the peak, both are scaled down by the same factor onto the friction
ellipse.

Slip ratio and slip angle divide by `max(|v|, tire.lowSpeed)`, not by the raw speed.

**Why.**
- Pacejka gives a tyre that builds grip with slip, peaks, then falls off as it slides. That fall-off is what makes a
  slide feel like a slide instead of an ice rink or glue (the spec's first anti-goal).
- Load sensitivity makes a heavily loaded tyre less grippy per newton than a lightly loaded one. That is why weight
  transfer matters: shifting load to the outside wheels in a turn loses total grip, which is how real cars behave.
- The friction ellipse means braking hard in a corner costs cornering grip, and the reverse.
- Dividing by a floor speed (`lowSpeed`) keeps the slip values finite at a standstill, where the true formula divides
  by zero.

**Alternatives considered.** The full Pacejka model with camber and many more coefficients was not used; the spec
asked for "simplified". A linear tyre (force proportional to slip, clamped) was not discussed.

**Trade-offs / costs.** The regularised slip makes the tyre very stiff near zero speed, which needs the low-speed hold
described below. The same `fMax` is used on both axes, so the "ellipse" is really a circle in normalised force.

**Where.** `model/tire.ts`; the coefficients are in `defaultCarConfig.tire`.

### Wheel spin integrated in 50 substeps per physics step

**Decision.** Inside each 1/60 s step the vehicle splits the wheel-spin update into `WHEEL_SUBSTEPS` (50) substeps.
Each substep recomputes slip ratio and slip angle from the wheel's current spin and the contact-point velocity, gets
the tyre force, and integrates the wheel's angular velocity from drive torque, brake torque and the tyre's reaction
(`fx · radius`). The tyre forces of all substeps are averaged and applied to the body once.

**Why.** The code comment says it: the tyre's slip stiffness makes explicit integration of wheel spin diverge at
60 Hz. A wheel has a small inertia (`wheels.inertia`) and the tyre force reacts very steeply to slip, so one big step
overshoots and the spin oscillates. Substepping only the cheap wheel equation keeps it stable without running the whole
Rapier world faster.

**Alternatives considered.** Raising the global physics rate (much more expensive: the whole world would step faster);
an implicit wheel solver (more math to explain to a learner). Neither is recorded as discussed.

**Trade-offs / costs.** The body's velocity is frozen for the 50 substeps, so the tyre sees the body as fixed while the
wheel catches up within the step. That is the usual approximation. It costs some CPU per car per step, which grows with
the traffic count (see [04-performance.md](04-performance.md)).

**Where.** The substep loop in `step` in `model/vehicle.ts`; `integrateWheelSpin` in `model/suspension.ts`. Note that
brake torque in `integrateWheelSpin` can bring a wheel to zero but never flip its direction (`97279a8 fix: brake holds
a wheel at standstill`).

### Low-speed hold: replacing the tyre force near a standstill

**Decision.** Below `HOLD_SPEED` (0.5 m/s) with no throttle, the tyre forces are thrown away and replaced with a plain
damping force against the contact point's velocity, and each wheel's spin is set to match its rolling speed. Rolling
resistance is also faded to zero over `ROLLING_FADE_SPEED` around a standstill.

**Why.** From the code comment and commit `46d44e5`: near a standstill the regularised tyre force is too stiff to
integrate explicitly and made a parked car chatter sideways whenever it was not aligned with the world axes. The hold
replaces the force rather than adding to it, so the stiff term never acts. Rolling resistance is faded because a
constant force that always opposes motion flips sign every step at zero speed and makes the car jitter.

**Alternatives considered.** None recorded besides the original additive damping that the fix replaced.

**Trade-offs / costs.** A car on a slope at near-zero speed is held by damping, not by friction, so it creeps very
slowly instead of standing still.

**Where.** `holding` and the block that sets `fx`/`fy` in `step` in `model/vehicle.ts`; `rollingResistance`.

### Drivetrain: torque curve, launch clutch, automatic gearbox, limited-slip differential

**Decision.**
- **Engine.** Torque is linearly interpolated from `engine.torqueCurve` and scaled by throttle. Above `redlineRpm` the
  drive torque is cut (a rev limiter). With the throttle released the engine brakes with
  `engineBrakeNm · rpm / redlineRpm`.
- **Clutch.** While the wheel-side rpm is below `clutchEngageRpm`, the clutch slips. The engine rpm is then a blend
  between idle and `clutchEngageRpm` by throttle. A slipping clutch only passes positive torque: no engine braking,
  and nothing at zero throttle.
- **Gearbox.** `autoShift` changes up at `upshiftRpm` and down at `downshiftRpm`, instantly, with no shift time.
- **Differential.** The car is rear-wheel drive (the `driven` flags in `wheelGeometry`). `splitLsd` moves torque from
  the faster rear wheel to the slower one, by `differential.lockCoeff · (ωR − ωL)`, capped at half the total.

**Why.** The spec asks for "engine torque curve, automatic gearbox, rear-wheel drive with a limited-slip
differential". The clutch rule was added in commit `477b550` and `e144c1c`: a feathered throttle at walking pace used
to let engine braking drag the wheels backwards, so the car reversed by itself. The LSD keeps a lightly loaded inside
wheel from spinning up when you accelerate out of a corner.

**Alternatives considered.** Manual shifting was listed as optional in the spec and never built. A fixed-ratio
"electric" drive was not discussed.

**Trade-offs / costs.** Instant shifts mean no torque dip, so acceleration is a little smoother than a real gearbox.
The drive layout follows the per-wheel `driven` flags (commit `a24c446`), so making the car all-wheel drive is a
config change, not a code change.

**Where.** `model/drivetrain.ts`; values in `defaultCarConfig.engine`, `.gearbox` and `.differential`.

### Brake pedal becomes reverse only after a held standstill

**Decision.** Holding the brake at a standstill (forward speed below `STANDSTILL_SPEED_MS`) for
`gearbox.standstillShiftDelay` seconds puts the car in reverse. In reverse, the pedals swap: the brake key drives
backwards and the throttle key brakes. Holding throttle at a standstill in reverse for the same delay goes back to
first gear. Pressing throttle at a standstill in a higher gear drops to first at once.

**Why.** From the code comment on `resolvePedals`: without the delay, a crash taken on the brakes would throw the car
into reverse the moment it stopped. The delay was added in the feel pass (commit `18677f4`, "deliberate reverse").
One pedal for brake and reverse is the genre convention, so the player never needs a gear key.

**Alternatives considered.** Instant reverse at zero speed (the original stage 1–2 behaviour, replaced). A dedicated
reverse key was not discussed.

**Trade-offs / costs.** A player who wants to reverse waits a moment at a standstill.

**Where.** `wantsDirectionChange` and `resolvePedals` in `model/drivetrain.ts`; `directionChangeSeconds` in
`model/vehicle.ts`.

### Steering: speed-sensitive angle and smoothed keyboard input

**Decision.** The steering lock falls with speed: `maxAngleDeg / (1 + |v| / speedFalloff)`. Keyboard steering, which
is all-or-nothing, is eased toward its target at `steering.rateIn`, and back toward centre (or across to the other
side) at the faster `steering.rateOut`. An analog gamepad stick (`DriverInput.analogSteer`) skips the smoothing.

**Why.** At speed, a full keyboard press at full lock would spin the car instantly; scaling the lock down with speed
is how arcade-leaning driving games make a digital key usable. Returning faster than turning in makes the car feel
like it self-centres. A gamepad stick already gives a graded input, so smoothing it would only add lag (commit
`a8929c7`).

**Alternatives considered.** None recorded.

**Trade-offs / costs.** The smaller lock at speed limits how sharply a skilled player can turn at high speed; that was
tightened on purpose in the feel pass (see below).

**Where.** `model/steering.ts`; `smoothedSteer` in `model/vehicle.ts`.

### Driving assists: ABS, traction control and stability control

**Decision.** All three are on by default and can each be switched off in the `Assists` debug folder.
- **ABS** cuts a wheel's service brake torque to `absRelease` of itself while its slip ratio is below `-absSlip`
  (the wheel is locking). It runs inside the substep loop, so it pulses at substep rate.
- **Traction control** scales engine torque down when the driven wheels' slip ratio exceeds `tcSlip`, to no less than
  a fifth of it.
- **Stability control (ESC)** computes the yaw rate the driver is asking for from a bicycle model,
  `v · δ / (L · (1 + K · v²))`, capped at what the tyres can give (`μ · g / v`). When the real yaw rate differs by more
  than `escThreshold`, it brakes one wheel: the outer front for oversteer, the inner rear for understeer, with torque
  proportional to the error.
- **The handbrake** is a separate torque on the rear wheels, added outside ABS, and it switches ESC off while held.

**Why.** The spec's "forgiving feel" with "close to simulation without a rebuild" when the assists are off. The
handbrake rule came in commit `e509b98`: with the handbrake inside ABS, ABS released the rear wheels and the
handbrake could not lock them, and ESC fought the slide the player asked for. A real handbrake is a cable outside the
ABS system, which the code comment notes.

**Alternatives considered.** ESC that also cuts throttle (not built). ESC in reverse and below 5 m/s is skipped on
purpose (commit `a24c446`), because the bicycle model is meaningless there.

**Trade-offs / costs.** ABS is a simple on/off release, not a modulated controller. ESC picks one wheel per step.
Commit `7440e89` fixed ESC for the case where the car spins against the steering; the `spinningAgainstSteer` test in
`stabilityBrake` is that fix.

**Where.** `model/assists.ts`; where they are applied in `step` in `model/vehicle.ts`.

### Rolling resistance and aerodynamic drag

**Decision.** Each grounded wheel loses `resistance.rollingCoeff · load` along its forward axis (faded near zero
speed). The body gets quadratic aero drag `½ · ρ · CdA · |v| · v` at its centre of mass.

**Why.** Commit `477b550`: without them the car coasted forever and topped out near the redline speed. Drag gives a
natural top speed; rolling resistance gives a natural lift-off slowdown at town speeds.

**Where.** `rollingResistance` and `aeroDrag` in `model/vehicle.ts`.

## Tuning

### All tunables in one config, editable live

**Decision.** Every vehicle value lives in `defaultCarConfig` in `src/modules/vehicle/config.ts`, grouped by
subsystem. The debug panel's `Car` and `Assists` folders are generated by walking that object
(`addConfigFields`), so a new config field shows up in the panel with no extra code. Geometry values listed in
`SOURCE_ONLY_PATHS` (box half-extents, wheelbase, track, wheel radius, mount height) are shown read-only, under a note
that points to the config file.

**Why.** The spec: "all tuning values in one config file, editable live in the debug panel". The owner tunes by feel.
The geometry is read-only because, as the comment in `debugControls.ts` says, colliders and meshes are built once from
those values while physics reads them every step; a live edit would make the two disagree.

**Trade-offs / costs.** All cars share one config object, so a panel edit changes every car, traffic included. That is
deliberate: traffic must handle with the same physics, and the feel pass had to re-run the traffic simulations after
the grip change.

**Where.** `config.ts`; `features/debug/debugControls.ts`; `src/shared/debug/configFields.ts`.

### Telemetry for objective feel targets

**Decision.** A telemetry slice measures three numbers while you drive: the 0–100 km/h time (armed below 0.5 m/s,
timed from the first throttle), the 100–0 km/h braking distance (interpolated from the exact crossing of 100 km/h), and
peak lateral g that was held for at least half a second. It also shows engine rpm and which wheels touch the ground.
Telemetry runs are aborted on a car reset and when getting in or out.

**Why.** The spec set sanity targets for a sporty road car: 0–100 km/h in 5–6 s, 0.9–1.0 g peak lateral grip,
100–0 km/h in about 35–38 m. With no automated tests (owner decision, see
[01-foundations.md](01-foundations.md)), the targets are checked by driving and reading the panel, and by throwaway
headless Rapier scripts outside the repo. The half-second rule throws away one-step spikes, such as the jolt of a kerb,
that would otherwise read as impossible grip.

**Trade-offs / costs.** `vehicle.lateralAccel()` comes from the velocity change across the step, so a collision also
registers as lateral acceleration; the sustain window is what filters it.

**Where.** `features/telemetry/telemetry.ts` and `telemetryDebug.ts`; `lateralAccelFromVelocityChange` in
`model/vehicle.ts`.

### The feel pass: more grip, less sliding

**Decision.** After the owner's playtest on 2026-11-25 ("o carro derrapa demais e não tem tanta fricção com o solo":
the car slides too much and doesn't have enough friction with the ground), the stage 10b feel pass changed only
config values:
- more tyre friction (`tire.mu`) and a steeper lateral curve (`tire.lateral.B`);
- less steering lock at speed (a smaller `steering.speedFalloff`);
- three times the engine braking (`engine.engineBrakeNm`) and a little more rolling resistance;
- traction control that steps in much earlier (a smaller `assists.tcSlip`);
- the reverse delay described above.

Earlier, stage 2 had already raised `mu` once to meet the braking and skid-pad targets (commit `a3da8fe`).

**Why.** The plan set measurable targets, all checked with headless sims: hold a 40 m skid pad at 15 m/s with body
slip under 4°; no spin on full throttle out of a 40 km/h corner; lift-off deceleration of 1.0–1.5 m/s² from 50 km/h; the
handbrake must still rotate the car more than 45° within 1.5 s; and 0–100 and 100–0 within ±10% of the stage 2 numbers.
Lift-off deceleration is what the engine-braking change is for: the owner felt the car did not slow down when they let
go.

**Alternatives considered.** Adding new mechanics (downforce, a grip multiplier). The plan explicitly said "no new
mechanics", only tuning.

**Trade-offs / costs.** The car moved further toward "forgiving" on the v1 spec's realistic-to-forgiving scale. With
assists off it is still close to the original simulation, minus the higher grip.

**Where.** `defaultCarConfig` in `config.ts`; `docs/superpowers/plans/2026-11-25-miami-drive-stage10b-feel-pass.md`.

## Water

### Cars float, then sink, then respawn

**Decision.** A car in the sea floats for about `water.floatSeconds`, then loses buoyancy over `water.sinkSeconds`,
and once its body falls below `FALL_LIMIT_Y` it is put back on the nearest road. The buoyancy model:
- Eight sample points at the corners of the chassis box extended upward by a cabin height (the cabin holds air), pulled
  inward by `INSET`. Each stands for an eighth of the volume.
- Each point is submerged by a fraction of its vertical slab, and gets an upward force of
  `buoyancyRatio · weight / 8 · fraction · floodFactor`, plus drag against its own velocity through the water.
- An angular drag torque damps rocking.
- A flood timer runs only while more than `FLOODING_FRACTION` of the car is under. Past `floatSeconds` it lowers the
  flood factor linearly to `floodedBuoyancy`, so lift drops below the car's weight.

**Why.** The v1 spec said the ocean was visual only and driving into it respawned the car. On 2026-11-24 the owner
asked for the car to float for a while and sink slowly first; the water physics plan records the override. The
flooding threshold exists so a car that only dips a wheel at the waterline never starts a timer that would later sink
it on land. Applying the force at points, instead of at the centre, is what makes the car rock and settle nose-level.

**Alternatives considered.** Visual-only water with an instant respawn (the original spec, overridden). A
per-triangle hull buoyancy (much more work for no visible gain on a flat sea).

**Trade-offs / costs.**
- A quick bounding check (`lowestSampleOffset`) skips all of this when the car is clearly above the water (commit
  `a2aeeff`), so it costs nothing on land.
- The water is a flat plane at `WATER_LEVEL`, with no waves acting on the car.
- On the test track (`?pista`) `waterLevel` is `null` and there is no buoyancy object at all.
- The final values in `defaultCarConfig.water` differ from the plan's starting values; they were tuned to the owner's
  timing.

**Where.** `model/buoyancy.ts`, called at the end of `vehicle.step`; reset in `placeAt`; `FALL_LIMIT_Y` and
`WATER_LEVEL` in `src/modules/city/city.ts`; the sunk check in `features/reset/carReset.ts`.

## Reset and contact

### Reset to the nearest open road, keeping the heading

**Decision.** R calls `carReset.reset`. In the city it asks the road index for the nearest road point that passes
`isOpenStreet` (a ring of samples around the point must all be at street level), and places the car there with the
road direction closer to the car's current heading (`closerHeading`). `placeAt` casts a ray from 50 m above to find the
ground, drops the car 1 m above it upright, and clears velocity, gear, steering, wheel state and the flood timer. The
same path runs when a car has sunk. On the test track the car is just put upright where it is. Reset never repairs
damage.

**Why.**
- The `isOpenStreet` filter is in the code comment: road points within a car's footprint of the coast or the map edge
  would drop the car back into the water and loop the respawn.
- Keeping the closer road direction means a reset never turns you around (commit `350cc7c`).
- The ray from above finds the ground under whatever is there, and the constructor deliberately does not reset,
  because Rapier scene queries see no colliders before the first world step (commit `a24c446`).
- "R never repairs" is a stage 12 decision: otherwise R would be a free repair button and damage would mean nothing.

**Trade-offs / costs.** The reset also aborts telemetry runs, captures the interpolation snapshot so the view does not
smear across the jump, and the game snaps the camera and clears the TAA history (see
[03-rendering.md](03-rendering.md)).

**Where.** `features/reset/carReset.ts`; `placeAt` and `reset` in `model/vehicle.ts`; `RoadIndex`, `isOpenStreet` and
`closerHeading` in `src/modules/city/model/roadIndex.ts` (built in [02-city-data-pipeline.md](02-city-data-pipeline.md)).

### Person contact by shape overlap, not by collision

**Decision.** `createPersonContact` returns a `touching(body, x, y, z)` test: does the car's chassis box, at the
body's pose, overlap a capsule of the person's size at that point? It is a pure Rapier shape-intersection query. The
player's "hit by a car" check and the pedestrians' knockdown both use it.

**Why.** Pedestrians are not physical obstacles for cars: their collision groups only include the player
(`PEDESTRIAN_COLLISION_GROUPS`), so a car would pass through them in the solver. The game wants the car to keep
going and the person to be knocked down with a controlled launch, not a rigid-body bounce that stops the car (see
[06-player.md](06-player.md) and [08-pedestrians.md](08-pedestrians.md)). An overlap test gives the "did it hit"
answer without any physical response.

**Trade-offs / costs.** It uses `defaultCarConfig.chassis.halfExtents` for every car, which is correct only while all
cars share one config.

**Where.** `features/personContact/personContact.ts`.

## Damage

The damage design is in `docs/superpowers/specs/2026-11-27-miami-drive-car-damage-and-health-design.md`. Its standing
rule: ordinary driving must never damage a car (kerbs, speed bumps, small jumps, scraping a wall, parking nudges,
hitting a pedestrian).

### Damage state on the vehicle, read by its own step

**Decision.** Each `Vehicle` owns a `DamageState` (`model/damage.ts`): an engine `condition` from 1 to 0, a `broken`
flag per lamp, a toe angle per front wheel, a `phase` (`running`, `burning`, `wrecked`), a burn timer and a misfire
timer. The vehicle's own step reads it:
- **Power.** Drive torque is scaled by `powerScale`: from 1 at full condition down to `damage.minPower` just above
  zero, and 0 once the condition is 0 or the phase is not `running`.
- **Misfire.** Below `damage.misfireBelow`, the engine cuts out for `damage.misfireSeconds` at random gaps of
  `damage.misfireGap`.
- **Toe.** Each front wheel's toe is added to its steer angle after smoothing, so a bent wheel makes the car pull.

**Why.** Putting the state on the vehicle makes it work for player and traffic cars alike, because they share the
vehicle model. The effects are pure functions of the state, so the detection slice and the fire slice only write the
state, and the vehicle only reads it.

**Where.** `model/damage.ts`; `drivePower` and `toeOf` in `model/vehicle.ts`; `defaultCarConfig.damage`.

### Detection: velocity jump for severity, contact events for location

**Decision.** `carDamage.beforeStep` stores each car's linear velocity just before `world.step`;
`carDamage.afterStep` compares it with the velocity after. The severity ("jump") is the horizontal velocity change
plus `landingWeight` times the upward change, after removing gravity and an allowance of `ownAccel · dt` for what the
car's own tyres and brakes can do. Below `minDeltaV` nothing happens; above it, `condition` drops by
`damagePerDeltaV · (jump − minDeltaV)`.

The location comes from Rapier contact-force events. Every car's collider has `CONTACT_FORCE_EVENTS` enabled with a
force threshold (`contactForceThreshold`), and the `EventQueue` is passed to `world.step`. After the step, for each
event on a car whose jump counted, `world.contactPair` reads the contact manifold and the centre of the deepest
manifold's contact points becomes the hit point, turned into the chassis frame. A counted crash with no event (mostly a
landing) uses the chassis edge opposite to the direction of the velocity change, or the centre for a near-vertical
landing.

A crash counts once: after a counted jump the car is latched until its jump falls below `minDeltaV` again.

**Why.** The spec weighed three approaches and the owner chose "both":
- The velocity jump alone is stable and mass-independent, but only knows the side, never the exact point.
- Contact forces alone are precise about the point and partner, but spike from step to step and depend on each body's
  mass, so they are hard to calibrate so that light touches do nothing.
- Together, the jump says how bad it was and the contact says where.

Other choices:
- Removing gravity and the own-force allowance is what stops hard braking or a kerb from counting.
- The latch stops a car pressed against a wall, or pushed by a blast, from taking damage every step of the contact.
- The deepest manifold's centre is used because a flat face pressed into a wall gives equally deep contacts at its
  corners, so no single point stands for the hit (code comment).

**Alternatives considered.** The two single-signal approaches above. The spec asked for damage that "grows faster
than linearly with the jump", but the plan and code use a linear rate above the threshold.

**Trade-offs / costs.**
- Contact manifolds are read only for cars whose jump already counted, so normal driving pays nothing for them.
- The force threshold is set again every `beforeStep`. Reason not recorded; likely so a live edit in the debug panel
  takes effect at once.
- Only the first collider of each body is tracked, which is fine while a car has one collider.
- Car-on-car hits damage both cars, each from its own velocity jump, with no special code.
- Damage is off in `?bench` (`createCarDamage(..., enabled = !bench)`) so the benchmark run is repeatable.

**Where.** `features/damage/carDamage.ts`; `defaultDamageConfig` in `features/damage/config.ts`; the step order in
`src/app/game.ts`.

### Zone effects: lamps, steering, condition

**Decision.** For a counted hit at chassis-local `(x, z)` (with +z toward the nose):
- **Lamps.** If the jump is at least `lampBreakDeltaV`, a hit within `endZoneDepth` of the front breaks the headlight
  on that side, and one at the rear breaks the taillight. A hit within `centreHalfWidth` of the centreline breaks both.
- **Steering.** A hit within `wheelZoneRadius` of a front wheel bends that wheel's toe by `toePerDeltaV` per m/s of
  jump above the threshold, capped at `maxToe`. The sign makes the car pull toward the side that was hit.
- **Condition.** At 0 the phase becomes `burning`.

`carDamage.hit` lets other code damage a car without a crash, at a severity in condition units and a local point.
Breaking a lamp post is a small front hit (`lampPostHit`), a blast hits at the car's point nearest the explosion, and
the debug panel has `Dano +25%` and `Consertar`.

**Why.** The spec: a front hit hurts the engine and can break a headlight, a rear hit a taillight, and a hit near a
front wheel bends the steering. The numbers were calibrated against the spec's targets: below about 15 km/h into a wall
nothing happens, about 30 km/h smokes a little, about three hits at 50 km/h or one at 120 km/h set the car on fire.

**Where.** `damageAt` and `hit` in `features/damage/carDamage.ts`; `features/damage/damageDebug.ts`; the lamp-post
hook `hitByLampPost` in `src/app/game.ts`.

### Named damage parts on the model, not yet used

**Decision.** The car models are split in Blender into named parts with hinge pivots: `body`, `hood`, `trunk`,
`door_L`, `door_R`, `bumper_F`, `bumper_R`, `wheel_*` and `caliper_*`. At runtime only the wheels, calipers and doors are
animated. The hood, trunk and bumpers are prepared "for later damage".

**Why.** Dents, deformation and parts falling off were a non-goal of stage 12 (a later visual stage). Re-cutting the
model costs a Blender run, so the parts were cut once, with pivots, when the models were brought in (commit
`2e3b8ce`), so that later stage does not have to re-export the cars.

**Trade-offs / costs.** Damage is currently invisible on the body until the car is a wreck, apart from broken lamps
and smoke.

**Where.** `tools/cars/prepare_car.py` and its configs (see [09-asset-pipeline.md](09-asset-pipeline.md));
`public/assets/ASSETS.md`.

## Fire and explosion

### Smoke, burn, explode, wreck

**Decision.** `carFire.step` runs after `carDamage.afterStep` each physics step:
- **Smoke.** A running car below `smokeBelow` puffs smoke from the hood, more as condition falls.
- **Burning.** A burning car smokes at full rate, shows flames, and counts `burnSeconds`.
- **Explosion.** At `fireConfig.burnSeconds` the car explodes. It becomes `wrecked` and gets an upward impulse
  (`selfLift`).
- **Blast.** Every other enabled car within `blastRadius` (measured to its box's nearest point) gets an impulse away
  from the centre plus lift, scaled by `1 − d/r` and by the car's mass, and takes `blastDamage · (1 − d/r)²` damage at
  that nearest point. A car next to the blast reaches 0 and starts burning, so chain explosions happen.
- **Report.** `onBlast` reports the blast once. `app/` wires it to the player (eject from the exploding car, knockback
  and blast damage on foot) and to the pedestrians.

**Why.** The spec: a car driven to the end of its life catches fire and explodes, and the blast throws everything
around it. Fire lasts long enough to get out and run, and fire itself does no damage, only the blast. The impulse is
scaled by mass so the blast's effect is a velocity change, independent of how heavy the target is. The blast reaches
people through a callback because `vehicle` must never import `player` or `pedestrians` (dependency direction, see
`docs/architecture.md`).

**Alternatives considered.** Ragdolls, death animations and fire damage were non-goals.

**Trade-offs / costs.** A wreck stays a physical obstacle. Wrecked traffic cars are recycled out of sight
([07-traffic.md](07-traffic.md)). The player's own wreck is repaired and put back at the Ocean Drive kerb once it is
farther than `replaceWreckBeyond`, out of the camera frustum, and the kerb is clear and unseen (`replaceOwnWreck` in
`src/app/game.ts`).

**Where.** `features/fire/carFire.ts`; `defaultFireConfig` in `features/fire/config.ts`; `features/fire/fireDebug.ts`
(the `Incendiar` button).

### Pooled, instanced particle visuals

**Decision.** Smoke, flames and the explosion flash are three fixed-size pools of instanced icosahedra
(`InstancedMesh`). Each pool is a ring buffer: emitting overwrites the next slot, so there is no allocation and no
growth. Particles move in the physics step and are drawn interpolated with the frame's alpha. Dead slots are scaled to
zero, and a pool with nothing alive is hidden. Flames and flash use a blend that adds colour but leaves alpha alone.
Burning cars borrow from a small pool of flickering point lights.

**Why.**
- The plan asked for cheap, pooled placeholder effects that keep `?bench` frame times unchanged. Instancing draws a
  whole pool in one call ([04-performance.md](04-performance.md)).
- The blend rule is from the code comment: the post-processing chain reads alpha as coverage when it lays effects over
  the anti-aliased scene, and a glow covers nothing.
- Interpolating particles like cars keeps them from stuttering at refresh rates that are not multiples of 60 Hz.

**Alternatives considered.** Sprite billboards and GPU particle systems were not discussed. The spec said "at most one
light for a fire". The plan changed that to one light per burning car from a pool of two, and the code follows the
plan.

**Trade-offs / costs.** The look is a placeholder ("the look of the placeholder smoke, fire and flash" was left to the
builder). Only as many fires as there are pooled lights cast light at once.

**Where.** `features/fire/fireView.ts`.

## Lights

### Emissive lamp boxes for every car, real spot lights only for the player's

**Decision.** Each car gets four small lamp boxes (two head, two tail) at the lamp anchors stored in the model's
metadata. Their glow is a TSL `uniform` driving the emissive node:
- Headlight glow and the tail lights' running glow fade in with `nightFactor` (a smoothstep between
  `HEADLIGHT_FADE_START` and `HEADLIGHT_FADE_END`).
- Tail lights jump to `BRAKE_GLOW` when the brake input passes `BRAKE_THRESHOLD`.
- A broken lamp, or any lamp on a wreck, goes dark.

Only the player's car (`beams: true`) also gets two `SpotLight` headlight beams. Traffic cars (`beams: false`) only
glow.

**Why.**
- The v1 spec's night budget allows only a few real lights: the car's headlights and a small pool of the nearest
  streetlights. Every real light costs shading work on everything it touches (see [03-rendering.md](03-rendering.md)).
- Driving the glow with a uniform lets one material per lamp change brightness without recompiling a shader.
- The glow values are far below what the plans first proposed, because night exposure is 1.8 with bloom.

**Trade-offs / costs.** Traffic headlights do not light the road. Lamp boxes are separate meshes added to the view
root, on top of whatever lamp geometry the model has.

**Where.** `features/lights/vehicleLights.ts`; anchors from `CarModelMeta` in `model/carModels.ts`, converted to the
view's space in `vehicleView.ts`.

## The vehicle view

### One physics car, several scaled models

**Decision.** The models are four CC BY Sketchfab cars loaded once (`loadCarModels`). Each view clones one model and
scales it so the model's wheelbase matches the physics wheelbase (`wheels.wheelbase / meta.wheelbase`). It lifts the
model so the wheel centres sit where the suspension rests. Traffic gets a different model and a different body colour
per slot: the material named `paint` is cloned once per view and recoloured from `palette.trafficBodies`.

**Why.** The physics is tuned for one car, and every car must handle the same (traffic AI and the player share the
model). Scaling the visual to the physics keeps the wheels on the ground and inside the arches without a second set of
physics values per model. Repainting gives variety from a few downloads. Models come from Sketchfab under the owner's
standing approval, with attribution in `public/assets/ASSETS.md`.

**Trade-offs / costs.** Every model drives exactly the same, whatever it looks like. The chassis box is a single size
for all of them, grown to fit the models (commit `70b844a`).

**Where.** `model/carModels.ts`; `createVehicleView` in `model/vehicleView.ts`; `src/modules/traffic/traffic.ts` for
the per-slot model and colour.

### Wheels driven from the suspension, with steer and spin pivots

**Decision.** Each wheel mesh is wrapped in two new nodes: a steer pivot (yaw from `wheel.steerAngle`, height from the
wheel's compression relative to the rest compression) and, inside it, a spin pivot (rotation from `wheel.spinAngle`).
The brake caliper is attached to the steer pivot, so it turns with the wheel but does not spin. The body pose is
interpolated between the previous and current physics pose (lerp position, slerp rotation).

**Why.** Separate pivots keep steering and spinning independent rotations. Calipers that stay put while the rim spins
is a small realism detail. Interpolation is required by the fixed timestep ([01-foundations.md](01-foundations.md)).
Rest height uses each axle's own stiffness (commit `70b844a`).

**Where.** `sync` and the wheel loop in `model/vehicleView.ts`; `captureSnapshot` in `model/snapshot.ts`.

### Levels of detail, chosen only by the main camera

**Decision.** Each view is a three.js `LOD` with three levels (`lod0`, `lod1`, `lod2`) at the distances in
`LOD_DISTANCES`. The LOD's `update` is wrapped so only a perspective camera picks the level. Before play, every car
shows all its levels for the single warm-up frame (`showEveryLevel`).

**Why.**
- The full model is too heavy to draw for every traffic car; the lighter levels have merged materials and fewer
  triangles ([09-asset-pipeline.md](09-asset-pipeline.md), [04-performance.md](04-performance.md)).
- The camera rule is in the code comment: shadow cameras sit far back along the light, so letting them pick a level
  would cast the far level's shadow onto the near one.
- The warm-up compiles every level's shader pipelines behind the loading overlay, so a level change never stalls a
  frame mid-play.

**Trade-offs / costs.** Doors exist only on `lod0`, so a door is shown closed at a distance; boarding always happens
up close.

**Where.** `model/vehicleView.ts`; the warm-up block at the end of `startGame` in `src/app/game.ts`.

### Doors on their hinges, driven by the boarding animation

**Decision.** `setDoor(left, opening)` rotates `door_L` or `door_R` about its hinge by `opening · DOOR_OPEN_ANGLE`.
The left door turns negative because the hinges sit at each door's front edge and the car's nose is −Z (code comment).
The player's enter/exit feature calls it every step with `doorOpening(clip, seconds)`. That function is a smoothstep
ramp up over the clip's door-open frames times a ramp down over its door-close frames, so the door moves in step with
the character's hand.

**Why.** The prepared models carry real hinge pivots, so a single rotation opens the door correctly. The door's motion
belongs to the clip's timeline (owned by `player`), and the door itself belongs to the car view (owned by `vehicle`),
so the view exposes one small method and the player module drives it. See [06-player.md](06-player.md) for the clips.

**Trade-offs / costs.** The rear "door" is a plain walk-in with no geometry change.

**Where.** `setDoor` in `model/vehicleView.ts`; `doorOpening` in `src/modules/player/model/boarding.ts`;
`src/modules/player/features/enterExitCar/enterExitCar.ts`.

### Wrecks: a material swap

**Decision.** `setWrecked(true)` swaps every paint mesh to one dark, rough, double-sided `wreckBody` material, and
`setWrecked(false)` restores each mesh's own paint. `carFire.syncViews` calls it every frame from the damage phase.

**Why.** A dark burnt body reads as a wreck without new geometry. Commit `70b844a` made it double-sided but does not
say why. Likely because the cut-up models have open edges and single-sided panels, so their back faces would vanish
under a one-sided material.

**Where.** `model/vehicleView.ts`; `syncViews` in `features/fire/carFire.ts`.

## The camera

### One chase camera for car and foot, blended

**Decision.** `createChaseCamera` serves both modes:
- **Car.** It sits behind the car at a distance that grows with speed (`BASE_DISTANCE` up to `MAX_DISTANCE`), at
  `CAR_FRAMING.height`, and looks `lookAhead` metres in front of the car.
- **Foot.** It sits closer and lower (`FOOT_FRAMING`) and looks at the character.
- **Switching.** `setMode` blends the two framings over `MODE_BLEND_SECONDS`. The camera keeps looking the same way
  across the switch: orbit yaw is converted to foot yaw and back.

Position and look-at point both follow their targets with exponential smoothing, `1 − exp(−SMOOTHING_RATE · dt)`, which
gives the same feel at any frame rate.

**Why.** The spec asked for a chase camera with spring smoothing. One camera with a blend means getting in and out of
a car glides instead of cutting. The exponential form is used because a fixed lerp factor per frame would make the
camera slower at 30 FPS than at 120 FPS.

**Alternatives considered.** Separate car and foot cameras with a cut (not recorded as discussed). A physical spring
with stiffness and damping (the exponential smoother was chosen instead; no reason recorded).

**Trade-offs / costs.** The exponential smoother can lag a fast turn; the turn look below compensates in the car.

**Where.** `src/modules/camera/chaseCamera.ts`; mode calls in `control` in `src/app/game.ts`.

### Looking into turns from the yaw rate

**Decision.** In car mode the look-at point shifts sideways by `yawRate · TURN_LOOK_METERS_PER_RAD_S`, clamped to
`MAX_TURN_LOOK` and smoothed at `TURN_LOOK_RATE`. The shift fades out as the camera blends to foot mode.

**Why.** The spec: "looking slightly ahead in turns". Using the yaw rate, not the steering input, means the camera
reacts to where the car is really going, including in a slide (commit `a8929c7`).

**Where.** `turnLook` in `chaseCamera.ts`; `vehicle.yawRate()`.

### Orbit with auto-return, in the car only

**Decision.** Mouse drag and the right gamepad stick rotate the view. In the car the orbit eases back behind the car
after `IDLE_SECONDS` without input. On foot it stays where you left it. `yaw()` reports the camera's heading for the
player's camera-relative movement.

**Why.** Behind the car is almost always what a driver wants, so the camera returns there. On foot the player steers
relative to the camera, so a camera that swung back on its own would change the meaning of "forward" under the player's
fingers. Auto-return on foot was removed in commit `7337930`.

**Where.** `rotateView`, `orbitYaw`, `footYaw` in `chaseCamera.ts`.

### Never below the water

**Decision.** In the city the camera is created with `minHeight = WATER_LEVEL + CAMERA_WATER_CLEARANCE`, and its
height is clamped to that after smoothing. On the test track `minHeight` is `null`.

**Why.** From the water physics plan: the water plane is invisible from below, so following a sinking car would show
the scene from under a missing sea. Clamping the camera keeps the surface between the camera and the sinking car.

**Where.** `minHeight` in `chaseCamera.ts`; `CAMERA_WATER_CLEARANCE` in `src/app/game.ts`.

### Walls pull the camera in, and it eases back out

**Decision.** After smoothing, the camera casts a ray from a pivot above the target (the look height of the current
framing) toward its own position. If a city trimesh is in the way, the camera is placed in front of the hit, short of
it by `WALL_CLEARANCE` and never closer than `MIN_VIEW_DISTANCE`. The pull-in is immediate; moving back out needs no
code of its own, because next frame's smoothing starts from the pulled-in position and eases toward the full distance.
The ray only sees trimeshes (`blocksView` in `viewObstruction.ts`): buildings, walls and ground.

**Why.** For a long time the camera had no collision at all, so a tight orbit or a reverse toward a wall put it inside
a building and the screen filled with the inside of a facade. The study-guide review flagged it, and the owner asked
for it to be fixed.

**Alternatives considered.**
- **A sphere cast** instead of a ray: it would also keep the near plane clear of corners, but costs more per frame;
  the clearance distance does most of that job.
- **Letting every collider block the view:** lamp posts, palms and hydrants are thin cylinders, and fallen poles are
  dynamic hulls. Letting them block would make the camera jump in and out every time one passed behind the car, so
  they are filtered out.
- **Smoothing the pull-in too:** the camera would spend a few frames inside the wall, which is exactly what this
  prevents.

**Trade-offs / costs.** A pole or palm can still come between the camera and the car. The pull-in is a cut in
camera distance, so TRAA sees a fast change for a frame. The camera module stays free of game types: it receives a
`ViewObstruction` callback, built by `createViewObstruction(world)`, and the test track passes none.

**Where.** `keepInView` in `src/modules/camera/chaseCamera.ts`; `src/modules/camera/viewObstruction.ts`; the
`createChaseCamera` call in `src/app/game.ts`.

### Camera cuts snap and reset history

**Decision.** `snap()` makes the next update jump straight to the target. The app wraps it as `cameraCut.snap()`,
which also calls `post.resetHistory()`. It is used on car reset, respawn and boarding cuts.

**Why.** After a teleport, smoothing would sweep the camera across the city. Temporal anti-aliasing blends the new
frame with history from the old viewpoint, which would leave a ghost of the previous view (see
[03-rendering.md](03-rendering.md)).

**Where.** `snap` in `chaseCamera.ts`; `cameraCut` and `resetCar` in `src/app/game.ts`.

## Module shape

The vehicle module follows the layout in `docs/architecture.md`. `model/` holds what several slices share: the
`Vehicle`, its config-driven pure physics, the damage state, the view and the model loader. `features/` holds one
behaviour per folder. Damage and fire are separate slices that never import each other: `carFire` takes the damage
slice as a structural `DamageHits` argument (`{ hit(...) }`), and `app/` passes in the real `carDamage`.
`index.ts` exports only what the rest of the game uses. The camera module is flat (the chase camera and its view-obstruction query), because it has one behaviour.
