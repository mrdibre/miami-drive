# Stage 14: Real Scenery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat procedural scenery with scanned CC0 textures, painted road markings, real-shaped palms and street props, without hurting the frame rate on the owner's weak GPU.

**Architecture:**
- **The city module:** all of the work lives in `src/modules/city`.
  - An asset loader under `features/surfaces/` loads textures and models before play.
  - The ground and facade materials sample world-space-projected textures, with anti-tiling.
  - Palms and props are instanced views.
- **The build tool:** `tools/city` derives marking geometry and prop placements into the generated tile data. `public/city/` is git-ignored and rebuilt by `npm run city:build`.
- **Assets:** they live in `public/assets/`, with `public/assets/ASSETS.md` as the licence record.

**Tech Stack:** three 0.187 WebGPU/TSL (`TextureLoader`, `GLTFLoader` from `three/addons`), TypeScript strict, Node build tools in `tools/city`.

**Spec:** `docs/superpowers/specs/2026-11-27-miami-drive-real-scenery-design.md`

## Global Constraints

- **Architecture:** follow `docs/architecture.md`, and keep `npm run check` passing (typecheck, dependency rules, build).
- **Budget, `?bench` GPU average:**
  - Média ≤ 14 ms.
  - Alta ≤ 33 ms.
  - Baixa stays light.
  - Measure a day bench (12:00) and a night bench (21:00).
  - Task 1 records the baseline before any change. Every task reports both benches per preset, plus the CPU worst frame.
- **Hitches count:** every new shader and texture is compiled and uploaded before play starts (for example `renderer.compileAsync(scene, camera)` behind the loading overlay). Nothing may hitch the first time it comes into view.
- **Assets:**
  - CC0 only.
  - Each asset is recorded in `public/assets/ASSETS.md` with name, source URL, author, licence and files.
  - Textures are 1K. 2K is allowed only for asphalt, if it visibly earns it.
  - Pack roughness with other single-channel maps where it saves a texture.
  - JPG or WebP. KTX2 only with no new dependency.
  - Report the total size of `public/assets/`.
- **Downloads:** the owner pre-approved CC0 downloads. Put each download in its own new directory first, and only then copy the chosen files into `public/assets/`. Never execute anything that was downloaded.
- **Anti-goals:**
  - no visible tiling at driving height;
  - no TRAA trails on swaying palms;
  - lamp pools, neon and lit windows keep their strength;
  - no frame-rate drop.
- **Code style:**
  - Code is English, UI copy pt-BR.
  - Near-zero comments, no dead code.
  - Docs describe shape, never counts.
- **Testing:**
  - No automated tests (owner decision).
  - Visual evidence is screenshots at 06:30, 12:00, 19:00 and 00:00, before and after, saved to `/private/tmp/claude-501/-Users-cesar-WebstormProjects-shooter/d6c42a4a-db22-484b-b57f-9825d96168b9/scratchpad/stage14/`.
  - Never stop the dev server on port 5199.
  - Close every game tab you open after each measurement. The owner may be playing.
  - If you change the quality preset, which is stored in localStorage, restore it to `medium`.

## Review Focus

1. **Tiling and moiré:** at driving height and at distance, textures must not repeat visibly or shimmer. That needs mipmaps, anisotropy and macro variation.
2. **Swaying geometry and TRAA:** palm fronds must have correct motion vectors. If `positionNode` animation escapes three's velocity, feed the previous-frame offset.
3. **First sight hitches:** driving into a new area or turning toward palms must not stall to compile a shader or upload a texture.
4. **Night:** textured albedo must not dim lamp pools or neon. Emissive stays separate, and markings don't glow.
5. **Collisions:** hydrants block the car the way posts do, never trap the player on foot, and never stand on a road or crossing.

---

### Task 1: Asset loading and ground textures

**Files:**
- Create `public/assets/ASSETS.md` and `public/assets/textures/<surface>/…`.
- Create `src/modules/city/features/surfaces/sceneryAssets.ts`.
- Modify `groundMaterial.ts`, `city.ts`, `src/modules/city/index.ts` and `src/app/game.ts` (load before play, warm-up compile).

**Interfaces:**
- Produces:
  - `loadSceneryAssets(onProgress?: (fraction: number) => void): Promise<SceneryAssets>`.
  - `SceneryAssets`: named texture sets. Each set is `{ albedo: Texture; normal: Texture; orm: Texture }`, where `orm` holds roughness in G, plus AO in R where the source provides it.
  - `createCityScene(city, assets)`.
- Later tasks add their own entries to `SceneryAssets`.

**Steps:**
- [ ] **Step 1: Baseline.** Run `?bench` at 12:00 and 21:00 for all three presets (CPU/GPU avg, CPU worst), and take screenshots at the four hours. These are the numbers every later task is compared against.
- [ ] **Step 2: Download and record.** Pick CC0 surfaces from Poly Haven (`api.polyhaven.com`) or ambientCG: asphalt, sidewalk concrete, grass, beach sand. Resize to 1K and pack the ORM map. Record each one in `ASSETS.md`.
- [ ] **Step 3: Loader.**
  - Textures use mipmaps and anisotropy: max on Média/Alta, lower on Baixa.
  - Albedo is in sRGB colour space; normal and ORM are linear.
  - The loading overlay shows progress if loading takes noticeably long.
- [ ] **Step 4: Ground material.**
  - World-space planar UVs pick the surface per layer: roads use asphalt, sidewalks use concrete, ground uses grass or sand from the existing vertex colour or land class, and wet sand stays.
  - Normal maps are applied in world space for horizontal ground.
  - Anti-tiling: low-frequency colour/roughness noise plus a second scale or rotated sampling.
  - Keep the night asphalt roughness rule from stage 13: day about 0.85–0.9, night down to about 0.6, never a mirror. Lamp pools stay emissive.
- [ ] **Step 5: Warm-up.** Compile and upload before the overlay is removed.
- [ ] **Step 6: Checks.**
  - Screenshots at the four hours, at driving height and from above.
  - No tiling visible at 50 m.
  - Day and night bench per preset against the baseline.
  - `npm run check`.

### Task 2: Facade and roof textures

**Files:**
- Modify `facadeMaterial.ts` and `sceneryAssets.ts`.
- Add new assets and update `ASSETS.md`.

**Steps:**
- [ ] **Step 1: Assets.**
  - A wall plaster/stucco set for low-rise Art Deco walls.
  - A concrete set for towers.
  - A flat-roof set, such as gravel, membrane or concrete.
- [ ] **Step 2: Projection.**
  - Box/triplanar world-space projection on walls, chosen by the face normal. Roofs use the existing `facadeTop` attribute.
  - The palette colour tints the albedo, keeping each building's pastel.
  - Texture detail modulates roughness and normal on walls only, never inside window glass or neon.
  - Windows, ledges, grime and the glass reflections from stage 13 stay.
- [ ] **Step 3: Checks.**
  - Screenshots at the four hours, close and far.
  - Lit windows at 00:00 are as bright as before.
  - Benches against Task 1.
  - `npm run check`.

### Task 3: Road markings

**Files:**
- Create `tools/city/markings.ts`.
- Modify `tools/city/build.ts`, `tools/city/types.ts`, `src/modules/city/model/cityData.ts` and `city.ts`.
- Create `src/modules/city/features/surfaces/markingMaterial.ts`.

**Interfaces:**
- Consumes the traffic lane offsets and road widths already used by `tools/city/traffic.ts`, plus the walkway crossings and signal flags.
- Produces a new tile layer `markings: MeshArrays`, using the same arrays as the other ground layers.

**Steps:**
- [ ] **Step 1: Geometry in the build.**
  - **Line types:**
    - centre line (two-way roads: double yellow);
    - lane dividers (white dashed, at lane offsets);
    - edge lines (white solid);
    - crosswalk stripes at signalised intersections.
  - **Placement:**
    - lines stop short of intersection areas;
    - lines are lifted a few millimetres above the road;
    - lines are emitted as thin quads per tile.
- [ ] **Step 2: Material.**
  - Painted lines with worn breakup from noise.
  - Slightly less rough than asphalt, but never glossy.
  - Bound to the road with polygon offset or a depth bias so they never z-fight.
  - Markings receive shadows and never glow.
- [ ] **Step 3: Consistency.** AI traffic cars drive between the lane lines. Check this visually on a multi-lane road, such as Collins Avenue or Alton Road.
- [ ] **Step 4: Checks.**
  - Screenshots by day and night, including a crosswalk and a multi-lane road.
  - Tile size growth reported.
  - Benches.
  - `npm run check`.

### Task 4: Palms

**Files:**
- Create `src/modules/city/features/palms/{config.ts, palmGeometry.ts, palmView.ts}`.
- Modify `city.ts` to remove the cylinder/cone palm instances.
- Add bark and frond assets and update `ASSETS.md`.

**Interfaces:**
- Consumes `tile.palms` placements, which are unchanged.
- Produces `createPalms(points: Float32Array[], assets: SceneryAssets): Group`.

**Steps:**
- [ ] **Step 1: Geometry.**
  - **Trunk:**
    - tall and slightly curved;
    - ringed, with bark texture;
    - tapers toward the top.
  - **Crown:** drooping fronds as alpha-tested leaf cards with a CC0 frond texture. If no CC0 frond texture is good enough, generate the frond procedurally.
  - **Variants:** a few geometry variants (coconut and royal shapes). Per-instance height, lean, rotation and frond count variation.
  - Instanced per variant.
- [ ] **Step 2: Wind.**
  - Gentle sway in `positionNode`, scaled by height along the trunk and stronger on frond tips.
  - Phase varies per instance.
  - The previous-frame position must reach the velocity output, so TRAA doesn't trail. Verify by orbiting at Média, where a smear is visible if velocity is wrong.
- [ ] **Step 3: Shadows and LOD.**
  - Palms cast shadows, and fronds use alpha test, never blending.
  - If the bench needs it, far palms get a cheaper variant and skip shadow casting.
- [ ] **Step 4: Checks.**
  - Screenshots on Ocean Drive at the four hours.
  - Orbit test for trails.
  - Benches.
  - `npm run check`.

### Task 5: Street props and wrap-up

**Files:**
- Modify `tools/city/placements.ts`, `build.ts`, `types.ts`, `cityData.ts`, the colliders in `src/modules/city/features/colliders/` (and `breakLampPosts` if hydrants reuse it) and `city.ts`.
- Create `src/modules/city/features/props/propsView.ts`.
- Create `src/modules/city/features/props/{hydrantGeometry.ts, benchGeometry.ts}`: code-modelled meshes, with CC0 textures allowed on their surfaces. Update `ASSETS.md` and `README.md`.

**Interfaces:**
- Produces new tile fields `hydrants: Float32Array` (x, z, yaw) and `benches: Float32Array` (x, z, yaw).

**Steps:**
- [ ] **Step 1: Placement in the build.**
  - Hydrants at a spacing along sidewalks of drivable roads, clear of crossings, driveways and the road.
  - Benches along the beach walk and in parks, facing the sea or the path.
  - Reuse the existing clearance and footprint checks.
- [ ] **Step 2: Views.**
  - Code-modelled, instanced meshes: a Miami-style hydrant (body, bonnet, caps, chains optional), and a slatted bench with metal frame.
  - Materials take the stage 13 MRT path untouched (they are standard materials).
  - Shadows on.
- [ ] **Step 3: Collision.**
  - Hydrants reuse the post-collider path lamp posts use. Breakable or static, whichever reuses more.
  - The on-foot player is never trapped.
  - Benches are visual only.
- [ ] **Step 4: README.** Describe the scenery assets, where they come from, and `ASSETS.md`, by shape and without counts.
- [ ] **Step 5: Checks.**
  - Screenshots at the four hours.
  - Drive into a hydrant.
  - Walk around a bench.
  - Final day and night bench per preset against the Task 1 baseline.
  - Total `public/assets/` size.
  - `npm run check`.

### Task 6: Building details

**Files:**
- Create `tools/city/details.ts`, which places details from the footprints, heights and street frontage in the build.
- Create `src/modules/city/features/details/{detailGeometry.ts, detailView.ts}`.
- Modify `tools/city/{build.ts, types.ts}`, `cityData.ts` and `city.ts`.

**Steps:**
- [ ] **Step 1: Placement in the build.** Place each detail type on facades as follows:
  - awnings over street-facing ground floors of low-rise buildings;
  - balcony slabs with railings on residential mid-rises;
  - Art Deco eyebrows (thin horizontal shades over windows) and parapet fins on low-rise buildings near Ocean Drive and Collins Avenue.

  Each detail is aligned to its wall, and the placements are deterministic.
- [ ] **Step 2: Geometry.** Code-modelled detail meshes, instanced or merged per tile:
  - awning colours come from the palette;
  - the details cast shadows;
  - they never cover the procedural windows they shade.
- [ ] **Step 3: Checks.**
  - Screenshots at the four hours, close and far.
  - Benches within budget.
  - `npm run check`.

### Task 7: Beach and ocean

**Files:**
- Modify `src/modules/city/features/surfaces/waterMaterial.ts`.
- Create `src/modules/city/features/surfaces/seabed.ts`.
- Modify `city.ts`.
- The sand look itself is part of Task 1's ground material.

**Steps:**
- [ ] **Step 1: Seabed.** Add a sloped sand seabed under the water, falling from the shoreline using the shore distance field. It gives the shallows something to show through. The seabed carries animated caustics by day.
- [ ] **Step 2: Water optics.**
  - Colour comes from water depth over the seabed: clear turquoise in the shallows, then deep blue.
  - Fresnel reflection, with the planar reflector kept.
  - Sun glitter.
  - Subsurface glow on crests.
  - Water stays excluded from SSR.
- [ ] **Step 3: Waves.**
  - Gerstner displacement on a finer mesh near the shore and the camera.
  - The visual amplitude stays small, and buoyancy and swimming keep `WATER_LEVEL`.
  - Waves shoal and break near the shore, with rolling foam lines and a swash band that runs up the wet sand and drains.
  - Velocity for TRAA is correct for the displaced surface, using the same previous-time technique as the palms.
- [ ] **Step 4: Checks.**
  - Screenshots of the beach at the four hours, from the sand and from the water.
  - Benches.
  - `npm run check`.
