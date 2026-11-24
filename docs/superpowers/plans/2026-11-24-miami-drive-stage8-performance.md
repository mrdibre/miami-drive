# Performance Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close out v1 so performance is measured, not guessed. The work has four parts:
- a GPU frame-time readout;
- a repeatable benchmark drive along Ocean Drive and Collins Avenue;
- Low / Medium / High quality presets, with Medium as the default holding ≥ 30 FPS;
- smaller city downloads, by dropping the duplicated collider data from the tiles.

**Architecture:**
- **GPU timing.** `WebGPURenderer` timestamp queries (`trackTimestamp`) feed a GPU-ms readout in the debug panel. vsync caps the CPU frame rate at 120, so that number alone hides real cost.
- **Benchmark.** `?bench` drives the camera, not the physics, along the two avenues' road points at a fixed speed for a fixed time, at 21:00 (the heaviest hour: lights, reflections, bloom), then shows CPU and GPU frame-time statistics.
- **Presets.** A small `quality.ts` holds the presets and applies them through the hooks that already exist: pixel ratio, shadow map size, bloom, water reflections and reflection resolution.
- **Collider data.** The city build stops writing `collider` into tiles. The client builds each tile's trimesh from the buildings, sidewalks and ground meshes it already downloads, which are the same triangles.

**Tech Stack:** three 0.187 WebGPU, Rapier, Vite + TypeScript strict, Node 24 `tools/city`.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md`, sections "Goals" (≥ 30 FPS at the default preset; higher presets may drop below), "Verification" (frame time measured during a scripted drive along Ocean Drive and Collins), "Debug panel" (shadow/bloom quality, FPS and frame-time readout), "Left to the builder" (quality presets), and build order item 8.

## Global Constraints

- The default preset must hold at least 30 FPS on the owner's machine: Apple M5 Pro, 16-core GPU, 3024×1964 Retina, desktop Chrome. Higher presets may drop below 30.
- Pixel ratio stays capped at 1.5 at the default preset.
- No automated tests. The gate is `npm run check`. The benchmark is an in-game tool, not a test suite, and its results go into the task report.
- Near-zero comments; no dead code.
- UI copy is pt-BR: the preset names and the benchmark result overlay. Code is English.
- `localStorage` may remember the chosen preset. Wrap every access in try/catch and fall back to the default.
- The README documents `?bench` and the presets (shape and usage, not numbers that change).

## Review Focus

1. **Timestamp queries unavailable.** Some browsers or adapters lack the `timestamp-query` feature. The GPU readout then shows "-" and nothing throws. Owned by Task 1.
2. **`?bench` on `?pista`, or combined with it.** The benchmark needs the city and must say so in pt-BR instead of crashing. Owned by Task 1.
3. **Changing presets while driving.** No crash, no leaked render targets, and the reflection resolution change takes effect. Owned by Task 2.
4. **Old cached tiles.** A browser holding tiles with a `collider` field still works. The client simply ignores the field. Owned by Task 3.
5. **Collider equivalence.** The client-built trimesh must match the old one: same triangles, curbs and parapets included, beach skirt and neon excluded. Owned by Task 3.

---

### Task 1: GPU timing and the benchmark drive

**Files:**
- Create: `src/debug/benchmark.ts`
- Modify: `src/render/renderer.ts`, `src/debug/debugPanel.ts`, `src/game.ts`, `README.md`

**Interfaces:**
- **`renderer.ts`.** Request `trackTimestamp: true` when the adapter supports `timestamp-query`. Expose `gpuFrameMs(): number | null`, which returns the latest resolved render time in ms, or `null` when unsupported.
  - Resolve timestamps with `renderer.resolveTimestampsAsync('render')` once per frame. Don't await it in the frame; keep the latest value. Read `node_modules/three/src/renderers/common/Renderer.js` and the WebGPU backend for the exact API and whether compute or render passes need separate resolves.
- **Debug panel.** The Render folder gets `GPU time` (ms, 1 decimal, smoothed the same way as `Frame time`, or `-`).
- **`benchmark.ts`.** `createBenchmark(manifest: CityManifest): { active: boolean; update(dtSeconds: number, cpuMs: number, gpuMs: number | null): BenchSample | null }`.
  - **Path.** Road points named `Ocean Drive`, sorted by z from south to north. Then the `Collins Avenue` points sorted north to south, so the path is a loop: up Ocean Drive, back down Collins. Smooth the polyline with a 25 m moving average.
  - **Movement.** The car body is placed along the path each frame at 15 m/s (54 km/h), facing along the path. Use `vehicle.placeAt` plus zeroed velocity, or keep the physics body asleep and move only the view; choose what keeps physics out of the measurement and say which in the report. Benchmark duration is 60 s.
  - **Start.** Force the hour to 21:00 with time scale 0. Wait 3 s for shaders and environment bakes to settle before recording.
  - **Results.** At the end, show a pt-BR overlay: "Benchmark concluído", with average, 95th-percentile and worst CPU frame ms, the same for GPU ms, and the preset name. Also `console.table` the numbers.
- `?bench` together with `?pista`, or a failed city load, shows the overlay text "O benchmark precisa da cidade (remova ?pista)." and the game continues normally (Review Focus 2).

- [ ] **Step 1:** GPU timing in `renderer.ts` and the panel readout. Without timestamp support, show `-` (Review Focus 1).
- [ ] **Step 2:** `benchmark.ts`, wired into `game.ts`. When bench is active, the player's input is ignored.
- [ ] **Step 3:** README: a short section on `?bench` (what it does, how to read the results) and the GPU time readout.
- [ ] **Step 4: Verify.** Run `/?bench` on your own `npx vite --port 5299 --strictPort`; never stop the server on 5199. It must complete and show the overlay with plausible numbers: GPU ms non-zero and below CPU ms when vsync-bound. `/?bench&pista` shows the pt-BR message. The normal game is unchanged. `npm run check` is green. Put the benchmark numbers in the report.
- [ ] **Step 5:** Hand back uncommitted. Message: `feat(debug): GPU frame time and a benchmark drive`.

### Task 2: Quality presets

**Files:**
- Create: `src/render/quality.ts`
- Modify: `src/render/renderer.ts`, `src/world/sky.ts` (only if a hook is missing), `src/render/waterMaterial.ts` (reflection resolution hook), `src/render/postProcessing.ts` (only if needed), `src/debug/debugPanel.ts`, `src/game.ts`, `README.md`

**Interfaces:**
- `type QualityLevel = 'low' | 'medium' | 'high'`. Presets:

  | | pixel ratio cap | shadow map | bloom | water reflections | reflection scale |
  |---|---|---|---|---|---|
  | low | 1.0 | 1024 | off | off | — |
  | medium (default) | 1.5 | 2048 | on | on | 0.5 |
  | high | 2.0 | 4096 | on | on | 0.75 |

- `applyQuality(level, targets)` sets all five through existing hooks: renderer pixel ratio plus resize, `sky.setShadowMapSize`, `post.setBloom`, the water's `setReflections`, and a new water `setReflectionScale(scale)`. Read `ReflectorNode` for how to change its resolution at runtime; if it can't change, rebuild the reflector node.
- The pixel-ratio cap moves from the `MAX_PIXEL_RATIO` constant in `renderer.ts` to the preset. The resize handler reads the current cap.
- **Debug panel.** The Render folder gets a `Qualidade` select (`Baixa` / `Média` / `Alta`). The existing Shadows, Shadow map, Bloom and Water reflections controls stay and reflect what the preset set. Use `.listen()` or `updateDisplay` after applying.
- `localStorage['miami-drive:quality']` remembers the choice, with try/catch on every access.
- On `?pista`, the reflection fields are skipped because there is no water.
- `?bench` runs at the active preset and prints its name, which Task 1 already shows.

- [ ] **Step 1:** `quality.ts` and the hooks.
- [ ] **Step 2:** Panel select and persistence.
- [ ] **Step 3:** README: one paragraph on presets.
- [ ] **Step 4: Verify.**
  - Switch presets while driving at 21:00, three times each. No errors, and the visuals change as the table says (Review Focus 3).
  - Run `?bench` at each preset and record CPU and GPU avg/p95 per preset in the report. Medium must average ≤ 33.3 ms CPU, i.e. ≥ 30 FPS.
  - Reload and confirm the preset is remembered.
  - `npm run check` is green.
- [ ] **Step 5:** Hand back uncommitted. Message: `feat(render): low, medium and high quality presets`.

### Task 3: Tiles without duplicated collider data

**Files:**
- Modify: `tools/city/build.ts`, `src/world/cityData.ts`, `src/world/cityColliders.ts`

**Interfaces:**
- The build no longer writes `collider` into tile JSON.
- `addCityColliders(world, city)` builds each tile's trimesh by concatenating `buildings`, `sidewalks` and `ground` positions and indices, with index offsets.
  - It must exclude the coastal skirt triangles, which the build merged into `ground` after building the old collider. Make the build keep the skirt as a separate tile layer, `skirt: MeshArrays`, rendered with the ground material and not collided. Alternatively, record the ground's collidable index count. Pick one and say which.
- `RawTile.collider` is removed. Extra fields in old cached JSON are ignored (Review Focus 4).

- [ ] **Step 1:** Build and loader changes. Rebuild with `npm run city:build` and report the size of `public/city` before and after (it is 30 MB before).
- [ ] **Step 2: Equivalence check.** Before the change, dump per tile the old collider triangle count and a position checksum (sum of rounded coordinates) to the scratchpad. After the change, compute the same from the client-side concatenation logic in a Node script that replicates it. They must match for all tiles (Review Focus 5).
- [ ] **Step 3: Browser.** Building, curb and parapet collisions still stop the car. Driving into the sea still floats and respawns. Load time is not worse. `npm run check` is green.
- [ ] **Step 4:** Hand back uncommitted. Message: `perf(city): build tile colliders on the client instead of shipping them twice`.
