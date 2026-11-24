# Ocean and Beach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The flat ocean plane becomes living water: moving waves, reflections of the sky and the city, sun and moon glint, turquoise shallows, and foam on the shore. The beach gains a darker, glossier wet band along the waterline, and the coast loses its floating-slab edge.

**Architecture:** The city build bakes a signed shore-distance field (meters to the coastline, positive over water) into a small binary texture next to the tiles, plus a vertical "skirt" along the coast so land meets the water. A custom TSL water material, not `WaterMesh` (that needs a normal-map asset the repo doesn't have), drives four parts from that field and the clock:
- procedural wave normals;
- a planar `reflector()`;
- Fresnel;
- depth color and shoreline foam.

The ground material reads the same field for wet sand.

**Tech Stack:** three 0.187 (`three/webgpu`, `three/tsl` incl. `reflector`), Node 24 `tools/city`, Vite + TypeScript strict.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md`, section "Rendering and the day cycle" (Ocean bullet) and build order item 6.

## Global Constraints

- Ocean: a TSL water surface reflecting the sky and city, with sunrise and sunset glint. It is visual only; driving into the water already respawns the car on the nearest road (keep that behavior).
- TSL for all materials. No new image assets. Any asset added later must be CC0 with its license recorded.
- At least 30 FPS on the owner's machine at default quality. Water reflections must have a debug toggle so they can be turned off.
- Palette tokens only (`src/theme/palette.ts`, `tools/city/palette.ts`). New tokens: `oceanShallow: '#3fb8b0'`, `oceanDeep: '#12485a'`. `ocean` stays as it is. Foam uses `cream`.
- No automated tests. The gate is `npm run check`. Throwaway checks go in the scratchpad.
- Near-zero comments. No dead code: `palette.ocean` is deleted if nothing reads it after Task 2.
- Night calibration: exposure is 1.8 at night with bloom on. Emissive-like terms must be tuned by eye, not taken from numbers on paper.
- Coordinates: +X east, +Z south, +Y up. The water plane stays at y = −0.3 and land at y = 0.

## Review Focus

1. **Outside the field.** The ocean plane extends 2 km past the city bounds, and the shore texture must not smear coastline features into open sea there. Clamping at a margin that is entirely water is enough. Owned by Task 1 (margin) and Task 2 (sampling).
2. **Low camera angles at the coast.** No gap or floating edge where land meets water. Owned by Task 1 (skirt).
3. **Night.** Water must not go flat black. City lights and the moon reflect; the foam stays faintly visible without glowing. Owned by Task 2.
4. **Reflection toggle at runtime.** Turning reflections off and on must not throw, and with reflections off the water still shows the sky through the environment map. Owned by Task 2.
5. **The `?pista` test track.** No city and no shore field, so the code must not touch water there. Owned by Task 2.

---

### Task 1: Build: shore distance field and coastal skirt

**Files:**
- Create: `tools/city/shoreField.ts`
- Modify: `tools/city/build.ts`, `src/world/cityData.ts`

**Interfaces:**
- Produces:
  - `public/city/shore.bin`: raw `Uint8Array`, row-major, row = z, column = x. Each byte = `clamp(round(128 + d / 2), 0, 255)`, where `d` is the signed distance in meters to the nearest coastline: positive over water, negative over land.
  - The manifest gains `shore: { minX: number; minZ: number; width: number; height: number; texelMeters: number }`, with `texelMeters = 4`. It covers the city bounds expanded by 600 m on every side, where the extra margin counts as water unless the land mask says otherwise.
  - `bakeShoreField(mask: LandMask, area: Rect, texelMeters: number): { data: Uint8Array; width: number; height: number }` in `shoreField.ts`. It samples `mask.contains` at every texel center. Then it runs a two-pass 8-neighbor chamfer distance transform (weights 1 and √2, in texels) twice: once from land texels and once from water texels. Then `d = (distToLand − distToWater) × texelMeters`.
  - Loader: `CityData.shore: { data: Uint8Array; minX; minZ; width; height; texelMeters }`. It is fetched with `fetch(...).arrayBuffer()` alongside the manifest, and failures go through the existing `CityLoadError`.
  - Coastal skirt: for every land-polygon ring edge (the `land` rings from `buildLandPolygons`, clipped to the bounds; skip edges that lie on the bounds rectangle), add a vertical wall from y = 0 down to y = −1.5, colored `sand`, facing water. It goes into the ground layer of the edge midpoint's tile and stays out of the collider.

- [ ] **Step 1:** Implement `bakeShoreField`. In `build.ts`, write `shore.bin`, add `manifest.shore`, and log `shore field: W×H`.
- [ ] **Step 2:** Add the skirt walls. Reuse `pushWall` from `geometry.ts`; it is already exported. Make sure the wall's normal points toward the water by checking against the land mask a meter off the edge.
- [ ] **Step 3:** Loader changes in `cityData.ts`.
- [ ] **Step 4:** Verify with a throwaway script that reads `public/city/shore.bin` and the manifest.
  - The origin (0, 0) decodes to d < 0 (land).
  - A point 300 m east of the bounds' maxX at z = 0 decodes to d > 100 (Atlantic).
  - The texture edges are all water: no byte below 128 on the outer ring of texels.
  - `npm run city:build` stays under 5 s.
  - `npm run check` is green.
- [ ] **Step 5:** Hand back uncommitted (the controller commits): `feat(city): shore distance field and coastal skirt`.

### Task 2: Water material

**Files:**
- Create: `src/render/waterMaterial.ts`
- Modify: `src/world/cityScene.ts`, `src/debug/debugPanel.ts`, `src/game.ts` (only if wiring the toggle needs it), `src/theme/palette.ts`

**Interfaces:**
- Consumes: `CityData.shore` (Task 1), `nightFactor` (`src/render/timeUniforms.ts`), the scene environment set by `src/world/sky.ts`.
- Produces:
  - `createShoreTexture(shore: CityData['shore']): DataTexture`, with R8, linear filtering and clamp-to-edge.
  - `createWater(shore: DataTexture, area: CityData['shore'], size: number): { mesh: Mesh; setReflections(enabled: boolean): void }`.
  - `cityScene.ts` uses `createWater` in place of `createOcean` and exposes `setReflections` so the debug panel can toggle it. Debug panel: Render folder gets a `Water reflections` boolean, default on, that appears only in the city.

- [ ] **Step 1: Waves.** Build the wave normal from four directional sine waves on `positionWorld.xz` and `time`. Use wavelengths 9, 5.3, 3.1 and 1.7 m in non-parallel directions, with slopes summing to at most 0.25, plus one finer noise octave. Scale the slope by `smoothstep(0, 25, d)` so the water calms in the shallows.
- [ ] **Step 2: Body color.** Mix `oceanShallow` to `palette.ocean` to `oceanDeep` by shore distance d (0 → 15 m → 120 m). It is the `colorNode` of a `MeshStandardNodeMaterial` with roughness 0.06 and metalness 0, so the sun and moon give glint through ordinary specular on the wave normal.
- [ ] **Step 3: Reflection.**
  - Use a `reflector({ resolutionScale: 0.5 })` whose target is added to the water mesh. Sample it with UVs offset by the wave normal's xz times 0.03.
  - Add it in through Schlick Fresnel with F0 0.02, built from the view direction and the wave normal. Use `emissiveNode`, multiplying the body color by (1 − F).
  - With reflections off, drop the reflector term. The environment-map specular from the sky still gives a sky tint. Check the reflector API in `node_modules/three/src/nodes/utils/ReflectorNode.js`.
- [ ] **Step 4: Foam.** Over water with d in [0, 6] m, draw a band of `cream`. Its width is modulated by a slow wave, `sin(time·0.8 + along-shore noise)`, so it laps, and broken up with noise. Its strength is scaled down at night by `(1 − 0.6 × nightFactor)` so it doesn't glow.
- [ ] **Step 5: Sampling the shore texture.** Use `uv = (positionWorld.xz − (minX, minZ)) / (width·texelMeters, height·texelMeters)` and decode `d = (byte·255 − 128) × 2`. Clamp-to-edge plus Task 1's water margin keeps open sea deep far away (Review Focus 1).
- [ ] **Step 6: Verify in the browser.** Use your own `npx vite --port 5299`; never stop the server on 5199.
  - At 12:00: turquoise near the beach, deeper blue offshore, moving ripples, sun glint, lapping foam line.
  - At 19:30: an orange glint path toward the sun and the city reflected in the bay.
  - At 00:00: lit windows and lamps reflect, the moon glints, and the water is not black.
  - Toggle reflections twice.
  - `?pista` loads.
  - FPS ≥ 30, and report frame time with reflections on and off.
  - `npm run check` is green.
- [ ] **Step 7:** Hand back uncommitted: `feat(ocean): reflective TSL water with shallows, glint and foam`.

### Task 3: Wet sand along the waterline

**Files:**
- Modify: `src/render/groundMaterial.ts`, `src/world/cityScene.ts`

**Interfaces:**
- Consumes: the shore `DataTexture` from Task 2 (`createShoreTexture`) and the shore area.
- Produces: `createGroundMaterial` gains a `shore: { texture: DataTexture; area: CityData['shore'] }` argument, used by all three ground-layer materials.

- [ ] **Step 1:** On land, with d in [−10, 0] m: darken the albedo by up to 35% and lower the roughness to 0.35, both by `smoothstep(−10, 0, d)`. This is the wet band. Roads and sidewalks are rarely that close to the coast, so applying it to all three layers is harmless.
- [ ] **Step 2:** Add a subtle grain: ±4% brightness noise at about 0.5 m scale on ground and sidewalks, but not on roads.
- [ ] **Step 3: Verify.** At 12:00 on the beach: a darker, glossy strip meets the foam line, with no visible seam against the skirt. `npm run check` is green.
- [ ] **Step 4:** Hand back uncommitted: `feat(beach): wet sand band and ground grain`.
