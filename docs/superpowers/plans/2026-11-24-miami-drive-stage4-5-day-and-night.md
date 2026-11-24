# Day Cycle and Night Lighting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The world follows the game clock through a full day — real Miami sun, sky, shadows, haze, exposure and a sun-elevation color grade — and night becomes a first-class look with lit windows, streetlights and light pools, neon on Ocean Drive, headlights and bloom.

**Architecture:** A pure solar module turns the clock into a sun direction; a pure lighting module turns sun elevation into a `LightingState` (colors, intensities, fog, exposure, bloom, grade weights, night factor) by interpolating a keyframe table. `createSky` owns the sky dome, the sun/moon light with cascaded shadows, ambient, fog and environment map, and writes two shared TSL uniforms (`nightFactor`, `gameHour`) that every night-aware material reads. A `RenderPipeline` adds bloom and the grade. Night materials (facades, ground/roads, lamp heads, neon) and the light pools are TSL; only the car lights and a small pool of the nearest streetlights are real lights.

**Tech Stack:** three 0.187 (`three/webgpu`, `three/tsl`, `three/addons/objects/SkyMesh.js`, `three/addons/csm/CSMShadowNode.js`, `three/addons/tsl/display/BloomNode.js`), Rapier (unchanged), Vite + TypeScript strict, Node 24 for `tools/city`.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md` — sections "Rendering and the day cycle", "Art direction", "Debug panel", build order items 4 and 5.

## Global Constraints

- three.js `WebGPURenderer` with TSL for all custom materials and post-processing. No WebGL fallback, no GLSL.
- No automated tests (owner decision): the gate is `npm run check` (typecheck + build). Behavior checks use throwaway scripts in the scratchpad, never committed.
- At least 30 FPS on the owner's machine at the default quality, pixel ratio capped at 1.5 (already in `src/render/renderer.ts`).
- One in-game day = 48 real minutes by default (existing `createGameClock`).
- Sun from a real solar-position calculation for Miami (lat 25.78, lon −80.13) on a configurable date, default a spring date. Moon is simpler: a dim light roughly opposite the sun, fixed phase.
- Color grade blends by **sun elevation**, not clock hour: neutral above about 15°, cinematic from about 15° to just below the horizon, night below that.
- Palette tokens live once in `src/theme/palette.ts` (and `tools/city/palette.ts` for the build); new colors are added there, never as literals in materials. Spec tokens: cream `#f4ece2`, blush `#f2c1b5`, mint `#8fd1cf`, sunset orange `#ff9f45`, coral `#e2557a`, violet `#5b2d78`, glass `#141620`.
- Only the car's headlights and tail lights and a pool of the nearest streetlights (about 8–16) are real lights. Everything else at night is emissive or faked in shaders.
- pt-BR for any UI copy; English for code, comments, commits, docs. Comment density close to none.
- No dead code: `src/world/daylight.ts` is replaced and deleted in Task 2.
- Commits carry no AI attribution lines of any kind.
- Coordinates: +X east, +Z south, +Y up; north is −Z.

## Review Focus

1. **Midnight wrap.** Window schedules that run past midnight (on at 21:00, off at 01:30) and the lighting at 23:59 → 00:00 must not flash or jump. Owned by Tasks 1 and 5.
2. **Debug time scale at 100×.** The environment map must stay throttled (never regenerated every frame) and the frame rate must hold. Owned by Task 2.
3. **The test track (`?pista`).** No city lamps, no buildings: the sky, shadows, grade and car lights must still work, and the streetlight pool must cope with zero lamps. Owned by Tasks 2, 6, 7.
4. **Runtime quality toggles.** Turning shadows off/on, changing the shadow map size and toggling bloom from the debug panel must not throw or leave stale render targets. Owned by Tasks 2 and 3.
5. **Date extremes.** Day of year 1, 172 (June solstice), 355 (December solstice) and the DST switch days give finite sun angles and sane sunrise/sunset. Owned by Task 1.

---

### Task 1: Solar position, lighting table, shared time uniforms

**Files:**
- Create: `src/world/solar.ts`, `src/world/lighting.ts`, `src/render/timeUniforms.ts`
- Modify: `src/core/gameClock.ts`, `src/theme/palette.ts`

**Interfaces:**
- Produces:
  - `GameClock.dayOfYear: number` (1–365, default `105`, April 15) — plain mutable field.
  - `sunPosition(dayOfYear: number, localHour: number): { elevationDeg: number; azimuthDeg: number; direction: Vector3Like }` in `solar.ts`, where `direction` is a unit vector in world space pointing **toward** the sun (+X east, −Z north, +Y up) and `azimuthDeg` is clockwise from north. Use `type Vector3Like = { x: number; y: number; z: number }` — no three import, so a Node script can import the file directly.
  - `lightingAt(sunElevationDeg: number): LightingState` in `lighting.ts` with:
    ```ts
    interface LightingState {
      sunColor: string; sunIntensity: number;
      moonIntensity: number;
      skyColor: string; groundColor: string; ambientIntensity: number;
      fogColor: string; fogDensity: number;
      exposure: number;
      bloomStrength: number;
      turbidity: number; rayleigh: number;
      grade: { neutral: number; cinematic: number; night: number };
      nightFactor: number;
    }
    ```
  - `nightFactor` and `gameHour` TSL `uniform()` nodes exported from `src/render/timeUniforms.ts` (initial values `0` and `19`).
  - New palette tokens (Task 1 adds them all so later tasks only consume): `moonlight: '#8fa3d9'`, `lampLight: '#ffc98a'`, `windowWarm: '#ffd29a'`, `windowCool: '#e8f0ff'`, `headlight: '#fff4e0'`, `tailLight: '#ff2a1f'`, `nightSky: '#0b0d24'`, `nightHorizon: '#2a2350'`, and the colors used in the keyframe table below.

- [ ] **Step 1: Add `dayOfYear` to `GameClock`** (option `dayOfYear = 105` in `GameClockOptions`).

- [ ] **Step 2: Implement `sunPosition`** with the NOAA low-precision algorithm (fractional year γ, equation of time, declination, true solar time, hour angle, zenith; azimuth via atan2 so it never divides by zero). Miami constants: latitude `25.78`, longitude `-80.13`. Local hour → UTC with `utcOffsetHours = dayOfYear >= 67 && dayOfYear < 305 ? -4 : -5` (US DST in 2026: March 8 – November 1).

- [ ] **Step 3: Verify the sun with a throwaway script** in the scratchpad (`node script.ts` importing `src/world/solar.ts` by absolute path). Expected for day 105: noon peak elevation about 73–75°; elevation crosses 0° near 06:55 and 19:42 local (±10 min); azimuth near 90° (east) at sunrise and 270° at sunset (±20°); `direction.y > 0` exactly when elevation > 0; day 172 peak ≈ 87–88°, day 355 peak ≈ 40–41°; no NaN for any hour 0–24 step 0.1 on days 1, 67, 172, 305, 355. Do not commit the script.

- [ ] **Step 4: Implement `lightingAt`** by linear interpolation between keyframes keyed by sun elevation (clamped outside the table; colors lerped in linear space via three `Color.lerpColors` is fine since `lighting.ts` may import `three`). Starting values (the owner tunes later):

  | elev° | sunColor | sunInt | moonInt | skyColor | groundColor | ambInt | fogColor | fogDensity | exposure | bloom | turbidity | rayleigh |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|
  | −18 | `#ff8a3d` | 0 | 0.25 | `#2a2f5e` | `#1a1426` | 0.35 | `#1b1d3a` | 0.0018 | 1.8 | 0.8 | 6 | 2.5 |
  | −6 | `#ff8a3d` | 0 | 0.25 | `#2a2f5e` | `#1a1426` | 0.4 | `#24203f` | 0.0018 | 1.7 | 0.8 | 6 | 2.5 |
  | −3 | `#ff8a3d` | 0 | 0 | `#5b2d78` | `#2a1830` | 0.5 | `#3d2a55` | 0.0020 | 1.5 | 0.7 | 6 | 2.5 |
  | 0 | `#ff8a3d` | 0.6 | 0 | `#e2557a` | `#4a2a3a` | 0.8 | `#e88a6a` | 0.0020 | 1.25 | 0.55 | 6 | 2.5 |
  | 6 | `#ffb36b` | 1.6 | 0 | `#ffc8a0` | `#8a6f60` | 1.0 | `#f2c1b5` | 0.0016 | 1.1 | 0.4 | 4 | 1.8 |
  | 15 | `#fff0dc` | 2.6 | 0 | `#cfe3f0` | `#a89c8a` | 1.1 | `#d9e4ea` | 0.0012 | 1.0 | 0.2 | 2.5 | 1.0 |
  | 90 | `#fffaf2` | 3.2 | 0 | `#d8ecf8` | `#b5ab9a` | 1.2 | `#dfe8ec` | 0.0010 | 1.0 | 0.15 | 2.5 | 1.0 |

  Not from the table: `grade.neutral = smoothstep(5, 15, e)`, `grade.night = 1 − smoothstep(−8, −3, e)`, `grade.cinematic = max(0, 1 − neutral − night)`; `nightFactor = 1 − smoothstep(−2, 4, e)`. Hex values in the table that are not already palette tokens go into `palette.ts` as named tokens (names of the implementer's choosing), and `lighting.ts` references the tokens.

- [ ] **Step 5: Verify with a throwaway script** that `lightingAt` is continuous (sample −30…90 step 0.05; no channel jumps by more than 0.05 between neighbors), grade weights sum to 1, and `nightFactor` is 1 at −10° and 0 at 10°.

- [ ] **Step 6: `npm run check`** → green. **Commit** `feat(day): solar position, lighting table and time uniforms`.

### Task 2: Sky, sun and moon light, shadows, haze, exposure, environment

**Files:**
- Create: `src/world/sky.ts`
- Modify: `src/game.ts`, `src/render/renderer.ts` (drop `scene.background`), `src/world/cityScene.ts`, `src/world/testTrack.ts`, `src/vehicle/vehicleView.ts`, `src/debug/debugPanel.ts`
- Delete: `src/world/daylight.ts`

**Interfaces:**
- Consumes: Task 1 (`sunPosition`, `lightingAt`, `nightFactor`, `gameHour`, `GameClock.dayOfYear`).
- Produces:
  ```ts
  interface Sky {
    readonly state: LightingState;      // updated every frame
    readonly sunElevationDeg: number;
    update(clock: GameClock): void;
    setShadows(enabled: boolean): void;
    setShadowMapSize(size: 1024 | 2048 | 4096): void;
  }
  createSky(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): Sky
  ```

- [ ] **Step 1: Sky dome.** `SkyMesh` scaled to cover the camera far plane (camera far is 3000; scale the dome to ~2500). Each frame set `sunPosition` uniform from the solar direction and `turbidity`/`rayleigh` from the state; `mieCoefficient 0.005`, `mieDirectionalG 0.8`, `cloudCoverage 0.25`. SkyMesh renders nearly black below the horizon, so wrap its `material.colorNode`: add a vertical gradient from `palette.nightHorizon` (horizon) to `palette.nightSky` (zenith) plus a sparse star field (hash of the view direction, only above the horizon), both scaled by `1 − smoothstep(−10, 2, elevation)` through a uniform owned by `sky.ts`. Midnight must read as deep blue-violet, never pure black.

- [ ] **Step 2: Sun/moon light.** One `DirectionalLight`. When `sunIntensity > 0` it points from the sun direction with `sunColor`/`sunIntensity`; otherwise from the moon direction (the sun direction mirrored through the origin, with its elevation clamped to at least 25°) with `palette.moonlight`/`moonIntensity`. The table makes both intensities 0 between −6° and 0°, so the swap is invisible. Shadows: `CSMShadowNode` with `cascades: 3`, `maxFar: 400`, `mode: 'practical'`, `lightMargin: 200`, `fade: true`, map size 2048 default. Light position = target + direction × 300, target following the camera.

- [ ] **Step 3: Ambient, fog, exposure.** `HemisphereLight` from `skyColor`/`groundColor`/`ambientIntensity`. `scene.fogNode = fog(fogColorUniform, densityFogFactor(fogDensityUniform))`. `renderer.toneMappingExposure = state.exposure` each frame (AgX stays).

- [ ] **Step 4: Environment map.** A second, private scene holding its own `SkyMesh` (no night overlay needed beyond the same gradient) feeds `PMREMGenerator.fromScene` → `scene.environment`. Regenerate only when sun elevation moved more than 0.5° since the last bake **and** at least 1 real second passed (Review Focus 2). Dispose the previous render target.

- [ ] **Step 5: Shadow participation.** City building, ground, road and sidewalk meshes `receiveShadow`; buildings, lamp and palm instances `castShadow`; car body and wheels cast and receive; test track ground receives, cones cast. Remove `createDaylight` from both scenes and delete `daylight.ts`; `game.ts` calls `createSky` for both worlds and `sky.update(clock)` each frame after `clock.advance`. `sky.update` also writes `nightFactor.value` and `gameHour.value`.

- [ ] **Step 6: Debug panel.** Deps gain `sky: Sky`. Time folder: `Day of year` slider 1–365 step 1 bound to `clock.dayOfYear`; a read-only `Sun elevation` readout (1 decimal, `°`). Render folder: `Shadows` boolean (default on) → `sky.setShadows`; `Shadow map` select `[1024, 2048, 4096]` → `sky.setShadowMapSize` (dispose the old shadow map so the new size takes effect; Review Focus 4).

- [ ] **Step 7: Verify in the browser** (dev server on port **5299**, stop only that process afterwards). Debug Hour at 06:30, 12:00, 19:00, 00:00 in the city and on `?pista`: sun and shadows move, sunset sky is orange/coral, midnight sky deep blue-violet with stars, haze visible toward the horizon, no console errors; time scale 100 keeps FPS (Render → FPS) at ≥ 30. Toggle shadows and change map size twice without errors. `npm run check` → green. **Commit** `feat(day): sky, sun and moon light with cascaded shadows, haze and exposure`.

### Task 3: Post-processing — bloom and sun-elevation grade

**Files:**
- Create: `src/render/postProcessing.ts`
- Modify: `src/game.ts`, `src/debug/debugPanel.ts`

**Interfaces:**
- Consumes: `Sky.state` (`bloomStrength`, `grade`).
- Produces:
  ```ts
  interface PostProcessing {
    render(): void;
    update(state: LightingState): void;
    setBloom(enabled: boolean): void;
  }
  createPostProcessing(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): PostProcessing
  ```

- [ ] **Step 1: Pipeline.** `RenderPipeline` (not the deprecated `PostProcessing` class) with `pass(scene, camera)`; output = grade(sceneColor + bloom). `bloom(sceneColor, strength, 0.4, 0.85)`; strength from `state.bloomStrength`. `game.ts` calls `post.update(sky.state)` then `post.render()` instead of `renderer.render`.

- [ ] **Step 2: Grade** (TSL, applied in linear HDR before the pipeline's tone mapping), three weights from uniforms:
  - neutral: identity.
  - cinematic: multiply by `vec3(1.08, 0.98, 0.90)`, saturation 1.2 around Rec.709 luma, lift shadows toward `palette.violet` by `0.02 × (1 − luma)`.
  - night: multiply by `mix(vec3(0.80, 0.85, 1.20), vec3(1), smoothstep(0.2, 1.0, luma))` so dark areas go blue-violet while bright lamp and window light stays warm; saturation 0.95.
  - result = neutral·w₀ + cinematic·w₁ + night·w₂.

- [ ] **Step 3: Debug toggle.** Render folder `Bloom` boolean (default on) → `post.setBloom`, which rebuilds `outputNode` and sets `needsUpdate` (Review Focus 4).

- [ ] **Step 4: Verify** in the browser at 12:00 (looks photographic, no visible tint), 19:00 (warm, saturated), 00:00 (blue-violet shadows); resize the window — image stays sharp and correctly sized; toggle bloom twice. FPS ≥ 30. `npm run check` → green. **Commit** `feat(day): bloom and sun-elevation color grade`.

### Task 4: City build — facade attribute and Ocean Drive neon

**Files:**
- Create: `tools/city/neon.ts`
- Modify: `tools/city/build.ts`, `tools/city/palette.ts`, `src/world/cityData.ts`

**Interfaces:**
- Produces (tile JSON and the loaded `CityTile`):
  - `buildings` gains `facade: number[]` / `Float32Array`: two floats per vertex, `[seed, style]`, where `seed = ((id × 2654435761) >>> 0) / 2³²` rounded to 4 decimals and `style` is `0` deco, `1` residential, `2` tower. Loaded type: `interface BuildingMesh extends MeshArrays { facade: Float32Array }`, `CityTile.buildings: BuildingMesh`.
  - `neon: MeshArrays` — a new tile layer (vertex colors converted sRGB→linear like the others; empty arrays where a tile has none).
  - `neonStrips(buildings: Building[], roads: Road[]): { building: Building; mesh: MeshData }[]` in `neon.ts`.

- [ ] **Step 1: Facade attribute.** In `build.ts`, after appending each building's extruded mesh, push `[seed, style]` for every vertex it added. It must stay aligned through `roundedMesh` and tile assembly (same vertex order).

- [ ] **Step 2: Neon strips.** For each **deco** building, for each outer-ring edge at least 4 m long whose midpoint lies within 30 m of a segment of a road named exactly `Ocean Drive` and whose outward normal faces that segment (dot with the direction to the nearest point > 0.7): one quad from y 3.4 to 3.6 m, offset 0.08 m outward from the wall, inset 0.5 m from each edge end, normal = outward wall normal. Color per building cycles `[mint, coral, sunsetOrange, violet]` by `id % 4` (add `coral`, `sunsetOrange`, `violet` to `tools/city/palette.ts`). Strips go to the tile of the building's centroid. Not part of the collider.

- [ ] **Step 3: Loader.** `cityData.ts` reads `facade` and `neon`; `RawTile`/`CityTile` updated.

- [ ] **Step 4: Verify.** `npm run city:build` prints a neon strip count (add one log line: `neon strips: N`) between 40 and 600; a throwaway check that every tile's `buildings.facade.length === 2 × positions.length / 3`. `npm run check` → green. **Commit** `feat(city): facade attributes and Ocean Drive neon strips`.

### Task 5: Facade material — windows that live through the day

**Files:**
- Create: `src/render/facadeMaterial.ts`
- Modify: `src/world/cityScene.ts`

**Interfaces:**
- Consumes: `BuildingMesh.facade` (Task 4), `nightFactor`, `gameHour` (Task 1).
- Produces: `createFacadeMaterial(): MeshStandardNodeMaterial`. `cityScene.ts` sets the `facade` geometry attribute and uses this material for buildings.

- [ ] **Step 1: Window grid in TSL.** Walls are fragments with `|normal.y| < 0.5`; roofs get no windows. Along-wall coordinate `u = dot(positionWorld.xz, normalize(vec2(−n.z, n.x)))`, height `v = positionWorld.y`. Per style (index from the attribute):

  | style | floor height | column width | window width frac | window height frac | ground floor |
  |---|---|---|---|---|---|
  | 0 deco | 3.6 | 3.2 | 0.45 | 0.50 | shopfront: 0.80 wide, 0.70 high |
  | 1 residential | 3.0 | 2.8 | 0.50 | 0.55 | no windows |
  | 2 tower | 3.8 | 1.8 | 0.85 | 0.80 | lobby glass like upper floors |

  Window edges antialiased with `fwidth` + `smoothstep` (same technique as the lines in `testTrack.ts`).

- [ ] **Step 2: Day look.** Wall: vertex color, roughness 0.8, metalness 0. Window: color `palette.glass` lightened toward `palette.glassTower` for towers, roughness 0.12, metalness 0.7 so it reflects the environment map.

- [ ] **Step 3: Night schedule.** Per window, hashes `h1…h4` of `(seed, floorIndex, columnIndex)`. A window is never lit when `h3 < 0.25`. Evening: on from `17.5 + 3·h1` to `22.5 + 4·h2` hours, the off time wrapping past 24 (so 26.0 means 02:00 — Review Focus 1). Morning: windows with `h3 > 0.7` also lit from `5.5 + h1` to `7.5`. Deco shopfronts: 80 % lit from 18:00 to 02:00, color `palette.sunsetOrange`, strength 3. Upper windows: `mix(windowWarm, windowCool, step(0.6, h4))` for towers, `windowWarm` otherwise, strength 2.5. Emissive = color × strength × lit × `(0.25 + 0.75 × nightFactor)`.

- [ ] **Step 4: Verify** in the browser at 12:00 (windows read as reflective glass, no glow), 19:30 (a mix of lit and dark windows; shopfronts on Ocean Drive lit), 01:00 (fewer lit than at 21:00), 03:00 (almost none); scrubbing the hour across 24→0 shows no flash. FPS ≥ 30. `npm run check` → green. **Commit** `feat(night): procedural facade windows with a lived-in schedule`.

### Task 6: Streetlights, light pools, wet asphalt and neon material

**Files:**
- Create: `src/world/streetLights.ts`, `src/render/groundMaterial.ts`
- Modify: `src/world/cityScene.ts`, `src/game.ts`

**Interfaces:**
- Consumes: `CityTile.lamps`, `CityTile.neon`, `manifest.bounds`, `nightFactor`.
- Produces:
  - `createLampPoolTexture(bounds: CityManifest['bounds'], lamps: Float32Array[]): DataTexture` — R8, 1 texel per 2 m over the bounds, linear filtering, each lamp adds `255 × max(0, 1 − (d/10)²)²` (clamped) for d in meters.
  - `createGroundMaterial(pool: DataTexture | null, bounds, options: { wet: boolean }): MeshStandardNodeMaterial` — vertex colors; emissive += `palette.lampLight` × pool sample × 1.2 × `nightFactor`; when `wet` (roads only) roughness = `mix(0.85, 0.35, nightFactor)`, otherwise 0.9.
  - `createStreetLights(lamps: Float32Array[], height: number): { group: Group; update(carX: number, carZ: number, now: number): void }` — 12 `PointLight`s (color `palette.lampLight`, distance 30, decay 2, no shadows) at `y = height − 0.2` over the 12 lamps nearest the car, re-chosen every 250 ms; intensity = base × `nightFactor.value`. With zero lamps it creates no lights and `update` does nothing (Review Focus 3).

- [ ] **Step 1: Pool texture and ground material**; ground and sidewalks use `wet: false`, roads `wet: true`. Texture row = z, column = x, so `uv = (positionWorld.xz − (minX, minZ)) / (sizeX, sizeZ)`; verify orientation by eye (pools centered under lamp heads).

- [ ] **Step 2: Lamp heads.** The lamp head instances get an emissive `palette.lampLight` × `(0.05 + 4 × nightFactor)`.

- [ ] **Step 3: Neon material.** `MeshBasicNodeMaterial`, color = vertex color × `(0.6 + 5 × nightFactor)` so tubes are visible by day and bloom at night.

- [ ] **Step 4: Real light pool.** `game.ts` creates street lights from the city lamps (city only) and calls `update` each frame with the car position. Pick the base intensity so the car and nearby walls are visibly lit at night without blowing out the baked pools underneath.

- [ ] **Step 5: Verify** at 00:00 on Ocean Drive: warm pools under every lamp, roads glossier than at noon with lamp reflections, neon strips glowing with bloom, lamp heads bright; the car gets lit passing lamps. 12:00: no visible pools. `?pista` loads without errors. FPS ≥ 30 while driving Ocean Drive at night. `npm run check` → green. **Commit** `feat(night): streetlights with light pools, wet asphalt and neon`.

### Task 7: Car lights

**Files:**
- Create: `src/vehicle/vehicleLights.ts`
- Modify: `src/game.ts`

**Interfaces:**
- Consumes: `createVehicleView(...).root`, `CarConfig.chassis.halfExtents`, `nightFactor`, `DriverInput.brake`.
- Produces: `createVehicleLights(cfg: CarConfig, root: Group): { update(brake: number): void }`.

- [ ] **Step 1: Headlights.** Two `SpotLight`s at the front corners (x = ±(halfExtents.x − 0.25), y = 0, z = −halfExtents.z), each aimed at a target 25 m ahead and 1 m down, color `palette.headlight`, angle 0.5, penumbra 0.6, distance 80, decay 2, no shadows; intensity = base × `smoothstep(0.2, 0.6, nightFactor)`. Small emissive head meshes (`palette.headlight`, strength 3 when on, 0.2 off).

- [ ] **Step 2: Tail and brake lights.** Two emissive meshes at the rear corners, `palette.tailLight`, strength 0.8 with headlights on (0.1 off), 4 while `brake > 0.1`. No real lights at the rear.

- [ ] **Step 3: Verify** at 00:00 in the city and on `?pista`: beams light the road ahead, tail lights glow, braking brightens them; at 12:00 headlights are off and brake lights still respond. FPS ≥ 30. `npm run check` → green. **Commit** `feat(night): headlights, tail lights and brake lights`.
