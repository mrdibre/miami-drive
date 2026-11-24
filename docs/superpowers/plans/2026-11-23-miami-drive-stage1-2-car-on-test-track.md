# Miami Drive — Stages 1–2: Scaffold and Car on a Test Track — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser game where the owner drives one car with realistic-core, forgiving physics on a flat test track, with chase camera, HUD and a live tuning panel — ending at the owner's test-drive checkpoint.

**Architecture:** Plain TypeScript modules, no framework. Physics math (tires, suspension, drivetrain, assists, steering) lives in pure functions with unit tests; `vehicle.ts` composes them on a Rapier rigid body stepped at a fixed 60 Hz; rendering (three.js WebGPU) only reads physics state and interpolates. The city, day cycle and art passes are later plans.

**Tech Stack:** Vite 8.3.5, TypeScript 7.0.2 (strict), three 0.187.0 (`three/webgpu`, `three/tsl`), @dimforge/rapier3d-compat 0.21.0, lil-gui 0.21.0, Vitest 5.1.0, @fontsource/inter 5.3.0, @fontsource/poiret-one 5.3.0.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md` (build-order steps 1 and 2).

## Global Constraints

- **Owner decision (2026-11-23): no automated tests.** Skip every test-writing and test-running step. The test cases below are behavior requirements the code must meet; reviewers check them by reading the code, and the car targets are checked in the browser with the telemetry panel. Quality gate: `npm run check` = `npm run typecheck && npm run build`.

- Exact versions above, pinned without `^`/`~` in `package.json`.
- Physics fixed step `1/60` s, decoupled from rendering; render interpolates between the last two physics states.
- Coordinates: meters, +X east, +Z south, +Y up. Car forward is local −Z (three.js camera convention).
- Render pixel ratio `Math.min(devicePixelRatio, 1.5)`; tone mapping AgX.
- Target: ≥30 FPS on Apple M5 Pro, desktop Chrome, default preset.
- Car feel targets (assists on, flat dry track): 0–100 km/h in 5–6 s, 100–0 km/h in 33–40 m, peak lateral grip 0.9–1.0 g.
- Assists ABS, traction control, stability control: on by default, each toggleable.
- All tuning values live in `src/vehicle/carConfig.ts` and are editable live in the debug panel.
- HUD copy is pt-BR. Debug panel (developer tool) is English. Code, identifiers, commits English.
- Palette tokens (from spec): cream `#f4ece2`, blush `#f2c1b5`, mint `#8fd1cf`, sunset orange `#ff9f45`, coral `#e2557a`, violet `#5b2d78`, glass `#141620`.
- Fonts bundled locally via @fontsource; no CDN requests at runtime.
- No comments beyond a *why* the code can't express. No AI attribution in commits.
- Screenshots and scratch files go to the scratchpad, never into the repo.

## Review Focus

1. **Frame-time spike** (tab hidden then shown, debugger pause): the car must not teleport or explode — stepper caps at 5 substeps and drops the remainder. Test in Task 1.
2. **Car at rest jittering or creeping** (low-speed slip singularity): parked with no input it stays within 2 cm over 10 s. Test in Task 8.
3. **Reversing:** holding brake at a standstill engages reverse; in reverse, throttle brakes. Test in Task 6.
4. **Stuck keys after alt-tab:** window blur or hidden tab clears all held keys, so throttle is never stuck on. Test in Task 3.
5. **Car on its roof:** `R` puts it upright on the ground at its current x/z with zero velocity. Test in Task 8.

---

### Task 1: Project scaffold, fixed stepper, game clock

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `.gitignore`, `README.md`, `src/main.ts` (placeholder that renders nothing yet), `src/theme/palette.ts`, `src/core/fixedStepper.ts`, `src/core/gameClock.ts`
- Test: `src/core/fixedStepper.test.ts`, `src/core/gameClock.test.ts`

**Interfaces:**
- Produces:
  - `createFixedStepper(stepSeconds = 1/60, maxSteps = 5): { advance(dtSeconds: number): { steps: number; alpha: number } }`
  - `interface GameClock { hour: number; timeScale: number; advance(realSeconds: number): void; setHour(hour: number): void }`
  - `createGameClock(opts?: { startHour?: number; realMinutesPerDay?: number }): GameClock` — defaults `startHour: 19`, `realMinutesPerDay: 48`.
  - `palette` const object with keys `cream, blush, mint, sunsetOrange, coral, violet, glass` (hex strings from Global Constraints).

- [ ] **Step 1: Initialize the repo and tooling**

`git init`; `.gitignore` with `node_modules/`, `dist/`, `.DS_Store`. `package.json` scripts: `dev` (`vite`), `build` (`vite build`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`), `check` (`npm run typecheck && npm run test`). `tsconfig.json`: `strict`, `target`/`module` `ESNext`, `moduleResolution` `bundler`, `lib` `["ESNext","DOM"]`, `types` `["vite/client"]`. `vite.config.ts`: `build.target: 'esnext'`; Vitest `environment: 'node'`. `README.md`: three lines — what it is, `npm install`, `npm run dev`, `npm run check`. `npm install`.

- [ ] **Step 2: Write failing tests**

```ts
// fixedStepper.test.ts
test('accumulates partial steps', () => {
  const s = createFixedStepper(1/60, 5);
  expect(s.advance(1/120)).toEqual({ steps: 0, alpha: 0.5 });
  expect(s.advance(1/120).steps).toBe(1);
});
test('caps a huge frame at maxSteps and drops the rest', () => {
  const s = createFixedStepper(1/60, 5);
  expect(s.advance(3)).toEqual({ steps: 5, alpha: 0 });
  expect(s.advance(0).steps).toBe(0);
});
// gameClock.test.ts
test('a full day takes 48 real minutes', () => {
  const c = createGameClock({ startHour: 0 });
  c.advance(24 * 60);
  expect(c.hour).toBeCloseTo(12, 6);
});
test('wraps past midnight', () => {
  const c = createGameClock({ startHour: 23.5 });
  c.advance(120); // 1 game hour
  expect(c.hour).toBeCloseTo(0.5, 6);
});
test('timeScale multiplies and setHour wraps', () => {
  const c = createGameClock({ startHour: 0 });
  c.timeScale = 2; c.advance(60);
  expect(c.hour).toBeCloseTo(1, 6);
  c.setHour(25); expect(c.hour).toBeCloseTo(1, 6);
  c.setHour(-1); expect(c.hour).toBeCloseTo(23, 6);
});
```

- [ ] **Step 3: Run `npm test` — expect FAIL (modules missing)**

- [ ] **Step 4: Implement `fixedStepper.ts`, `gameClock.ts`, `palette.ts`**

Stepper: accumulator; when `floor(acc/step) > maxSteps`, return `maxSteps` and reset accumulator to 0. Use a small epsilon so `1/120 + 1/120` yields one step.

- [ ] **Step 5: Run `npm run check` — expect PASS**

- [ ] **Step 6: Commit** — `git add -A && git commit -m "chore: scaffold project with fixed stepper and game clock"` (include the existing `docs/` folder in this first commit).

---

### Task 2: Renderer and test track scene

**Files:**
- Create: `src/render/renderer.ts`, `src/physics/physicsWorld.ts`, `src/world/testTrack.ts`, `src/game.ts`
- Modify: `src/main.ts`, `index.html`
- Test: `src/world/testTrack.test.ts`

**Interfaces:**
- Consumes: `createFixedStepper`, `createGameClock` (Task 1).
- Produces:
  - `createRenderer(host: HTMLElement): Promise<{ renderer: WebGPURenderer; scene: Scene; camera: PerspectiveCamera }>` — awaits `renderer.init()`, AgX, pixel ratio cap, resize listener, camera fov 60, near 0.1, far 3000.
  - `createPhysicsWorld(): Promise<RAPIER.World>` — `await RAPIER.init()`, gravity `(0, -9.81, 0)`, `world.timestep = 1/60`.
  - `addTestTrackColliders(world: RAPIER.World): void` — fixed ground cuboid half-extents `(1000, 0.5, 1000)` with top surface at `y = 0`; four 1 m-high boundary walls at ±1000; friction 1.0.
  - `createTestTrackScene(): Group` — ground with a TSL grid material (1 m minor / 10 m major lines, so speed is readable), a 100 m braking straight with lines every 10 m from z=0 to z=−100, a 30 m-radius skid-pad circle centered at `(60, 0, 0)`, and ~30 cones along a slalom; hemisphere + directional light (fixed daytime; the day cycle is a later plan).
  - `startGame(host: HTMLElement): Promise<void>` in `game.ts` — owns the loop: `requestAnimationFrame`, stepper, `world.step()`, render.

- [ ] **Step 1: Write failing test**

```ts
test('test track ground holds a ray cast from above at y=0', async () => {
  const world = await createPhysicsWorld();
  addTestTrackColliders(world);
  world.step();
  const hit = world.castRay(new RAPIER.Ray({ x: 5, y: 10, z: -20 }, { x: 0, y: -1, z: 0 }), 50, true);
  expect(hit?.timeOfImpact).toBeCloseTo(10, 3);
});
```

- [ ] **Step 2: Run `npm test` — expect FAIL**

- [ ] **Step 3: Implement the four modules and wire `main.ts` → `startGame(document.getElementById('app')!)`**

If `createRenderer` throws, `main.ts` replaces the page body with the pt-BR message: `Não foi possível iniciar o gráfico 3D. Use a versão mais recente do Chrome.`

- [ ] **Step 4: Run `npm run check` — expect PASS**

- [ ] **Step 5: Visual check** — `npm run dev`, open in Chrome, confirm the grid, braking lines, skid pad and cones render; take a screenshot to the scratchpad. FPS counter comes in Task 10; confirm smoothness by eye.

- [ ] **Step 6: Commit** — `feat: render test track with WebGPU and Rapier ground`

---

### Task 3: Driver input

**Files:**
- Create: `src/core/input.ts`
- Test: `src/core/input.test.ts`

**Interfaces:**
- Produces:
  - `interface DriverInput { throttle: number; brake: number; steer: number; handbrake: boolean; reset: boolean }` — throttle/brake 0..1, steer −1 (left) .. +1 (right).
  - `keyboardToInput(pressed: ReadonlySet<string>): DriverInput` — `KeyboardEvent.code`s: `KeyW`/`ArrowUp` throttle, `KeyS`/`ArrowDown` brake, `KeyA`/`ArrowLeft` steer −1, `KeyD`/`ArrowRight` steer +1 (both → 0), `Space` handbrake, `KeyR` reset.
  - `gamepadToInput(pad: { axes: readonly number[]; buttons: readonly { value: number; pressed: boolean }[] } | null): DriverInput | null` — standard mapping: `axes[0]` steer with deadzone 0.1 rescaled to full range, `buttons[7].value` throttle, `buttons[6].value` brake, `buttons[1]` handbrake, `buttons[3]` reset. `null` pad → `null`.
  - `mergeInputs(a: DriverInput, b: DriverInput | null): DriverInput` — max of throttle/brake, steer of larger magnitude, OR of booleans.
  - `createInputSource(target: Window): { read(): DriverInput; dispose(): void }` — keydown/keyup into a Set; clears the Set on `blur` and on `visibilitychange` when hidden; polls `navigator.getGamepads()[0]`; `preventDefault` on arrow keys and Space.

- [ ] **Step 1: Write failing tests** — `keyboardToInput(new Set(['KeyW','KeyA']))` → `{throttle:1, brake:0, steer:-1, handbrake:false, reset:false}`; `KeyA`+`KeyD` → steer 0; gamepad `axes[0]=0.05` → steer 0, `axes[0]=0.55` → steer ≈ 0.5; disconnected (`null`) → `null`; `mergeInputs` picks steer −0.8 over 0.3. Stuck-key test: build a minimal `EventTarget` stand-in for `window`, dispatch `keydown KeyW`, then `blur`, then `read().throttle` is 0.
- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement `input.ts`**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Commit** — `feat: keyboard and gamepad driver input`

---

### Task 4: Car config and tire model

**Files:**
- Create: `src/vehicle/carConfig.ts`, `src/vehicle/tire.ts`
- Test: `src/vehicle/tire.test.ts`

**Interfaces:**
- Produces:
  - `type WheelId = 'FL' | 'FR' | 'RL' | 'RR'` (array index order 0..3 everywhere).
  - `interface PacejkaCurve { B: number; C: number; E: number }`
  - `interface TireConfig { mu: number; nominalLoad: number; loadSensitivity: number; longitudinal: PacejkaCurve; lateral: PacejkaCurve; lowSpeed: number }`
  - `magicFormula(slip: number, c: PacejkaCurve): number` — `sin(C·atan(B·x − E·(B·x − atan(B·x))))`, peak 1.
  - `slipRatio(wheelSurfaceSpeed: number, groundSpeedLong: number, lowSpeed: number): number` — `(ωr − v) / max(|v|, lowSpeed)`.
  - `slipAngle(vLong: number, vLat: number, lowSpeed: number): number` — `atan2(vLat, max(|vLong|, lowSpeed))`, radians.
  - `tireForces(s: { slipRatio: number; slipAngle: number; load: number }, cfg: TireConfig): { fx: number; fy: number }` — `fy` opposes slip angle. Effective mu: `mu · (1 − loadSensitivity · (load/nominalLoad − 1))`. Combined slip via friction ellipse: compute pure `fx0`, `fy0` at peak `muEff·load`; if `(fx0/Fmax)² + (fy0/Fmax)² > 1`, scale both by the same factor onto the ellipse. `load ≤ 0` → zero forces.
  - `interface CarConfig` with sections `chassis, wheels, suspension, tire, engine, gearbox, differential, brakes, steering, assists` and `export const defaultCarConfig: CarConfig`. Starting values (owner tunes later):
    - chassis: mass 1400 kg, collider half-extents (0.9, 0.35, 2.2), center of mass 0.45 m above ground at rest, principal inertia derived from a box of the full car dimensions.
    - wheels: wheelbase 2.6 m, track 1.6 m, radius 0.34 m, inertia 1.2 kg·m², mount height 0.0 relative to body origin.
    - suspension: rest length 0.35 m, travel 0.2 m, stiffness F/R 45000/50000 N/m, damping F/R 4500/4800 N·s/m, anti-roll F/R 12000/8000 N/m.
    - tire: mu 1.0, nominalLoad 3500 N, loadSensitivity 0.1, lowSpeed 3 m/s, curve coefficients chosen to satisfy the tests below.
    - steering: maxAngleDeg 32, speedFalloff 25 m/s, rateIn 2.5 /s, rateOut 4 /s.
    - engine/gearbox/differential/brakes/assists: values listed in Tasks 6 and 7.

- [ ] **Step 1: Write failing tests**

```ts
const cfg = defaultCarConfig.tire;
test('no slip, no force', () => {
  expect(tireForces({ slipRatio: 0, slipAngle: 0, load: 3500 }, cfg)).toEqual({ fx: 0, fy: 0 });
});
test('lateral peak sits between 5° and 10° and equals mu·load within 2%', () => {
  const samples = range(0, 30, 0.1).map(d => ({ d, fy: Math.abs(tireForces({ slipRatio: 0, slipAngle: d * Math.PI/180, load: 3500 }, cfg).fy) }));
  const peak = maxBy(samples, s => s.fy);
  expect(peak.d).toBeGreaterThanOrEqual(5); expect(peak.d).toBeLessThanOrEqual(10);
  expect(peak.fy).toBeCloseTo(3500 * cfg.mu, -2);
  expect(samples.at(-1)!.fy).toBeGreaterThan(0.7 * peak.fy);
});
test('longitudinal peak sits between 0.08 and 0.15 slip ratio', () => { /* same shape, slip 0..1 step 0.005; at 1.0 still > 0.7·peak */ });
test('fy opposes slip angle', () => {
  expect(tireForces({ slipRatio: 0, slipAngle: 0.05, load: 3500 }, cfg).fy).toBeLessThan(0);
});
test('combined slip stays inside the friction ellipse', () => {
  const f = tireForces({ slipRatio: 0.12, slipAngle: 0.14, load: 3500 }, cfg);
  expect(Math.hypot(f.fx, f.fy)).toBeLessThanOrEqual(3500 * cfg.mu * 1.001);
});
test('double load gives less than double grip', () => {
  const f1 = tireForces({ slipRatio: 0, slipAngle: 0.14, load: 3500 }, cfg).fy;
  const f2 = tireForces({ slipRatio: 0, slipAngle: 0.14, load: 7000 }, cfg).fy;
  expect(Math.abs(f2)).toBeLessThan(2 * Math.abs(f1));
});
test('slip helpers do not blow up at standstill', () => {
  expect(Number.isFinite(slipRatio(0.5, 0, 3))).toBe(true);
  expect(slipAngle(0, 0, 3)).toBe(0);
});
```
(`range`/`maxBy` are tiny local helpers in the test file.)

- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement `tire.ts` and `carConfig.ts`; pick Pacejka B/C/E that pass**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Commit** — `feat: Pacejka tire model and car config`

---

### Task 5: Suspension, wheel spin, steering

**Files:**
- Create: `src/vehicle/suspension.ts`, `src/vehicle/steering.ts`
- Test: `src/vehicle/suspension.test.ts`, `src/vehicle/steering.test.ts`

**Interfaces:**
- Consumes: `CarConfig` (Task 4).
- Produces:
  - `springForce(compression: number, compressionVelocity: number, s: { stiffness: number; damping: number }): number` — `k·x + c·v`, clamped ≥ 0 (a spring can't pull the wheel down).
  - `antiRollForces(compLeft: number, compRight: number, stiffness: number): { left: number; right: number }` — `k·(L − R)` added to left, subtracted from right.
  - `integrateWheelSpin(omega: number, w: { driveTorque: number; brakeTorque: number; tireFx: number; radius: number; inertia: number; dt: number }): number` — `ω += (T_drive − T_tire − T_brake·sign(ω)) / I · dt` with `T_tire = fx·r`; brake torque alone never flips the sign of ω (clamp to 0 instead).
  - `maxSteerAngle(speedMs: number, cfg: CarConfig['steering']): number` — radians, `maxAngleDeg / (1 + |v| / speedFalloff)`.
  - `smoothSteer(current: number, target: number, dt: number, cfg: CarConfig['steering']): number` — moves toward target at `rateIn`, but at `rateOut` when target is 0 or opposite in sign to current; never overshoots.

- [ ] **Step 1: Write failing tests** — `springForce(0.1, 0, {stiffness:45000, damping:4500})` = 4500; `springForce(-0.05, -2, …)` = 0; `antiRollForces(0.15, 0.05, 12000)` = `{left: 1200, right: -1200}`; braking a wheel spinning at 2 rad/s with 3000 N·m over 1/60 s returns 0, not negative; drive torque 300 N·m, inertia 1.2, dt 1/60, no tire force → ω increases by 4.1667; `maxSteerAngle(0)` = 32° in rad, `maxSteerAngle(25)` = 16° in rad; `smoothSteer(0, 1, 0.1)` = 0.25; `smoothSteer(0.5, 0, 0.1)` = 0.1; `smoothSteer(0.95, 1, 0.1)` = 1.
- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement both modules**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Commit** — `feat: suspension, wheel spin and steering shaping`

---

### Task 6: Drivetrain

**Files:**
- Create: `src/vehicle/drivetrain.ts`
- Modify: `src/vehicle/carConfig.ts` (engine, gearbox, differential, brakes values)
- Test: `src/vehicle/drivetrain.test.ts`

**Interfaces:**
- Consumes: `CarConfig` (Task 4).
- Produces:
  - `interface DrivetrainState { gear: number; rpm: number }` — gear −1 reverse, 0 neutral, 1..6.
  - `engineTorque(rpm: number, throttle: number, cfg: CarConfig['engine']): number` — linear interpolation over `torqueCurve`, times throttle; above `redline` the drive torque is 0 (rev limiter); with throttle released, engine braking `−engineBrakeNm · (rpm / redline)`.
  - `engineRpm(drivenWheelOmega: number, gear: number, throttle: number, cfg: CarConfig): number` — wheel-derived rpm `|ω|·ratio·final·60/2π`; clutch: if that is below `clutchEngageRpm` (2000), use `max(idle, clutchEngageRpm · throttle + idle·(1−throttle))` instead, so the car launches.
  - `autoShift(state: DrivetrainState, cfg: CarConfig['gearbox']): number` — up at `upshiftRpm` 6500 (max gear 6), down at `downshiftRpm` 2500 (min gear 1); reverse and neutral untouched.
  - `resolvePedals(pedals: { throttle: number; brake: number }, forwardSpeedMs: number, gear: number): { throttle: number; brake: number; gear: number }` — at `|v| < 1 m/s`: brake only → gear −1; throttle only → gear 1. In reverse, brake pedal drives and throttle pedal brakes.
  - `driveTorqueAtWheels(engineNm: number, gear: number, cfg: CarConfig['gearbox']): number` — `engineNm · ratio · final · efficiency`, negative in reverse, 0 in neutral.
  - `splitLsd(total: number, omegaLeft: number, omegaRight: number, cfg: CarConfig['differential']): { left: number; right: number }` — open split `total/2` each, plus viscous transfer `lockCoeff · (ωR − ωL)` from faster to slower wheel, transfer clamped to `|total| · 0.5`.
  - Config values: engine idle 900 rpm, redline 7000, torqueCurve `[[900,220],[2000,320],[4500,400],[6000,370],[7000,320]]` N·m, engineBrakeNm 60, clutchEngageRpm 2000; gearbox ratios `[3.6, 2.2, 1.5, 1.15, 0.92, 0.75]`, reverse 3.3, final 3.7, efficiency 0.85, upshiftRpm 6500, downshiftRpm 2500; differential lockCoeff 80 N·m per rad/s, driven wheels RL/RR; brakes maxTorque front 3000 / rear 2000 N·m, handbrakeTorque 2500 N·m (rear only).

- [ ] **Step 1: Write failing tests** — torque at 4500 rpm full throttle = 400; at 3250 = 360; above redline = 0; throttle 0 at 7000 rpm = −60; launch: `engineRpm(0, 1, 1, cfg)` = 2000; `autoShift({gear:2, rpm:6600})` = 3, `{gear:1, rpm:2000}` = 1, `{gear:-1, rpm:7000}` = −1; reverse: `resolvePedals({throttle:0, brake:1}, 0.2, 1)` → gear −1, throttle 1, brake 0; in reverse at −5 m/s, `{throttle:1, brake:0}` → brake 1, throttle 0, gear −1; `driveTorqueAtWheels(400, 1, cfg)` ≈ 4528.8; `splitLsd(1000, 10, 10)` = 500/500; `splitLsd(1000, 0, 100)` sends more to left, transfer capped at 500.
- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Commit** — `feat: engine, gearbox, clutch and limited-slip differential`

---

### Task 7: Driving assists

**Files:**
- Create: `src/vehicle/assists.ts`
- Modify: `src/vehicle/carConfig.ts` (assists values)
- Test: `src/vehicle/assists.test.ts`

**Interfaces:**
- Consumes: `CarConfig`, `WheelId` (Task 4).
- Produces:
  - `absBrakeTorque(brakeTorque: number, slipRatio: number, cfg: CarConfig['assists']): number` — if `abs` enabled and `slipRatio < −absSlip` (0.12), return `brakeTorque · absRelease` (0.3).
  - `tractionControlFactor(drivenSlipRatio: number, cfg: CarConfig['assists']): number` — 1 when disabled or slip ≤ `tcSlip` (0.15); else `clamp(1 − (slip − tcSlip)·5, 0.2, 1)`.
  - `stabilityBrake(s: { speedMs: number; steerAngle: number; yawRate: number; wheelbase: number; mu: number }, cfg: CarConfig['assists']): { wheel: WheelId | null; torque: number }` — reference yaw rate `v·δ / (L·(1 + K·v²))` with understeer gradient K 0.0025, capped at `mu·9.81 / v`; below 5 m/s or disabled → `{wheel: null, torque: 0}`. If `|r| − |r_ref| > escThreshold` (0.15 rad/s, oversteer) brake the outer front; if `|r_ref| − |r| > escThreshold` (understeer) brake the inner rear. Torque `min(escMaxTorque (1500), escGain (4000) · |error|)`. Positive yaw rate = turning left (counter-clockwise from above, +Y up).
  - Config: `abs: true, tc: true, esc: true` plus the thresholds above.

- [ ] **Step 1: Write failing tests** — ABS releases at slip −0.2, untouched at −0.05 and when disabled; TC factor 1 at 0.1, 0.75 at 0.2, 0.2 floor at 0.5; ESC: car turning right at 20 m/s with yaw rate far beyond reference → brakes `'FL'` (outer front for a right turn); understeer case in a right turn → brakes `'RR'`; at 3 m/s → null.
- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Commit** — `feat: ABS, traction control and stability control`

---

### Task 8: Vehicle simulation on Rapier

**Files:**
- Create: `src/vehicle/vehicle.ts`
- Test: `src/vehicle/vehicle.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–7: `createPhysicsWorld`, `addTestTrackColliders`, `DriverInput`, `tireForces`, `slipRatio`, `slipAngle`, `springForce`, `antiRollForces`, `integrateWheelSpin`, `maxSteerAngle`, `smoothSteer`, drivetrain and assist functions, `defaultCarConfig`.
- Produces:
  - `interface WheelState { compression: number; omega: number; spinAngle: number; steerAngle: number; grounded: boolean; slipRatio: number; slipAngle: number; load: number }`
  - `interface Vehicle { body: RAPIER.RigidBody; wheels: WheelState[]; drivetrain: DrivetrainState; cfg: CarConfig; step(input: DriverInput, dt: number): void; reset(): void; speedMs(): number; forwardSpeedMs(): number; lateralAccel(): number; yawRate(): number }`
  - `createVehicle(world: RAPIER.World, cfg: CarConfig, spawn: { position: { x: number; y: number; z: number }; yaw: number }): Vehicle`

**Per-step order (`step` is called once per fixed step, before `world.step()`):**
1. `body.resetForces(true)` (Rapier keeps added forces between steps).
2. Pedals → `resolvePedals`; steer → `smoothSteer` × `maxSteerAngle` on front wheels.
3. Per wheel: ray from mount point along body −Y, `maxToi = restLength + radius`, excluding the chassis body. Compression from hit; compression velocity from previous step. Suspension + anti-roll force along the contact normal at the contact point.
4. Contact frame: wheel forward (body −Z rotated by steer angle) and right projected onto the contact plane; velocities from `body.velocityAtPoint`. Slip ratio/angle → `tireForces` → apply at contact point via `addForceAtPoint`.
5. Drivetrain: rpm from mean rear ω, `engineTorque` × TC factor, `driveTorqueAtWheels`, `splitLsd` to RL/RR; brakes split by `brakes.maxTorque`, then ABS per wheel, plus ESC single-wheel torque and handbrake on rears; `integrateWheelSpin`; `autoShift`.
6. Low-speed hold: when `speedMs() < 0.5` and throttle is 0, lock wheel ω to ground speed and apply lateral damping `−v_lat · (m/4) / dt · 0.5` per grounded wheel, so the parked car doesn't creep.

`reset()`: ray down from `(x, y + 50, z)` to find ground; set translation to ground + 1 m, rotation to pure yaw (keep heading), zero linear and angular velocity, zero all ω.

- [ ] **Step 1: Write failing tests** (headless; build world + track + vehicle at origin, step with `dt = 1/60` and `world.step()` each tick; helper `drive(vehicle, world, input, seconds)`)

```ts
test('parked car settles and does not creep', () => { /* 2 s settle, record x/z, 10 s idle → moved < 0.02 m, all wheels grounded */ });
test('0–100 km/h in 5–6 s', () => { /* full throttle until speedMs ≥ 27.78; elapsed in [5, 6] */ });
test('100–0 km/h stops in 33–40 m', () => { /* reach 100 km/h, full brake, distance until speed < 0.3 in [33, 40] */ });
test('steady skid-pad grip is 0.9–1.0 g', () => { /* hold ~60 km/h with steer ramped to grip limit for 8 s; peak sustained |lateralAccel()|/9.81 in [0.9, 1.0] */ });
test('holding brake from rest reverses', () => { /* brake 1 for 3 s → forwardSpeedMs() < -1, drivetrain.gear === -1 */ });
test('reset rights a flipped car', () => { /* set rotation to 180° about Z, step, reset(), step 1 s → body up-vector y > 0.99, speed < 0.1 */ });
```

- [ ] **Step 2: Run `npm test -- vehicle` — expect FAIL**
- [ ] **Step 3: Implement `vehicle.ts`**
- [ ] **Step 4: Run `npm test -- vehicle`; tune `defaultCarConfig` values only (not test bounds) until all pass**
- [ ] **Step 5: Run `npm run check` — expect PASS**
- [ ] **Step 6: Commit** — `feat: raycast vehicle with tire, drivetrain and assists on Rapier`

---

### Task 9: Car visuals, chase camera, wiring into the game loop

**Files:**
- Create: `src/vehicle/vehicleView.ts`, `src/camera/chaseCamera.ts`
- Modify: `src/game.ts`
- Test: `src/camera/chaseCamera.test.ts`

**Interfaces:**
- Consumes: `Vehicle`, `createInputSource`, stepper alpha (Tasks 1, 3, 8).
- Produces:
  - `createVehicleView(cfg: CarConfig): { root: Group; sync(vehicle: Vehicle, prev: Snapshot, alpha: number): void }` — placeholder car (spec leaves the CC0 model to a later plan): a body box matching chassis half-extents in coral `#e2557a`, a cabin box, four cylinders for wheels that spin by `spinAngle` and steer by `steerAngle`, wheel y from `compression`. Interpolates body pose between `prev` and current with `alpha` (lerp position, slerp quaternion).
  - `type Snapshot = { position: Vector3; quaternion: Quaternion }` captured before each physics step.
  - `chaseTarget(car: { position: Vector3; quaternion: Quaternion; speedMs: number }, orbitYaw: number): { position: Vector3; lookAt: Vector3 }` — behind the car at distance `min(6 + speed·0.05, 9)` m, height 2.2 m, rotated by `orbitYaw`; lookAt 1 m above car plus 3 m ahead.
  - `createChaseCamera(camera: PerspectiveCamera, dom: HTMLElement): { update(car: {position; quaternion; speedMs}, dt: number): void }` — exponential smoothing factor `1 − exp(−6·dt)`; mouse drag / right stick (`axes[2]`) change `orbitYaw`, which eases back to 0 after 1.5 s without input.
  - In `game.ts`: per frame `input.read()`; `R` (edge-triggered) calls `vehicle.reset()`; for each stepper step: snapshot, `vehicle.step`, `world.step`; then `view.sync(alpha)`, camera update, clock advance, render.

- [ ] **Step 1: Write failing tests** — car at origin facing −Z, speed 0, orbit 0 → camera position `(0, 2.2, 6)`, lookAt z < 0; car yawed 90° left (facing −X) → camera x ≈ +6; speed 100 m/s → distance capped at 9.
- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement and wire**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Drive it** — `npm run dev`; drive the slalom, brake on the straight, circle the skid pad, flip the car on a cone and press `R`, alt-tab while holding `W`. Screenshot to the scratchpad.
- [ ] **Step 6: Commit** — `feat: drivable car with chase camera on the test track`

---

### Task 10: HUD, telemetry, debug panel

**Files:**
- Create: `src/ui/hudFormat.ts`, `src/ui/hud.ts`, `src/ui/hud.css`, `src/vehicle/telemetry.ts`, `src/debug/debugPanel.ts`
- Modify: `src/game.ts`, `src/main.ts` (import fonts: `@fontsource/inter/400.css`, `@fontsource/inter/700.css`, `@fontsource/poiret-one/400.css`)
- Test: `src/ui/hudFormat.test.ts`, `src/vehicle/telemetry.test.ts`

**Interfaces:**
- Consumes: `Vehicle`, `GameClock`, `palette`, `defaultCarConfig`.
- Produces:
  - `formatSpeedKmh(speedMs: number): string` — `Math.round(|v|·3.6)`.
  - `formatClock(hour: number): string` — `"HH:MM"`, zero-padded, minutes floored.
  - `gearLabel(gear: number): string` — `-1 → "R"`, `0 → "N"`, else the number.
  - `createHud(root: HTMLElement): { update(s: { speedMs: number; gear: number; hour: number }): void }` — bottom-right glass panel (`palette.glass` at 82% opacity, 3px top border gradient sunsetOrange → coral → violet). Place line in Poiret One: `PISTA DE TESTES`; speed in Poiret One with unit `km/h`; `Marcha` label + gear; clock in Inter, sunset orange. Updates the DOM at most every 100 ms.
  - `createTelemetry(): { update(s: { speedMs: number; lateralAccel: number; throttle: number; brake: number; dt: number }): void; readout(): { zeroTo100s: number | null; brake100To0m: number | null; peakLateralG: number }; resetPeaks(): void }` — 0–100 timer arms when speed < 0.5 and starts on throttle; brake distance arms when braking begins at ≥ 100 km/h and stops below 0.3 m/s; peak lateral g ignores samples shorter than 0.5 s sustained.
  - `createDebugPanel(deps: { vehicle: Vehicle; clock: GameClock; telemetry: ReturnType<typeof createTelemetry>; renderer: WebGPURenderer; world: RAPIER.World; scene: Scene }): { update(frameMs: number): void }` — lil-gui folders: **Time** (hour slider 0–24, time scale 0–100), **Car** (every numeric `CarConfig` field, live), **Assists** (abs/tc/esc toggles), **Telemetry** (read-only readout + reset), **Render** (FPS and frame time, collider wireframe toggle via `world.debugRender()` into a LineSegments). Toggle panel with `` ` ``.

- [ ] **Step 1: Write failing tests** — `formatSpeedKmh(24.17)` = `"87"`; `formatClock(19.7)` = `"19:42"`; `formatClock(0.01)` = `"00:00"`; `gearLabel(-1)` = `"R"`; telemetry fed a synthetic linear acceleration 0→100 km/h over 5.5 s reports `zeroTo100s` ≈ 5.5; synthetic constant deceleration 10 m/s² from 27.78 m/s reports `brake100To0m` ≈ 38.6; a 0.2 s lateral spike of 2 g doesn't change `peakLateralG`.
- [ ] **Step 2: Run `npm test` — expect FAIL**
- [ ] **Step 3: Implement and wire**
- [ ] **Step 4: Run `npm run check` — expect PASS**
- [ ] **Step 5: Visual check** — HUD reads correctly in pt-BR with the right fonts; debug sliders change the car live; FPS ≥ 30 (expect far more on an empty track). Screenshot to the scratchpad.
- [ ] **Step 6: Commit** — `feat: HUD, telemetry and live tuning panel`

---

### Task 11: Feel check and owner test drive (checkpoint)

**Files:**
- Modify: `src/vehicle/carConfig.ts` (tuning only)

- [ ] **Step 1:** In the browser, run the three telemetry checks with assists on (0–100, 100–0 on the braking straight, skid pad) and confirm the readout matches the Global Constraints targets. Repeat with all assists off and note the differences (expect wheelspin at launch, lock-ups, and oversteer on lift-off).
- [ ] **Step 2:** Run `npm run check` and `npm run build`; both must succeed.
- [ ] **Step 3:** Commit any tuning: `tune: initial car feel`.
- [ ] **Step 4: STOP.** Hand over to the owner for a test drive with keyboard and gamepad. Collect feedback on feel (floaty? too grippy? too twitchy?). City work (the next plan) does not start until the owner approves the car.

`git status --porcelain` must be empty at the end of every task.
