# Stage 13: Realistic Rendering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Photographic image quality through screen-space ray tracing. That means temporal anti-aliasing, ambient occlusion, global illumination, reflections, and physical materials.

**Architecture:**
- **One scene pass:** `rendering/postProcessing.ts` grows into an MRT scene pass that feeds three's TSL display nodes: `TRAANode`, `GTAONode`, `SSGINode`, `SSRNode` and, if needed, `DenoiseNode`.
- **Presets:** `rendering/quality.ts` gains the per-preset effect switches.
- **Materials:** changes stay in their owning modules: vehicle paint and glass, city facades and ground.
- **Debug:** toggles and tunables live in the Render debug folder.

**Tech Stack:** three 0.187 WebGPU/TSL (`three/addons/tsl/display/*`), TypeScript strict.

**Spec:** `docs/superpowers/specs/2026-11-27-miami-drive-realistic-rendering-design.md`

## Global Constraints

- **Architecture:** follow `docs/architecture.md`, and keep `npm run check` passing (typecheck, dependency rules, build).
- **Budget, `?bench` GPU average:**
  - Média ≤ 14 ms.
  - Alta ≤ 33 ms (the owner accepts 30 FPS).
  - Baixa within noise of today (CPU 8.3 / GPU 6.3 ms at Média before this stage).
  - Measure each preset at the end of each task and report the table.
- **Presets:** `QualityPreset` gains `antialias: 'msaa' | 'traa'`, `ao: 'none' | 'gtao' | 'ssgi'` and `ssr: number | null` (resolution scale).
  - Baixa = msaa / none / null.
  - Média = traa / gtao / 0.5.
  - Alta = traa / ssgi / 1.
  - Debug toggles override on top, like bloom.
- **No ghosting:** smoke, fire, flash and other transparent or additive effects must not smear under TRAA. Moving cars and people must not trail.
- **Night look:** emissives, lamp pools, neon and headlights keep their strength. AO and GI never darken emissive light.
- **Water:** keeps its planar reflection and is excluded from SSR.
- **Code style:**
  - Code is English, UI copy is pt-BR.
  - Near-zero comments, no dead code.
  - Docs describe shape, never counts. The README Performance section is updated to name the new effects and preset differences.
- **Testing:**
  - No automated tests (owner decision).
  - Visual checks are browser screenshots at 06:30, 12:00, 19:00 and 00:00 (debug panel Hour), saved to the scratchpad `/private/tmp/claude-501/-Users-cesar-WebstormProjects-shooter/d6c42a4a-db22-484b-b57f-9825d96168b9/scratchpad`, never the repo.
  - Never stop the dev server on port 5199.

## Review Focus

1. **Velocity for everything that moves:** instanced pedestrians, traffic cars and the player all need correct motion vectors, or TRAA smears them. Instanced meshes need previous-frame instance matrices if three doesn't provide them.
2. **Resize and pixel-ratio changes:** changing the preset or resizing the window must rebuild or resize every render target, with no stretched or black frames.
3. **Camera cuts:** respawn, the death fade, enter or exit, and `?bench` placement teleport the camera. TRAA history must not smear across a cut, so reset it on teleport.
4. **Debug toggles mid-game:** switching any effect or preset at runtime must not leak GPU memory or leave a stale node graph.
5. **Night emissive and bloom order:** bloom must still read the HDR emissives after the new passes. Grade and tone mapping stay last.

---

### Task 1: MRT scene pass and TRAA

**Files:** modify `src/modules/rendering/{postProcessing.ts, quality.ts, renderer.ts, index.ts}`, `src/app/game.ts`, `src/app/debugControls.ts` (Render folder) and `README.md`. Touch material or mesh flags elsewhere only as velocity or transparency needs.

**Steps:**
- [ ] **Step 1: MRT.** Set the scene pass to `mrt({ output, normal, velocity, metalrough })` with TSL `mrt`, `normalView`, `velocity`, and a packed metalness/roughness output.
- [ ] **Step 2: TRAA.**
  - The pipeline output becomes `traa(...)` before bloom and grade on presets with `antialias: 'traa'`.
  - The renderer is created without MSAA when TRAA is active. Switching preset recreates what is necessary, because MSAA is a renderer-construction choice; if three requires a reload for that, persist the preset and reload, as it is already stored in localStorage.
- [ ] **Step 3: Moving and transparent objects.**
  - Smoke, fire and flash are excluded from TRAA history, for example rendered in a separate forward pass composited after TRAA, or written with zero velocity and a reactive mask.
  - Instanced pedestrians and particle pools get correct velocity.
  - History resets on camera cuts. Expose `post.resetHistory()` and call it from respawn, death, enter/exit and bench placement.
- [ ] **Step 4: Checks.**
  - Screenshots at the four hours, at rest and while driving at 80 km/h past palms and lamp posts: no shimmer, no trails.
  - A burning car while orbiting the camera: no smoke smear.
  - Resize the window, switch Baixa → Alta → Média: no errors or black frames.
  - `?bench` per preset, then `npm run check`.

### Task 2: Ambient occlusion and global illumination

**Files:** `src/modules/rendering/postProcessing.ts`, `quality.ts`, `src/app/debugControls.ts`.

**Steps:**
- [ ] **Step 1: AO.**
  - Média: `ao(depth, normal, camera)` (GTAO) at half resolution, denoised.
  - Alta: `ssgi(...)` provides both GI and AO.
- [ ] **Step 2: Composite onto indirect light only.**
  - Keep emissives and direct lamp light un-occluded.
  - If the node outputs only a full-image term, separate emissive by writing emissive to its own MRT target and adding it back after AO and GI.
  - Bloom reads the HDR result including emissive.
- [ ] **Step 3: Debug.** Add toggles `Oclusão de ambiente` and `Iluminação global`, the key tunables (radius, thickness, intensity), and a view that shows only the AO term.
- [ ] **Step 4: Checks.**
  - Screenshots at the four hours, Média and Alta: contact shadows under cars and at wall bases, bounce colour at noon on Alta, and night emissives as bright as before.
  - `?bench` per preset within budget.
  - `npm run check`.

### Task 3: Reflections and physical materials

**Files:**
- `src/modules/rendering/postProcessing.ts`, `quality.ts`.
- `src/modules/vehicle/model/vehicleView.ts` (paint and glass).
- `src/modules/city/` facade and ground materials.
- The water material (exclude from SSR).
- `src/app/debugControls.ts`, `README.md`.

**Steps:**
- [ ] **Step 1: SSR.**
  - `ssr(color, depth, normal, metalrough, ...)` at the preset's resolution scale.
  - Blend by roughness and fresnel, with the environment as the off-screen fallback.
  - Exclude water by a mask, such as a roughness or material id in the MRT.
- [ ] **Step 2: Materials.**
  - **Car bodies:** a `MeshPhysicalNodeMaterial` with clearcoat 1 and clearcoat roughness about 0.05, over the palette body colour.
  - **Car windows:** dark glass, low roughness.
  - **Facade windows:** low roughness and some metalness by day (they are already emissive at night).
  - **Asphalt:** roughness modulated by a low-frequency noise, and glossier at night through the existing night factor, for the "lights on asphalt" look.
  - **Wrecks:** stay rough and dark.
- [ ] **Step 3: Debug.** Add a toggle `Reflexos` plus tunables, and update the README Performance section to describe the effects per preset.
- [ ] **Step 4: Checks.**
  - Screenshots at the four hours, Média and Alta: street lights and headlights reflected on asphalt at 00:00, sky and buildings reflected on car paint and windows at 12:00, and water unchanged.
  - `?bench` per preset within budget.
  - `npm run check`.
