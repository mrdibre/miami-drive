# Stage 12: Car Damage and Health Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crashes damage every car by zone, a car at the end of its life burns and explodes, and the player and pedestrians have health and can die.

**Architecture:**
- **Damage state:** damage lives on each `Vehicle`, so the vehicle's own step reads power, misfire and steering toe for player and traffic cars alike.
- **Detection:** a `vehicle/features/damage` slice measures each car's velocity jump across `world.step`. It locates the hit through Rapier contact-force events drained from an `EventQueue` passed to `world.step`.
- **Fire:** a `vehicle/features/fire` slice burns dead cars, explodes them and reports blasts through a callback.
- **Health:** a small health model in `shared/health`. The player's health and death flow are `player` slices, pedestrian health lives in `pedestrians`, and the HUD gets a bar.
- **Wiring:** `app/game.ts` wires everything, keeping the dependency direction (vehicle never imports player, pedestrians or traffic).

**Tech Stack:** three 0.187 WebGPU/TSL, Rapier 0.21 compat, TypeScript strict.

**Spec:** `docs/superpowers/specs/2026-11-27-miami-drive-car-damage-and-health-design.md`

## Global Constraints

- **Architecture:** follow `docs/architecture.md`. Keep `npm run lint:deps` passing and never loosen a rule.
- **Config:**
  - Every tunable lives in the owning module's or slice's `config.ts`.
  - Each is editable in its debug folder through `addDebugControls`. Damage and fire go in the existing vehicle folder as a `Dano` subfolder, player health in the player folder, and pedestrian health in the Pedestrians folder.
- **Performance:**
  - Fixed 60 Hz physics, with no per-step allocation in hot paths. Reuse the one `EventQueue`.
  - Placeholder effects are pooled. A fire uses at most one light, and `?bench` frame times stay within noise of today's.
- **Modes:** `?bench` has no damage and no health bar. `?pista` has both.
- **Colours:** palette tokens only. Add `wreckBody`, `smoke`, `fire` and `healthBar` tokens to `shared/theme/palette.ts`.
- **Code style:**
  - Code is English, UI copy is pt-BR.
  - Near-zero comments, no dead code.
  - Docs describe shape, never counts.
- **Testing:**
  - No automated tests (owner decision). The gate is `npm run check`.
  - Headless checks are throwaway scripts in the scratchpad (`/private/tmp/claude-501/-Users-cesar-WebstormProjects-shooter/d6c42a4a-db22-484b-b57f-9825d96168b9/scratchpad`).
  - Never stop the dev server on port 5199.
- **Do not repair on reset:** R (`carReset`) never changes damage. Only recycling a traffic car or replacing the player's wrecked car calls `repair()`.

## Review Focus

1. **Bumps that must not hurt:** kerbs, speed bumps, landing a small kerb jump, scraping along a wall at speed, and nudging a car at parking speed leave the car's condition and the driver's health unchanged.
   - Task 1 check: drive the benchmark route and the test track kerbs.
   - Task 3 check: the driver's health is unchanged by the same drives.
2. **Repeated damage from one contact:** a car resting against a wall or another car, or pushed by a blast, takes damage once per crash, not every step of the contact.
   - The velocity jump has to recur to count again.
   - Task 1 check: hold full throttle into a wall for 5 s after a 30 km/h hit, and the condition stays where the hit left it.
3. **Death and blasts while in transition:**
   - **The trigger:** the player dies or is blasted while entering a car, while stunned in the air, or in the same step their car explodes.
   - **The result:** they end on foot with one fade, one respawn and one refill.
   - **Where it lands:** a car the player was in is left where it was.
   - Task 3 check: debug "hurt" while entering, and blow up the car the player sits in.
4. **Traffic gridlock from wrecks:** a wreck or stalled car in a lane must not freeze traffic for good. The existing wait override still applies, and wrecks out of sight are recycled.
   - Task 2 check: a 300 s sim with a car forced to explode mid-lane.
5. **Despawn while visible:** a burning car, a wreck in view, or a dead pedestrian in view is never recycled. Recycling happens only out of the camera frustum.
   - Task 2 and Task 4 checks.

---

### Task 1: Damage model and crash sensing

**Files:**
- Create:
  - `src/modules/vehicle/model/damage.ts`: the state and the pure effect functions.
  - `src/modules/vehicle/features/damage/` with `config.ts`, `carDamage.ts` (detection and zone damage) and `damageDebug.ts`.
- Modify:
  - `src/modules/vehicle/model/vehicle.ts`:
    - add `damage: DamageState` and `repair()`;
    - drive torque is scaled by `powerScale`, misfire cuts it, and each front wheel's steer angle gets its toe offset;
    - `reset()` leaves damage alone.
  - `src/modules/vehicle/features/lights/vehicleLights.ts`: `update(brake: number, damage: DamageState)`. A broken lamp's glow is 0, and a broken headlight's beam is off.
  - `src/modules/vehicle/index.ts`, `src/modules/vehicle/features/debug/debugControls.ts`.
  - `src/modules/city/features/breakLampPosts/lampPosts.ts`: report each break through an `onBreak(body: RAPIER.RigidBody)` dependency, so `app` can call `carDamage.hit`. City still doesn't import vehicle internals.
  - `src/app/game.ts`:
    - create `carDamage`;
    - call `beforeStep(cars)` right before `world.step(carDamage.events)` and `afterStep(cars, dt)` right after it;
    - pass `current.vehicle.damage` to `lights.update`;
    - traffic's lights get the same (in `traffic.ts`'s view sync).
  - `src/modules/traffic/traffic.ts`: call `vehicle.repair()` when a pooled car is recycled.

**Interfaces (Produces):**

```ts
// vehicle/model/damage.ts
export type LampId = 'headLeft' | 'headRight' | 'tailLeft' | 'tailRight';
export type DamagePhase = 'running' | 'burning' | 'wrecked';
export interface DamageState {
  condition: number;                                  // 1 = new, 0 = dead
  broken: Record<LampId, boolean>;
  toe: { left: number; right: number };              // rad, added to each front wheel's steer angle
  phase: DamagePhase;
  burnSeconds: number;                                // time spent burning (Task 2)
  misfireSeconds: number;                             // > 0 while a misfire cuts power
}
export function createDamageState(): DamageState;
export function repairDamage(d: DamageState): void;
export function powerScale(d: DamageState, minPower: number): number;   // 1 at condition 1, minPower at condition just above 0, 0 when condition is 0 or phase != 'running'

// vehicle/features/damage/carDamage.ts
export interface DamageCar { vehicle: Vehicle }
export interface CarDamage {
  readonly events: RAPIER.EventQueue;
  beforeStep(cars: readonly DamageCar[]): void;
  afterStep(cars: readonly DamageCar[], dt: number): void;
  hit(vehicle: Vehicle, severity: number, localX: number, localZ: number): void;   // severity in condition units; local point in the chassis frame (+z forward); used for lamp posts, blasts, debug
  onCrash(listener: (vehicle: Vehicle, deltaV: number) => void): void;           // every counted crash, for driver health in Task 3
}
export function createCarDamage(world: RAPIER.World, cfg: DamageConfig, enabled: boolean): CarDamage;   // enabled = !bench
```

**Steps:**
- [ ] **Step 1: State and effects.**
  - Add `DamageState` to every vehicle.
  - `powerScale` uses `minPower: 0.4`.
  - Misfire happens below `misfireBelow: 0.3` condition: at random intervals of 1–3 s, `misfireSeconds = 0.15` and drive torque is 0 while it counts down.
  - Toe is added to the steer angle after smoothing.
  - Lamps follow `broken`.
- [ ] **Step 2: Velocity-jump severity.**
  - `beforeStep` stores each enabled car's linear velocity.
  - `afterStep` computes Δv = new − old − gravity·dt, then splits it into horizontal and vertical parts.
  - Effective jump = `|Δv_h| + landingWeight: 0.5 · max(0, Δv_up)`, less an own-force allowance of `ownAccel: 15` m/s² · dt.
  - Below `minDeltaV: 4.2` m/s nothing happens, which is about 15 km/h into a wall.
  - Above it, condition −= `damagePerDeltaV: 0.035` · (jump − `minDeltaV`).
  - These starting values meet the spec targets: about 120 km/h head-on burns, about three hits at 50 km/h burn, and a hit at about 30 km/h loses about 0.14.
  - Calibrate if the checks disagree.
- [ ] **Step 3: Locate the hit.**
  - Car chassis colliders get `ActiveEvents.CONTACT_FORCE_EVENTS` with a force-event threshold, so resting contacts don't flood the queue.
  - `afterStep` drains the queue. For an event on a car collider, it reads `world.contactPair(...)` solver contact points and converts the deepest one to the chassis frame.
  - With no event on a car that had a counted jump (landings, mostly), the hit point is the chassis edge opposite the horizontal Δv direction, or the bottom centre for a pure landing.
  - A counted jump only counts again after the jump has fallen back below `minDeltaV` for one step. This latch covers Review Focus 2.
- [ ] **Step 4: Zone effects.** For a counted hit at local `(x, z)` with jump `j`:
  - **Lamps:** if `j ≥ lampBreakDeltaV: 6`, a front hit (`z > halfExtents.z − 0.5`) breaks the headlight on its side, and a rear hit breaks the taillight on its side. Side is the sign of x, and both break when `|x| < 0.3`.
  - **Steering:** if the hit is within `wheelZoneRadius: 0.8` m of a front wheel, that wheel's toe += sign · `toePerDeltaV: 0.004` · (j − `minDeltaV`), capped at `maxToe: 0.06` rad. The sign is what makes the car pull toward the hit side.
  - **Condition:** reduced as in Step 2. When it reaches 0, phase becomes `'burning'`. Task 2 handles burning; until then a dead car just has no power.
- [ ] **Step 5: Lamp posts and debug.**
  - **Lamp posts:** each break calls `carDamage.hit(vehicle, lampPostHit: 0.03, 0, halfExtents.z)`.
  - **Debug:** a vehicle `Dano` folder with the config fields, read-only condition, lamps and toe for the current car, and buttons `Dano +25%` and `Consertar`.
- [ ] **Step 6: Checks.**
  - **Headless scratchpad, the car driven straight into a wall:**
    - at 12 km/h, condition stays 1;
    - at 30 km/h, about 0.86, plus a broken headlight only if j ≥ 6;
    - three times at 50 km/h, burning;
    - once at 120 km/h, burning.
    - Report each number.
  - **Headless, full throttle against the wall for 5 s after the 30 km/h hit:** condition unchanged.
  - **Headless, a front-corner hit:** the free car at 50 km/h with zero steer input drifts toward the hit side.
  - **Headless traffic sim:** 16 cars, 300 s, seeds 11, 23 and 37. AI cars with condition < 1 must be 0 unless they actually collided, and the average speed is unchanged from stage 11 within noise.
  - **Browser:** drive the benchmark route and the test track kerbs. Condition stays 1.
  - Run `npm run check`.
  - Commit.

### Task 2: Fire, explosion, wrecks and traffic reactions

**Files:**
- Create: `src/modules/vehicle/features/fire/` with `config.ts`, `carFire.ts` (the burn timer, blast physics and damage) and `fireView.ts` (pooled smoke puffs, fire glow with one light per burning car up to a pool of 2, and an expanding flash).
- Modify:
  - `src/modules/vehicle/model/vehicleView.ts`: `setWrecked(on: boolean)` swaps the body to `palette.wreckBody`.
  - `src/modules/vehicle/index.ts`.
  - `src/modules/traffic/traffic.ts`:
    - a car whose phase leaves `'running'` while AI-driven is parked;
    - its driver is reported through a new `onDriverOut(car: Car, x: number, z: number)` dependency;
    - never recycle a car whose phase is `'burning'`, and recycle wrecks only out of the frustum, as for parked cars.
  - `src/modules/player/features/enterExitCar/enterExitCar.ts`:
    - a wrecked car is not enterable;
    - add `eject(): void`, which puts the player on foot beside the car through the same exit-spot search, falling back to the car's top. Task 3 uses it for blasts and death.
  - `src/modules/pedestrians/`: `PedestrianWorld` gains `threats: readonly { x: number; z: number }[]` (burning cars) and `blast(x, z, radius, speed): void` on `Pedestrians`.
    - **Threats:** a pedestrian within `flee.threatRadius: 15` m of a threat flees from it.
    - **Blast:** a pedestrian within `radius` is knocked down with the existing knockdown launch, speed `speed · (1 − d/radius)` away from the centre, plus the existing lift.
  - `src/app/game.ts`:
    - step `carFire` after `carDamage.afterStep`;
    - wire `onBlast` to the player's `knockBack` (on foot), to `enterExitCar.eject()` plus knockback when the player sits in the exploding car, and to `pedestrians.blast`;
    - wire `onDriverOut` to `pedestrians.spawnFleeing`;
    - fill `threats`;
    - replace the player's own wreck (below).

**Interfaces (Produces):**

```ts
// vehicle/features/fire/carFire.ts
export interface Blast { x: number; y: number; z: number; radius: number; speed: number; source: Vehicle }
export interface CarFire {
  step(cars: readonly DamageCar[], dt: number): void;
  syncViews(cars: readonly { vehicle: Vehicle; view: VehicleView }[], alpha: number): void;
  ignite(vehicle: Vehicle): void;                    // debug button
  onBlast(listener: (blast: Blast) => void): void;
}
export function createCarFire(world: RAPIER.World, scene: Scene, damage: CarDamage, cfg: FireConfig): CarFire;
```

**Steps:**
- [ ] **Step 1: Smoke and burning.**
  - A running car below `smokeBelow: 0.6` condition puffs smoke from the hood, thicker as the condition falls.
  - A `'burning'` car accumulates `burnSeconds`. Smoke thickens, and fire shows from the start.
  - At `burnSeconds: 6` it explodes.
- [ ] **Step 2: Blast.**
  - **Cars:** every car body within `blastRadius: 10` m gets a velocity change of `blastSpeed: 9` m/s · (1 − d/r) away from the centre, plus a lift of `blastLift: 3` m/s · (1 − d/r). Apply it as an impulse scaled by the body mass.
  - **Damage:** each car gets `carDamage.hit(v, blastDamage: 1.2 · (1 − d/r)², ...)` at its point nearest the centre. Cars adjacent to the blast burn, so chains can happen.
  - **Source car:** it becomes `'wrecked'`, `setWrecked(true)`, lights all off, and gets its own lift of `selfLift: 4` m/s.
  - **Report:** `onBlast` fires once, with `speed: peopleBlastSpeed: 12`.
- [ ] **Step 3: Traffic.**
  - An AI car leaving `'running'` is parked through `park(car)` and its driver reported once through `onDriverOut`.
  - Wrecks and stalled cars stay in the car list, so perception brakes for them.
- [ ] **Step 4: Player's wrecked car.**
  - **When:** the player's own car is `'wrecked'`, the player is not in it, and it is outside the frustum and more than 60 m away.
  - **What:** it is repaired (`repair()`, `setWrecked(false)`) and placed at the original Ocean Drive spawn kerb.
  - **Never:** R doesn't repair.
- [ ] **Step 5: Debug.** Add an `Incendiar` button and the fire config in the `Dano` folder.
- [ ] **Step 6: Checks.**
  - **Headless, ignition:** ignite a car beside two parked cars and the player.
    - It explodes at 6 s.
    - The car 3 m away burns.
    - A car 8 m away loses some condition but runs.
    - The player at 5 m is knocked back.
    - Report the distances thrown.
  - **Headless, mid-lane wreck:** traffic sim with 16 cars for 300 s, one AI car ignited at 60 s mid-lane.
    - Its driver spawns fleeing.
    - 0 cars stuck for good.
    - The wreck is recycled only out of the frustum.
    - The burning car is never recycled.
  - **Browser:** crash to a fire, get out, watch it explode, walk away, and see the own car return at the kerb.
  - Run `npm run check`.
  - Commit.

### Task 3: Health model, player health, death and the HUD bar

**Files:**
- Create:
  - `src/shared/health/health.ts`: the model.
  - `src/modules/player/features/health/` with `config.ts` and `playerHealth.ts` (damage sources and regeneration).
  - `src/modules/player/features/death/death.ts`: the fade, respawn and refill flow.
  - `src/modules/hud/healthBar.ts`, with styles in `hud.css`.
- Modify:
  - `src/modules/player/features/carHitsPerson/carImpact.ts`: report each launch's relative speed through an `onHit(speed: number)` dependency.
  - `src/modules/player/index.ts`, `src/modules/player/features/debug/debugControls.ts`.
  - `src/modules/hud/hud.ts`: `HudState` gains `health: number | null`, where null hides the bar.
  - `src/app/game.ts`: wire the hurt sources and the death flow, and lock input while dead.

**Interfaces (Produces):**

```ts
// shared/health/health.ts
export interface HealthConfig { max: number; regenDelay: number; regenRate: number }
export interface Health {
  readonly value: number;          // 0..max
  readonly alive: boolean;
  hurt(amount: number): void;      // no-op when dead
  step(dt: number): void;          // regeneration after regenDelay without damage
  refill(): void;
}
export function createHealth(cfg: HealthConfig): Health;
export interface ImpactCurve { minSpeed: number; lethalSpeed: number; exponent: number }
export function impactDamage(speed: number, curve: ImpactCurve, max: number): number;   // 0 below minSpeed, max at lethalSpeed, max·((s−min)/(lethal−min))^exponent between
export function blastDamage(distance: number, lethalRadius: number, harmRadius: number, max: number): number;   // max inside lethalRadius, 0 beyond harmRadius, linear between
```

**Steps:**
- [ ] **Step 1: Model.** Implement `shared/health/health.ts`.
- [ ] **Step 2: Player sources.** Player health is `{ max: 100, regenDelay: 8, regenRate: 5 }`.
  - **Car hit on foot:** `impactDamage(speed, { minSpeed: 2.5, lethalSpeed: 16.7, exponent: 0.8 })`. At 30 km/h that takes about 55%, and at 60 km/h it kills.
  - **Blast:** `blastDamage(d, lethalRadius: 3, harmRadius: 7, 100)`. Beyond 7 m and inside the blast radius, the blast only throws.
  - **Crash while driving:** from `carDamage.onCrash` for the car the player drives, `impactDamage(deltaV, { minSpeed: 10, lethalSpeed: 40, exponent: 1 })`. A 120 km/h head-on hit (about 33 m/s) takes about 77% and never kills alone. A car smokes from 30 km/h, while the driver is unhurt below about 36 km/h.
- [ ] **Step 3: Death.**
  - At zero health, input is ignored.
  - If in a car, the player is ejected with `enterExitCar.eject()`. If entering, entering is cancelled.
  - A full-screen overlay fades to black over 0.6 s and holds 0.4 s.
  - Then `respawn.respawn()` runs, followed by `health.refill()`, and the overlay fades in over 0.6 s.
  - A death that starts while one is already running is ignored. This covers Review Focus 3.
- [ ] **Step 4: HUD.**
  - A slim bar labelled `Vida` sits with the HUD, filled with `palette.healthBar`, with width proportional to health.
  - It is hidden in `?bench`.
- [ ] **Step 5: Debug.** The player folder shows read-only health and the health config, with buttons `Ferir 25` and `Curar`.
- [ ] **Step 6: Checks.**
  - **Headless:**
    - a car at 30 km/h into the player leaves 40–70 health;
    - at 60 km/h it kills;
    - a blast at 2 m kills, at 5 m it hurts, and at 8 m it throws only;
    - driving into a wall at 30 km/h leaves 100, and at 120 km/h leaves 15–40;
    - after 8 s without damage, health rises at 5/s.
  - **Browser:**
    - die by being run over and see one fade, a respawn on the street, and full health;
    - use `Ferir` ×4 while entering a car;
    - blow up the car with the player inside;
    - the bench route leaves 100.
  - Run `npm run check`.
  - Commit.

### Task 4: Pedestrian health and death, docs

**Files:**
- Modify:
  - `src/modules/pedestrians/config.ts`: add `health: { max: 100, curve: { minSpeed: 2.5, lethalSpeed: 16.7, exponent: 0.8 }, lethalRadius: 3, harmRadius: 7 }`. Pedestrians don't regenerate.
  - `src/modules/pedestrians/model/pedestrian.ts`: `health: number` and a `'dead'` state.
  - `src/modules/pedestrians/features/knockdown/knockdown.ts`: a launch hurts by `impactDamage` of the relative speed, and `blast` hurts by `blastDamage`.
    - A pedestrian at 0 health finishes its fall and becomes `'dead'`: lying, capsule off, never getting up.
  - The pedestrians composer:
    - dead pedestrians have `obstructsTraffic` false once off the lanes, like stranded ones, and stay obstacles while on a lane;
    - they are a flee threat within `flee.threatRadius`;
    - they are recycled only out of the frustum;
    - health resets on spawn.
  - `src/modules/pedestrians/features/debug/debugControls.ts`: the health config, and a read-only count of dead pedestrians.
  - `README.md`:
    - one line on car damage, fire and explosions in the intro paragraph;
    - one line on health;
    - add to the Controls section that dying fades out and respawns on the nearest street.

**Steps:**
- [ ] **Step 1: Health and death.** Implement the modifications above.
- [ ] **Step 2: Checks.**
  - **Headless, hits:**
    - a car at 30 km/h launches a pedestrian, which gets up;
    - at 60 km/h it stays dead;
    - a blast at 2 m kills;
    - at 8 m it knocks down only.
  - **Headless, sims:** 16 cars and 24 pedestrians, 300 s, seeds 11, 23 and 37. Report:
    - 0 pedestrian deaths and 0 car–pedestrian contacts from AI traffic;
    - average speed and longest wait within the stage 11 numbers;
    - ms per step.
  - **Browser:**
    - run over a pedestrian at speed and see it stay down and others flee;
    - walk out of view and back, and it is gone.
  - Run `npm run check`.
  - Commit.
