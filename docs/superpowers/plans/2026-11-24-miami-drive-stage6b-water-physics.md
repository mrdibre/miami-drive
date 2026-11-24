# Water Physics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A car that ends up in the sea floats, rocks, gets slowed hard by the water, slowly sinks, and is then put back on the nearest road. Today it falls through the visual water and respawns.

**Architecture:** A small `buoyancy` module runs inside the vehicle's fixed physics step.
- It samples points on the car's body box against the flat water level (y = −0.3).
- Each submerged point gets an upward force proportional to its depth, plus drag against the water.
- A flood timer scales buoyancy down over time, so the car sinks.

`game.ts` lowers the respawn depth so the sinking can be seen. The chase camera never dives under the water plane.

**Tech Stack:** Rapier (`@dimforge/rapier3d-compat`), three, TypeScript strict.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md`. The spec says "Ocean … visual only; driving into the water respawns the car on the nearest road". The owner asked on 2026-11-24 for the car to float and sink slowly first. The respawn stays; it just happens after the sinking.

## Global Constraints

- Owner's requested feel: when the car falls in the water it starts to float and sinks little by little. Default timing (owner can tune it in the debug panel):
  - floats for about 3 s;
  - sinks over about 8 s;
  - respawns once it is about 3 m under.
- All tuning values live in `src/vehicle/carConfig.ts` under a new `water` group. The debug panel picks them up automatically, because it walks the config.
- Water level is `−0.3`, the same as `OCEAN_Y` in `src/world/cityScene.ts`. Export it once and import it in both places.
- On the test track (`?pista`) there is no water and buoyancy is inactive.
- Fixed 60 Hz step. No per-step allocation in the hot loop: use the existing Vec3 helpers the way `vehicle.ts` does.
- No automated tests. The gate is `npm run check`. Behavior is checked with a throwaway headless Rapier script in the scratchpad (stages 1–2 did this) and in the browser.
- Near-zero comments; no dead code; English code, pt-BR UI copy (none expected here).

## Review Focus

1. **Reset while in water.** R, or the automatic respawn, must clear the flood timer and any water forces, so the next dip starts fresh. Owned by Task 1.
2. **Brushing the waterline.** A car that only dips a wheel, for example skimming the skirt edge, must not start a flood timer that later sinks it on land. The timer should only advance while the body is substantially submerged. Owned by Task 1.
3. **Camera.** Following a sinking car must not put the camera under the water plane, where the plane is invisible from below. Owned by Task 1.

---

### Task 1: Buoyancy, water drag, flood timer, respawn depth, camera floor

**Files:**
- Create: `src/vehicle/buoyancy.ts`
- Modify: `src/vehicle/carConfig.ts`, `src/vehicle/vehicle.ts`, `src/world/cityScene.ts` (export `WATER_LEVEL`), `src/game.ts`, `src/camera/chaseCamera.ts`

**Interfaces:**
- `CarConfig.water` with starting values:
  - `buoyancyRatio: 1.8`: maximum buoyant force ÷ car weight when the sample volume is fully under.
  - `floatSeconds: 3`
  - `sinkSeconds: 8`
  - `floodedBuoyancy: 0.3`: buoyancy factor at the end of sinking, so ratio × factor < 1 means it sinks.
  - `linearDrag: 2500`: N per (m/s), split across submerged points.
  - `angularDrag: 4000`: N·m per (rad/s), scaled by the submerged fraction.
- `createBuoyancy(body: RAPIER.RigidBody, cfg: CarConfig, waterLevel: number): { step(dt: number): void; reset(): void; readonly submergedFraction: number }` in `buoyancy.ts`.
- `createVehicle` gains an optional `waterLevel: number | null` argument (null on the test track). The vehicle calls `buoyancy.step(dt)` inside `step`, after the existing forces, and calls `buoyancy.reset()` inside `placeAt`.
- `WATER_LEVEL` is exported from `src/world/cityScene.ts` (it replaces `OCEAN_Y`).

- [ ] **Step 1: Sample points.** Use the chassis box (`halfExtents`), extended upward by the cabin height of 0.5 m. The cabin keeps air and floats the car nose-level. Take a 2 × 2 × 2 grid of points at the box's corners pulled 25% inward, so 8 points, each standing for 1/8 of the volume. In body space they are fixed, so precompute them once.
- [ ] **Step 2: Buoyant force per point.**
  - Each point covers a vertical slab of height `h = (2·hy + 0.5) / 2`.
  - Submerged fraction per point: `s = clamp((waterLevel − pointWorld.y) / h + 0.5, 0, 1)`.
  - Force (up): `(buoyancyRatio × mass × 9.81 / 8) × s × floodFactor`, applied at the point with `addForceAtPoint`.
  - `submergedFraction` = mean of `s`.
- [ ] **Step 3: Drag.**
  - Linear: each point gets `−linearDrag / 8 × s × v_point`, where `v_point` is the point's velocity from `linvel + angvel × r`.
  - Angular: torque `−angularDrag × submergedFraction × angvel`.
- [ ] **Step 4: Flood timer.**
  - `t` advances only while `submergedFraction > 0.35` (Review Focus 2) and resets on `reset()`.
  - `floodFactor = 1` for `t < floatSeconds`.
  - It then falls linearly to `floodedBuoyancy` over `sinkSeconds`.
- [ ] **Step 5: Respawn depth.** In `game.ts`, change `FALL_LIMIT_Y` from −2 to −3.5, which puts the body centre about 3 m under the surface. Keep the existing respawn path (`resetVehicle` → `placeAt`), which resets the buoyancy (Review Focus 1).
- [ ] **Step 6: Camera floor.** In the city, the chase camera's world y never goes below `WATER_LEVEL + 0.4`. Add a `minHeight: number | null` option to the chase camera: `null` on the test track, and `WATER_LEVEL + 0.4` in the city (Review Focus 3).
- [ ] **Step 7: Headless check.** Write a throwaway Node script in the scratchpad. It creates a Rapier world with no ground, builds the vehicle from `defaultCarConfig` with `waterLevel −0.3`, drops it from y = 1, steps at 60 Hz, and logs body y every 0.5 s. Then it repeats with an initial forward speed of 14 m/s (50 km/h). Expected:
  - The body settles near the surface and stays between −0.8 and 0.1 from 1.5 s to 3 s, so it floats.
  - The body centre crosses −3.5 between 9 and 15 s.
  - With 50 km/h entry, speed is below 1.5 m/s (5 km/h) within 3 s.
  - No NaN.

  If `vehicle.ts` can't be imported in Node because of a three import, say so. Then build the check around `createBuoyancy` with a bare Rapier body of the same mass and inertia.
- [ ] **Step 8: Browser check.** Use your own `npx vite --port 5299 --strictPort`; never stop the server on 5199. Drive east from the spawn into the sea (the waterline is about 265 m east of Ocean Drive). Expected:
  - The car splashes in, slows sharply, floats and rocks with its roof above the water, then sinks slowly and respawns on the road.
  - The camera stays above the water.
  - Pressing R while floating respawns immediately, and a second dip floats again for the full time.
  - `?pista` drives normally.
  - FPS unchanged.

  `npm run check` must be green.
- [ ] **Step 9:** Hand back uncommitted. Commit message: `feat(vehicle): buoyancy, water drag and slow sinking`.
