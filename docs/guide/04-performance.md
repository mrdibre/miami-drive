# 04 · Performance

How Miami Drive stays playable on the owner's machine: the frame budgets and where they came from, how cost is
measured (the GPU timer and the `?bench` drive), the quality presets, and the drawing strategies that keep draw calls
and GPU time down: merged tiles, instancing, levels of detail, light and shadow budgets, and pre-compiling shaders.
What each effect *looks* like is in [03 · Rendering](03-rendering.md); this chapter is about what it costs.

## How performance works here

Two ideas run through every decision in this chapter.

**Measure, don't guess.** Stage 8 ("performance pass") existed to make cost visible before anything was optimised. It
added a GPU frame-time readout, because the CPU frame rate alone is capped by the display's refresh and hides real
cost, and a repeatable benchmark drive, so two runs can be compared. Every later visual stage reported `?bench`
numbers per preset against a recorded baseline.

**Pay per pixel and per draw call, not per object.** A browser game has two main costs. *GPU time* grows with pixels ×
shader work, plus extra passes (shadows, reflections, post effects). *CPU time* grows with draw calls: each mesh with
its own material and geometry is one command the CPU must encode. So the city is drawn as few, large, merged meshes;
repeated things (palms, posts, props, details, pedestrians) are instanced; distant things use lighter models; and the
expensive passes are switched by quality preset.

```
GPU cost  ≈ pixels (pixel-ratio cap) × shader work (materials, SSGI/GTAO/SSR)
          + shadow passes (casters × cascades × map size)
          + second scene renders (water reflector, environment bake)
CPU cost  ≈ draw calls (merged tiles, instancing, LOD) + simulation (see 05/07/08)
```

---

## Budgets and hardware

### The owner's machine sets the budget

**Decision.** Performance targets are defined on one machine, the owner's: an Apple M5 Pro with a 16-core GPU, a
3024×1964 Retina display, desktop Chrome (recorded in the v1 design and the stage 8 plan). The rules, in the order
they were set:

- v1: the default preset must hold at least 30 FPS with the render pixel ratio capped at 1.5; higher presets may drop
  below 30.
- Stage 13 (2026-11-27), after the owner reprioritised to realism first: `?bench` GPU average at most 14 ms on Média
  and 33 ms on Alta (the owner accepts 30 FPS on the top preset), Baixa unchanged.
- Stage 13, after the owner reported stutter: the presets were lightened, and Média stays light. The owner describes
  the hardware as weak for this workload.
- Stage 14: hitches count, not just averages. Worst-frame time is reported, and nothing may stall the first time it
  comes into view.

**Why.** It is a single-player game for one person, so one real machine is a better target than a hypothetical
range. The high-density display is the key fact: a 3024×1964 canvas at full device pixel ratio is about six million
pixels, so every per-pixel effect is expensive even on a strong GPU (inference; this is why the pixel-ratio cap is the
first preset knob).

**Trade-offs.** Numbers are only comparable on that machine, at the same window size and refresh rate (the README
says so). Stated budgets are GPU averages; a CPU-bound frame or a periodic spike can still feel worse than the average
suggests, which is why p95 and worst are reported too.

**Where.** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md` (Goals),
`docs/superpowers/specs/2026-11-27-miami-drive-realistic-rendering-design.md` (Budget).

### Measure only when the stage is finished

**Decision.** During a stage, work is checked with `npm run check` only. The browser checks and `?bench` runs happen
once, at the end of the stage.

**Why.** On 2026-11-27 the owner asked to stop running the game mid-stage: agents' browser tabs and benchmark runs were
competing with the owner's own GPU and causing stutter, and half-finished edits hot-reloaded into the owner's tab.
(Recorded in conversation; see [10](10-workflow-and-history.md).)

**Trade-offs.** A performance regression introduced early in a stage is only found at its end.

---

## Measuring

### A GPU timer that brackets the whole frame

**Decision.** `createGpuFrameTimer` measures one GPU span per frame with WebGPU timestamp queries of its own: just
before the frame's first GPU work (the sky's environment bake) it submits an empty compute pass that writes the start
timestamp; after post-processing it submits another that writes the end timestamp, resolves both and copies them to
a readback buffer. Three readback buffers rotate so the CPU never waits for the GPU; if all three are still mapping, the
frame goes unmeasured. `frameMs()` returns the latest reading for the debug panel; `freshMs()` returns each reading
once, for the benchmark. Without the `timestamp-query` feature the timer is a no-op and the panel shows `-`.

**Why.** The stage 8 plan proposed three's built-in `trackTimestamp`, which times each render pass. On tile-based GPUs
(Apple's included) the timestamps around consecutive passes overlap, so summing them overstates the frame; bracketing
the whole frame with two no-op passes measures its real span (comment above `createGpuFrameTimer`). The passes contain
a one-thread dispatch because an empty pass writes no timestamps. A follow-up fix moved `begin()` after physics so the
span does not include simulation, and added `freshMs` so the benchmark counts each GPU reading once instead of
repeating the last one every frame (`fix(debug): GPU span excludes physics, fresh-only samples`).

**Alternatives considered.** `trackTimestamp` with per-pass resolves (above); timing on the CPU only (hides GPU cost
when vsync-bound).

**Trade-offs.** CPU time spent encoding passes inside the span still counts, so the reading is an upper bound on GPU
work, not an exact figure (the README states this). Readings arrive a frame or more late.

**Where.** `src/modules/rendering/gpuFrameTimer.ts`, `gpuTimerFor` in `renderer.ts`, `gpuTimer.begin()/end()` in
`src/app/game.ts`.

### Honest draw-call counts

**Decision.** `renderer.info.autoReset` is off, and `game.ts` resets the counters at the start of each frame. The
Render folder shows `Draw calls` next to FPS, frame time and GPU time.

**Why.** The renderer's animation loop would zero the counters before the debug panel reads them (comment in
`game.ts`; `fix(day): … honest draw calls`). Draw calls are the CPU-side cost to watch when adding instanced or
per-tile meshes.

**Where.** `src/app/game.ts`, `src/modules/debug/features/panel/renderControls.ts`.

### The `?bench` benchmark drive

**Decision.** `?bench` fixes the clock at a night hour (`BENCH_HOUR`; `?bench=<hour>` overrides it, so `?bench=12` is
the day run), waits through a warm-up for shaders and environment bakes, then moves the player's car at a steady speed
up Ocean Drive and back down Collins Avenue, along road points smoothed by a moving average. Input is ignored and
physics is not stepped for the car: its body is placed directly each frame, dropped by the height it settled during the
warm-up. At the end an overlay and `console.table` give average, 95th-percentile and worst frame time for the CPU (the
interval between frames) and the GPU (one reading per resolved frame), the frame count and the quality settings in
use (preset, pixel ratio, shadow map size).

**Why.** Stage 8's goal was performance that is "measured, not guessed", and the v1 spec's verification called for
"frame time measured … during a scripted drive along Ocean Drive and Collins". Night is the default because it is the
heaviest hour: lights, reflections and bloom (stage 8 plan). The day option came with stage 14, whose textures matter
most by day. Placing the body without a physics step keeps simulation out of the measurement, and a fixed route at a
fixed speed makes two runs comparable. The loop runs the whole route (capped by `MAX_DURATION_SECONDS`) rather than the
plan's fixed 60 s (`fix(debug): … full benchmark loop`). `?bench` together with `?pista` shows a pt-BR notice instead of
crashing, because the route needs the city.

**How to read it.** A CPU average pinned at the refresh interval means the frame is vsync-bound; a GPU span close to
that interval means the budget is nearly spent; one well below it leaves room for heavier settings (README).

**Alternatives considered.** Driving the car with physics and scripted input (rejected: physics cost and run-to-run
variation would enter the numbers); a static camera (would miss streaming of instances and LOD swaps).

**Trade-offs.** The bench runs **without traffic or pedestrians, and with car damage off** (`game.ts` skips traffic
when `bench` is set, and pedestrians need traffic). It therefore measures the city's rendering cost, not the preset's
traffic and crowd counts or their simulation. The CPU column is the frame interval, so on a vsync-bound machine it
mostly reports the refresh rate.

**Where.** `src/modules/debug/features/benchmarkDrive/benchmark.ts` (route, timing, report),
`benchmarkDrive.ts` (clock hold, car placement), `src/app/game.ts`.

---

## Quality presets

### Three presets in one table

**Decision.** `QUALITY_PRESETS` in `src/modules/rendering/quality.ts` defines Baixa, Média (the default) and Alta. Each
row sets: the pixel-ratio cap, shadow map size, texture anisotropy, bloom, anti-aliasing (MSAA or TRAA), the
occlusion mode (none, GTAO, SSGI), SSR and its resolution, the water reflector and its resolution, the water and
seabed mesh density, whether palms and building details (and props) cast shadows, and the traffic and pedestrian
counts. `applyQuality` pushes a preset into its targets at once; the choice is saved in `localStorage` under one key,
every access wrapped in `try/catch` with a fallback to the default.

The broad shape (see the table for values):
- **Baixa** for weak GPUs: pixel ratio 1, MSAA, no bloom, no screen-space effects, no water reflections, coarser sea,
  no palm, detail or prop shadows, fewer cars and people.
- **Média**: TRAA plus GTAO, half-resolution water reflections, shadows from everything.
- **Alta**: higher pixel-ratio cap and shadow resolution, SSGI instead of GTAO, SSR, sharper water reflections, more
  cars and people.

**Why.** Stage 8 introduced the presets so the default could hold 30 FPS while a stronger setting existed for good
days; later stages each added their knobs to the same table rather than inventing new switches. A single table makes
the trade-offs visible side by side. The stage 13 table was lightened after the owner's stutter report (SSR left Média;
Alta's SSR dropped to a reduced resolution).

**Alternatives considered.** Automatic quality from a measured frame time (dynamic resolution or adaptive presets):
not attempted; fixed presets are predictable and benchmarkable. A reload on preset change: the stage 13 plan allowed
it if anti-aliasing required a new renderer, but it did not (see [03](03-rendering.md)).

**Trade-offs.** Presets are coarse; the debug toggles exist for finer control.

**Where.** `src/modules/rendering/quality.ts`.

### `applyQuality` talks to structural targets

**Decision.** `applyQuality(level, targets)` takes a `QualityTargets` object of small structural interfaces (`sky` with
`setShadowMapSize`, `water` with `setReflections`, `palms` with `setPalmShadows`, `traffic` with `setTarget`…), each
`null`-able. `game.ts` passes the real objects.

**Why.** The rendering module is low in the dependency order and must not import the city, traffic or pedestrian
modules ([architecture](../architecture.md)). Structural types let it drive them without importing them. The `null`s
cover the test track (`?pista`), where there is no city, water or traffic.

**Where.** `QualityTargets` and `applyQuality` in `quality.ts`; `setQuality` in `src/app/game.ts`.

### Debug toggles stay on top of the preset

**Decision.** Each individual setting (shadows, shadow map, bloom, anti-aliasing, occlusion, global illumination,
SSR and its resolution, water reflections) has a control in the Render debug folder that overrides the preset until the
next preset change; choosing a preset re-syncs every control's display. The screen-space effects also expose their
tunables, and an "occlusion only" view shows the AO term.

**Why.** Specified in every visual stage ("every effect has a toggle and tunables in the Render debug folder on top of
the preset, like bloom today"). It makes cost attribution easy: toggle one thing and watch GPU time.

**Where.** `addRenderControls` and `syncPreset` in `src/modules/debug/features/panel/renderControls.ts`.

### The pixel-ratio cap

**Decision.** The renderer's pixel ratio is `min(devicePixelRatio, cap)`, with the cap from the preset and re-applied
on resize.

**Why.** On a Retina display the device pixel ratio is 2, so the cap directly sets how many pixels every material and
post effect shades. The v1 spec already fixed it at 1.5 for the default; stage 8 moved it from a constant into the
preset. Combined with TRAA's supersampling-like accumulation, a cap below the device ratio still looks smooth (inference).

**Where.** `createRenderer` (`fitToWindow`, `setPixelRatioCap`) in `src/modules/rendering/renderer.ts`.

### Anisotropic filtering per preset

**Decision.** The preset's `anisotropy` (clamped to the GPU's maximum) is applied to every scenery texture set.

**Why.** World-projected ground textures are seen at grazing angles from a car, where plain mipmapping blurs them;
anisotropic filtering keeps them sharp at a texture-bandwidth cost. The stage 14 spec allowed "lower anisotropy" on
Baixa.

**Trade-offs.** It covers the ground and facade texture sets only; textures inside the downloaded models (cars, palms,
props, people) keep their loader defaults.

**Where.** `setSceneryAnisotropy` in `src/modules/city/features/surfaces/sceneryAssets.ts`; `scenery` in `game.ts`.

---

## No hitches on first sight

### One unculled warm-up frame behind the loading overlay

**Decision.** Before play starts, with the loading overlay still up, `game.ts` turns frustum culling off on every
object, turns palm, detail and prop shadows on, makes every car show all its detail levels (hidden traffic included),
renders one frame, then restores everything and removes the overlay.

**Why.** WebGPU compiles a render pipeline the first time a material and geometry combination is drawn, and uploads a
texture the first time it is sampled. Done mid-drive, that is a visible stall: the owner felt stutter in stage 13, and
the stage 14 spec made "shaders and textures must be compiled and uploaded before play starts" a rule. Culling off means
everything is drawn once; shadows on means a later preset that enables them does not compile their shadow pipelines
mid-play; all LODs means a level change never compiles either (comments above the warm-up in `game.ts`).

**Alternatives considered.** `renderer.compileAsync(scene, camera)`, suggested by the stage 14 plan. A real frame also
uploads textures and builds the post chain's pipelines, which compiling alone may not (inference).

**Trade-offs.** Loading takes a little longer, and the frame draws the whole city at once. Some pipelines still compile
later: the inactive anti-aliasing chain's graph when the preset first switches, and anything that only appears at
runtime with new material combinations.

**Where.** The end of `startGame` in `src/app/game.ts`; `showEveryLevel` in `src/modules/vehicle/model/vehicleView.ts`.

### Assets load in parallel, with progress

**Decision.** City data, scenery textures, scenery models, car models, the player and the crowd load with one
`Promise.all`; the overlay shows a percentage only once loading has taken longer than `LOADING_PROGRESS_DELAY_MS`.
Textures are 1K WebP with AO and roughness packed into one ORM map; models are Draco-compressed glTF.

**Why.** The stage 14 anti-goal: "download size or start-up time grows so much that the game feels slow to open". 1K
textures and ORM packing were spec rules ("Textures are 1K. 2K is allowed only for asphalt, if it visibly earns it";
"pack roughness with other single-channel maps"). KTX2 GPU-compressed textures were allowed only without a new
dependency, and were not adopted. Model formats are covered in [09](09-asset-pipeline.md).

**Trade-offs.** WebP decodes to uncompressed RGBA in GPU memory, so texture memory is larger than with KTX2.

**Where.** `startGame` in `src/app/game.ts`; `loadSceneryAssets` in `sceneryAssets.ts`.

---

## Drawing fewer things

A **draw call** is one instruction to the GPU to draw one geometry with one material. Thousands of separate meshes
mean thousands of draw calls, and the CPU time to issue them, even if each is tiny. **Instancing** draws many copies of
one geometry in a single call, each with its own transform (an instance matrix) and optional per-instance attributes.
A **level of detail** (LOD) is a cheaper version of a model drawn when it is far away.

### Merged tile meshes for the city

**Decision.** The city build merges each tile's buildings into one mesh and each ground layer (ground, roads,
sidewalks, markings, coastal skirt, neon) into one mesh; the client draws one mesh per layer per tile, with one
geometry group per ground surface class.

**Why.** Thousands of buildings as separate meshes would be thousands of draw calls. Merged per tile, the count is
bounded by the tile grid, and each tile still has its own bounding sphere, so three's frustum culling skips tiles behind
the camera. The facade shader's per-vertex data lets one material vary every building (see [03](03-rendering.md)).

**Trade-offs.** A tile is culled as a whole: a visible corner draws the entire tile. Changing one building means
rebuilding its tile's mesh (only done at build time).

**Where.** `createCityScene` in `src/modules/city/city.ts`; tiling in [02](02-city-data-pipeline.md).

### Instanced lamp posts, with a pool for fallen ones

**Decision.** All standing lamp posts are two instanced meshes (poles, heads). A broken post's instance is hidden by a
zero-scale matrix. Fallen posts are a separate fixed-capacity pool (`FALLEN_CAPACITY`) of instanced meshes and dynamic
bodies created up front; when the pool is full, the oldest fallen post is reused. Broken posts are restored when far
away and out of view.

**Why.** Posts line every street, so they must be instanced. A fixed pool keeps physics bodies and draw calls bounded
however many posts a player knocks down, and avoids allocating bodies during play. Restoring only out of sight hides
the reset.

**Where.** `createLampPosts` in `src/modules/city/features/breakLampPosts/lampPosts.ts`; `breakLampPosts/config.ts`.

### Palms: two levels, re-sorted as the viewer moves

**Decision.** Each palm model has a full and a decimated copy (made in Blender). For each model and level there is one
instanced trunk mesh and one instanced leaf mesh. Whenever the viewer has moved more than `RESORT_DISTANCE`, every
placement is re-sorted: those within `NEAR_DISTANCE` go to the near meshes, the rest to the far ones, and the instance
counts are updated. The meshes are not frustum-culled. Trunk and leaf share one instance matrix buffer and one
per-instance attribute.

**Why.** The scanned palms are heavy up close and most palms are far away. Re-sorting only after a few metres of
movement keeps the CPU work occasional. Frustum culling is off because instances move between the levels, so the
geometry's own bounds never cover them (comment in `palmView.ts`). The real-scenery spec had anticipated this: "far
palms get a cheaper variant and skip shadow casting" if the bench needed it.

**Alternatives considered.** three's `LOD` object per palm (one object per palm: too many draw calls); a single level
(too many triangles at a distance).

**Trade-offs.** With culling off, every palm is drawn every frame, including in each shadow cascade; a palm crossing
`NEAR_DISTANCE` pops between models. Shadows from all palms are dropped on Baixa.

**Where.** `createPalms` in `src/modules/city/features/palms/palmView.ts`; `palms/config.ts`;
`tools/scenery/prepare_scenery.py`.

### Props and building details instanced per tile

**Decision.** Hydrants, benches and trash cans are one instanced mesh per tile, kind and material part, with a model's
parts sharing one instance matrix buffer and bounding sphere. Building details are one instanced mesh per tile, kind
and rounded width, with balcony railings reusing the balconies' matrices.

**Why.** Per-tile batches keep frustum culling useful (a whole-city instanced mesh would always be drawn) while still
drawing many copies per call. Sharing matrices avoids duplicating instance data across parts.

**Where.** `createProps` in `src/modules/city/features/props/propsView.ts`; `createBuildingDetails` in
`src/modules/city/features/details/detailView.ts`.

### Car levels of detail

**Decision.** Every car model carries three levels (`lod0`, `lod1`, `lod2`), made by the Blender tool with triangle
budgets per level (`lod0_tris`, `lod1_tris`, `lod2_tris` in the car configs) and, for the lower levels, small parts
and interiors dropped and all materials merged into a few flat ones. In game a three `LOD` switches them by distance
(`LOD_DISTANCES` in `vehicleView.ts`). Shadow cameras are not allowed to choose a level.

**Why.** The Sketchfab cars are far heavier than a game can draw many times over, and traffic multiplies them. Merging
materials on lower levels also cuts draw calls per car to a handful. The shadow-camera rule fixes a bug where the far
level's shadow fell on the near level ([03](03-rendering.md)).

**Trade-offs.** Each car is still a three `LOD` of separate meshes, not instanced; cost grows linearly with the traffic
count, which is why the preset sets it.

**Where.** `createVehicleView` in `src/modules/vehicle/model/vehicleView.ts`; `tools/cars/prepare_car.py`;
[09](09-asset-pipeline.md).

### A pre-built traffic pool, sized by the preset

**Decision.** Traffic creates `MAX_TRAFFIC_CARS` cars (bodies and views) once, disabled and hidden; the preset's
`trafficCars` sets how many are active. Cars spawn and despawn in a ring around the player, outside the camera view.
Traffic cars have lamps but no headlight beams.

**Why.** Creating cars at runtime would allocate bodies and compile pipelines mid-play; a pool makes a preset change
just a target change. Beams are real spot lights, and every real light costs every lit pixel. The ring and its rules
are explained in [07 · Traffic](07-traffic.md).

**Where.** `createTraffic` in `src/modules/traffic/traffic.ts`; `MAX_TRAFFIC_CARS` and `ring` in
`src/modules/traffic/config.ts`.

### The crowd: one draw call per avatar on screen

**Decision.** Pedestrians are drawn as one instanced mesh per avatar. The CPU poses every pedestrian into a float
texture of world-space skinning matrices (with the previous frame's beside it for TRAA), and the vertex shader skins
each instance from its own row. The preset's `pedestrians` count sets how many are active.

**Why.** Separately skinned meshes would cost a draw call and a skeleton update per person; this costs a draw call per
avatar that is on screen. The details are in [08 · Pedestrians](08-pedestrians.md).

**Trade-offs.** The meshes cannot be frustum-culled (instances are placed by the bone texture, not by the mesh's
bounds), so every active avatar mesh is drawn, including in shadow passes.

**Where.** `src/modules/pedestrians/features/view/pedestrianView.ts`, `crowdMaterial.ts`.

### A shared CPU frustum test for "out of sight" decisions

**Decision.** `createViewFrustum` (a sphere-against-frustum check against the current camera) is used by traffic and
pedestrian spawning, lamp-post restoring and the own-car wreck replacement to decide whether something can appear or
disappear without being seen.

**Why.** Several features need the same question answered; one shared helper replaced per-feature copies
(`fix: … shared frustum check`). It is game logic, not rendering: three does its own culling.

**Where.** `src/shared/render/viewFrustum.ts`.

---

## Light and shadow budgets

### Few real lights

**Decision.** The real lights in the scene are: the sun/moon directional light, the street lights nearest the viewer
(`LIGHT_COUNT`, re-selected every `RESELECT_MS`), the player car's two headlight beams, and a small pool of fire lights
(`LIGHT_COUNT` in `fireView.ts`). None of the local lights casts shadows. Everything else that glows is emissive, and
lamp light on the ground is a baked pool texture.

**Why.** In three's forward renderer every lit material evaluates every light for every pixel, so lights multiply
shading cost across the whole screen. The v1 spec capped real street lights at "about 8–16" for this reason. Shadows
from point lights would need six shadow renders each.

**Where.** `src/modules/city/features/streetLights/streetLights.ts`, `src/modules/vehicle/features/lights/vehicleLights.ts`,
`src/modules/vehicle/features/fire/fireView.ts`; the pool in `src/modules/city/model/lampPool.ts`.

### Shadow cost under control

**Decision.** One shadow-casting light with three cascades over a bounded distance; map size from the preset; cascades
updated exactly once per frame; palm, detail and prop shadows switchable per preset (off on Baixa); railings never
cast.

**Why.** Shadow passes redraw every caster once per cascade, so the caster set and the map size dominate their cost.
The manual once-per-frame update stops the water's reflector camera from re-rendering every cascade. Palms, details and
props are the most numerous casters after buildings, so they are the ones a weak preset drops.

**Trade-offs.** On Baixa, palms and street furniture stand unanchored by shadows.

**Where.** `createSky` (`update`, `setShadowMapSize`, `setShadows`) in `src/modules/environment/sky.ts`;
`setPalmShadows`, `setDetailShadows` in `src/modules/city/city.ts`.

### Second scene renders kept small or optional

**Decision.** The two features that render the scene a second time are budgeted: the water's planar reflector runs at
a preset resolution scale (off on Baixa), and the environment map is a tiny cube re-baked at most about once per
second, only when the sun has moved, and never in full night.

**Why.** Each is a whole extra pass over the scene. The environment bake was made cheaper in the final stage 13 review
after `PMREMGenerator`'s own minimum target size was found to cost several milliseconds per bake ([03](03-rendering.md)).

**Where.** `createWater` in `src/modules/city/features/surfaces/waterMaterial.ts`; `rebakeEnvironment` in `sky.ts`.

### Screen-space effects at reduced resolution

**Decision.** GTAO and SSGI run at half resolution; SSR runs at the preset's scale; the anti-aliasing chain not in use
has its render targets disposed; and the graph is rebuilt at most once per frame after a settings change.

**Why.** These are the most expensive per-pixel effects; half resolution quarters their cost, and temporal filtering
plus TRAA hide most of the loss. Disposing the idle chain keeps a preset switch from leaking GPU memory (a stage 13
review-focus item).

**Where.** `createIndirect` and `flush` in `src/modules/rendering/postProcessing.ts`.

---

## Physics data built on the client

### Tile colliders built from the render meshes

**Decision.** City tiles no longer contain collision data. At load, `addCityColliders` builds one Rapier trimesh per
tile by concatenating the tile's buildings, sidewalks and ground meshes (with index offsets), and adds cylinder
colliders for palms and hydrants. The coastal skirt is its own tile layer, drawn but not collided. Lamp posts create
their own breakable colliders.

**Why.** Stage 8 found the tiles carried the same triangles twice: once to draw, once as a `collider` field. Building
the trimesh on the client from data it already downloads cut the download (the plan recorded the city at 30 MB before
the change). The skirt was made a separate layer because it had been merged into the ground after the old collider was
built, and must not collide. The plan required checking that the new trimesh matched the old one triangle for triangle.
Old cached tiles with a `collider` field still load: the field is ignored.

**Alternatives considered.** Recording the ground's collidable index count instead of splitting the skirt out (the
plan's other option).

**Trade-offs.** Some CPU work at load to concatenate arrays. Collision and visuals are now coupled: any change to the
drawn ground layers changes what the car collides with.

**Where.** `src/modules/city/features/colliders/cityColliders.ts`; tile layers in [02](02-city-data-pipeline.md).

---

## What has not been done

These are absent by choice or not yet needed, and are worth knowing when looking for the next win:

- **No occlusion culling.** Buildings behind buildings are still drawn if their tile is in the frustum.
- **No dynamic resolution** or automatic preset selection.
- **No GPU-compressed textures** (KTX2/Basis); WebP only.
- **No instancing for cars**; each car is its own `LOD` of meshes.
- **`?bench` does not exercise traffic, pedestrians or damage**, so their cost is only seen in normal play (the panel's
  FPS, GPU time and draw calls).
