# On Foot: Walk, Jump, Enter and Exit the Car Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The player can get out of the car and move through the city on foot: walk, run, jump, climb curbs and steps, swim, and climb out of the water. They walk up to the car and get back in. The car and the person interact physically. Visuals stay placeholder: a capsule with a facing marker. The owner asked for all the physics and interactions first.

**Architecture:**
- **Player body.** A kinematic capsule driven by Rapier's `KinematicCharacterController`. Gravity, jumping, swimming and knockback are integrated in our own code at the fixed 60 Hz step.
- **Modes.** `game.ts` gains a two-state mode, `foot | car`. Exactly one of the player and the vehicle takes input. The vehicle always keeps simulating; on foot it gets a "parked" input with the handbrake on.
- **Collision groups.** The car's chassis and wheel rays ignore the player capsule. The player's controller still treats the car as an obstacle. So the car can never stop dead against a person: a fast car knocks the player back instead.
- **Camera.** The chase camera gains an on-foot mode: closer, lower and orbiting the player.

**Tech Stack:** Rapier 0.21 (`KinematicCharacterController`, collision groups, `intersectionsWithShape`), three, TypeScript strict.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md` listed "people on foot, entering or leaving the car" as v1 non-goals. v1 is complete. The owner asked for this on 2026-11-24 as the first post-v1 feature: "add a player … walk and jump, and enter in the car"; option 1, a procedural figure; physics and interactions before visuals. The spec's Intent ("a foundation that can grow into a full game (on-foot play …)") and its constraints still bind.

## Global Constraints

- Fixed 60 Hz physics with render interpolation, like the vehicle. No per-step allocation in hot paths.
- All tuning values live in one config file, `src/player/playerConfig.ts`, and are editable live in the debug panel (it walks config objects the way it does for the car).
- Keyboard and gamepad both work. Keys:
  - WASD / arrows: move.
  - Shift: run.
  - Space: jump on foot, handbrake in the car.
  - F: enter or exit the car.
  - R: reset.
- Gamepad:
  - Left stick: move.
  - A (button 0): jump.
  - LB (button 4): run.
  - X (button 2): enter or exit.
  - Y: reset.
  - Right stick: camera.
- pt-BR UI copy: `F — entrar no carro`, `Pare o carro para sair`, `Sem espaço para sair`.
- Code is English. Near-zero comments. No dead code. Palette tokens only. The placeholder figure uses `palette.cream` body and `palette.coral` marker.
- No automated tests. The gate is `npm run check`. Behavior is checked with throwaway headless Rapier scripts in the scratchpad, and in the browser.
- `?bench` keeps starting in the car and driving as today. `?pista` supports walking too, with no water there.
- Coordinates: +X east, +Z south, +Y up; yaw 0 = facing −Z.

## Review Focus

1. **Entering or leaving at the wrong moment.**
   - Pressing F while the car is rolling, upside down or in the water must resolve to one clear outcome: refuse with a hint, or exit to a safe spot.
   - It must never leave the player inside geometry or below the ground.
   - Owned by Task 2.
2. **The car runs over the player.** No physics explosion, no car stopping dead. The player is knocked away and recovers. Owned by Task 3.
3. **Walking off the coast or the map edge.** The player swims, can climb back out where the ledge is low, and otherwise can press R or get respawned. Owned by Task 1.
4. **Mode switches during respawn and reset.** R in either mode affects only the active body. Falling below the limit in either mode respawns that body. Owned by Tasks 1 and 2.
5. **Wheel rays and the player.** The suspension must never "drive over" the capsule as if it were ground, and must never be lifted by it. Owned by Task 3.

---

### Task 1: Player controller, on-foot camera, foot mode

**Files:**
- Create: `src/player/playerConfig.ts`, `src/player/player.ts`, `src/player/playerView.ts`
- Modify: `src/core/input.ts`, `src/camera/chaseCamera.ts`, `src/game.ts`, `src/debug/debugPanel.ts`, `src/ui/hud.ts`, `README.md`

**Interfaces:**
- **`input.ts`.** It also returns `FootInput { moveX: number; moveZ: number; run: boolean; jump: boolean; interact: boolean; reset: boolean }`. `moveX`/`moveZ` are in [−1, 1] in camera space, with forward = −moveZ. `DriverInput` gains `interact: boolean`. One `read()` returns both, e.g. `{ driver, foot }`. Update `NEUTRAL_INPUT` and the bench usage.
- **`playerConfig.ts`.** `PlayerConfig` with starting values:
  - capsule radius 0.3, half-height 0.6 (1.8 m tall);
  - walk 1.6 m/s, run 5.5 m/s;
  - ground acceleration 14 m/s², air acceleration 3 m/s²;
  - gravity 9.81;
  - jump speed 3.2 m/s (about 0.5 m jump);
  - coyote time 0.1 s, jump buffer 0.12 s;
  - controller offset 0.02;
  - autostep max 0.3 m, min width 0.2 m;
  - max slope climb 45°, min slope slide 50°;
  - snap to ground 0.3 m;
  - turn rate 10 rad/s;
  - swim speed 1.2 m/s, swim surface depth 1.2 m (capsule centre below the water level when floating);
  - ledge climb max 0.7 m above the water.
- **`player.ts`.** `createPlayer(world, cfg, spawn: {x, y, z, yaw}, waterLevel: number | null)` returns:
  ```ts
  {
    body: RAPIER.RigidBody;            // kinematicPositionBased
    collider: RAPIER.Collider;         // capsule
    step(input: FootInput, cameraYaw: number, dt: number): void;
    placeAt(x: number, z: number, yaw: number): void;   // ground raycast like vehicle.placeAt
    setActive(active: boolean): void;  // inactive = removed from simulation (collider disabled), hidden
    readonly grounded: boolean;
    readonly swimming: boolean;
    readonly velocity: { x: number; y: number; z: number };
    readonly yaw: number;
  }
  ```
- **Movement.** The desired horizontal velocity comes from the input, rotated by `cameraYaw`. Current velocity accelerates toward it: ground or air acceleration, and when swimming, the swim speed with ground acceleration. Vertical velocity comes from gravity, a jump (grounded or within coyote time, consuming the buffered press) and a swim float. Then `controller.computeColliderMovement(collider, velocity·dt, …)` runs, the body moves with `setNextKinematicTranslation`, and when the computed movement was blocked, the matching velocity component is zeroed.
- **Facing.** Yaw turns toward the movement direction at the turn rate.
- **Swimming.** It starts when the capsule centre is below `waterLevel − 0.2` and there is no ground under the feet. Gravity is replaced by a spring that holds the centre at `waterLevel − swimSurfaceDepth`, there is no jump, and the speed is the swim speed.
- **Ledge climb.** While swimming and pushing into a wall whose top is at most `ledgeClimbMax` above the water, a shape cast or raycast down just past the wall finds its top. The player is lifted onto it over 0.4 s.
- **Fall limit.** Below `FALL_LIMIT_Y` (−3.5) the player respawns on the nearest open street, using the existing `resetVehicle`-style logic with `isOpenStreet`.
- **`playerView.ts`.** A capsule mesh in `palette.cream` plus a small `palette.coral` box at chest height in front, showing facing. It casts and receives shadows and interpolates between physics snapshots like the vehicle view.
- **`chaseCamera.ts`.** Add `setMode('car' | 'foot')`.
  - Foot mode: distance about 4 m, look-at height 1.5 m above the capsule centre, no speed-based pull-back.
  - Mouse drag and right stick orbit as today. The auto-return swings behind the player's facing only while they move.
  - Expose `yaw(): number` for camera-relative movement.
  - Mode changes blend over 0.5 s.
- **`game.ts`.**
  - `mode: 'foot' | 'car'`, starting `'foot'` with the player standing 2 m left of the car's driver door. `?bench` starts `'car'`.
  - In foot mode the vehicle steps with `PARKED_INPUT` (handbrake true, everything else 0), the player steps with the foot input, and R resets the player.
  - In car mode it works as today, with the player inactive.
  - The HUD shows the place and clock in both modes. In foot mode speed shows the player's speed and gear shows `—`.
- **Debug panel.** A `Player` folder built from `PlayerConfig`.

- [ ] **Step 1:** Input split and config.
- [ ] **Step 2:** `player.ts`: walking, running, jumping, slopes, autostep, swimming, ledge climb and respawn.
- [ ] **Step 3:** `playerView.ts`, camera foot mode, and the `game.ts` foot mode. For now the only way into the car is F, which Task 2 adds. Until then, wire a temporary F that does nothing.
- [ ] **Step 4: Headless check.** A throwaway Node script with a Rapier world, ground plane, 0.12 m curb, 0.5 m box, 40° and 55° ramps, a 0.3 m-thick wall and a water level. Expected:
  - Walks over the 0.12 m curb without stopping.
  - Blocked by the 0.5 m box but can jump onto it: peak jump about 0.45–0.6 m.
  - Climbs the 40° ramp and slides down the 55° one.
  - Run speed is reached in under 0.6 s.
  - Floats with the head above water.
  - Climbs out where the ledge is 0.3 m above the water.
  - No NaN.

  If `src` imports fail in Node, replicate the controller setup and say so.
- [ ] **Step 5: Browser check.** Use your own `npx vite --port 5299 --strictPort`; never stop the server on 5199.
  - Walk and run along Ocean Drive, step onto sidewalks, jump.
  - Walk into the sea, swim, climb out at the beach edge.
  - R respawns the player.
  - `?pista` works.
  - FPS unchanged.
  - `npm run check` is green.
- [ ] **Step 6:** Hand back uncommitted. Message: `feat(player): on-foot character controller with walking, jumping and swimming`.

### Task 2: Entering and exiting the car

**Files:**
- Create: `src/player/carDoor.ts`
- Modify: `src/game.ts`, `src/ui/hud.ts`, `src/ui/hud.css`, `src/camera/chaseCamera.ts` (only if needed), `README.md`

**Interfaces:**
- `carDoor.ts`:
  - `driverDoorPoint(vehicle, cfg): {x, y, z}`: car-local `(−halfExtents.x − 0.45, 0, −0.3)` in world space.
  - `exitCandidates(vehicle, cfg)`: driver side, then passenger side `(+halfExtents.x + 0.45, 0, −0.3)`, then behind the car `(0, 0, halfExtents.z + 0.6)`.
  - `findExitSpot(world, candidates, capsule): {x, y, z} | null`: tests each candidate with `world.intersectionsWithShape` (the capsule, excluding the car), lifted to ground height by a downward ray. It returns the first free spot.
- **Enter.** On foot, F works when the player is within 2.5 m of the driver door point and the car's speed is under 2 m/s.
  - Over 0.6 s the player moves to the door point (kinematic lerp, input ignored).
  - Then the player goes inactive, mode becomes `'car'`, the camera blends to car mode, and the parked input is released.
  - If the car is too fast, nothing happens; no hint is needed.
- **Exit.** In the car, F works when the car's speed is under 3 m/s.
  - Otherwise the HUD shows `Pare o carro para sair` for 2 s.
  - With no free exit spot, show `Sem espaço para sair`. Upside-down or submerged cars still exit to a found spot, or a spot on the nearest open street if every candidate fails while the car is in the water (Review Focus 1).
  - On exit, the player goes active at the spot facing away from the car, and mode becomes `'foot'`. The vehicle gets the parked input, so the handbrake holds it.
- **HUD hint.** On foot within range of the door, show `F — entrar no carro`, bottom centre, glass style using the existing HUD tokens.
- **Reset in each mode.** R resets only the active body. In car mode, the player stays inactive and moves with the car (Review Focus 4).

- [ ] **Step 1:** `carDoor.ts` and the enter/exit state machine in `game.ts`: states `foot`, `entering` (0.6 s), `car`.
- [ ] **Step 2:** HUD hints.
- [ ] **Step 3: Browser check.**
  - Enter and exit 10 times at different spots: next to a wall (driver side blocked, so the player exits on the passenger side), parked at the curb, after a crash on the car's side, and floating in the sea.
  - Pressing F at 50 km/h shows the hint.
  - The camera blends smoothly each time.
  - `npm run check` is green.
- [ ] **Step 4:** Hand back uncommitted. Message: `feat(player): enter and exit the car`.

### Task 3: Car and player physical interaction

**Files:**
- Modify: `src/player/player.ts`, `src/vehicle/vehicle.ts`, `src/physics/physicsWorld.ts` (collision group constants), `src/game.ts`, `src/debug/debugPanel.ts`

**Interfaces:**
- **Collision groups**, in a `src/physics/collisionGroups.ts` module or in `physicsWorld.ts`:
  - `GROUP_WORLD`, `GROUP_CAR`, `GROUP_PLAYER`.
  - The car chassis collider's filter excludes `GROUP_PLAYER`.
  - The wheel suspension raycasts and `placeAt` rays exclude `GROUP_PLAYER` (Review Focus 5).
  - The player's controller movement query includes world and car, so the car is a wall to walk around.
- **Knockback.** Each step in foot mode, if the car's chassis shape intersects the player capsule and the car's velocity relative to the player is above 2.5 m/s, the player gets an external velocity:
  - Horizontal: the car's velocity × 0.9, plus 2 m/s pushed away from the car's centre line.
  - Vertical: +3 m/s.
  - The player is stunned for 1.2 s: no input, gravity and air drag only, then control returns.
  - Slower contact simply pushes the player aside by the controller's depenetration, or pushes them in the car's velocity direction.
  - Use `world.intersectionsWithShape` or a contact query on the chassis cuboid.
- **No feedback onto the car.** The car feels nothing, so its physics are unchanged (Review Focus 2).
- **Pushing back.** The player pushing the car: the controller's `setApplyImpulsesToDynamicBodies(true)` with `characterMass` 80. A walking player barely nudges a 1400 kg car with the handbrake on, which is realistic.

- [ ] **Step 1:** Collision groups and filters.
- [ ] **Step 2:** Knockback and stun.
- [ ] **Step 3: Headless check.**
  - A car at 30 km/h into a standing player: the player gets thrown about 2–6 m, and the car's speed drops by less than 2%.
  - A wheel passing over the player's position never registers a ray hit on the capsule.
- [ ] **Step 4: Debug launch.** The player is inactive while driving, so the only way to see a hit in the browser is to send the empty car at the player. Add a debug-panel button in the `Player` folder: `Lançar carro no jogador`. It sets the parked car's linear velocity to 8 m/s toward the player, in the horizontal plane, and releases the parked handbrake for 2 s.
- [ ] **Step 5: Browser check.**
  - Stand in front of the parked car and press the launch button. The player is thrown and recovers after the stun, and the car keeps rolling without stopping dead.
  - Walk into the parked car: you are blocked or nudge it slightly.
  - `npm run check` is green.
- [ ] **Step 6:** Hand back uncommitted. Message: `feat(player): car and pedestrian physics interaction`.
