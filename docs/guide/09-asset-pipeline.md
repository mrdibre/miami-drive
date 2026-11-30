# 09 — Asset pipeline

Most of what you see in Miami Drive is generated: buildings, roads, markings and the lane graph come from
OpenStreetMap through the TypeScript build in `tools/city/` (see [02-city-data-pipeline.md](02-city-data-pipeline.md)).
This chapter covers the part that is *not* generated: the third-party models (cars, the player, palms and street
props, pedestrians) and the scanned ground and wall textures. It explains how each downloaded file is turned into a GLB
the game can use, what the runtime expects to find in those files, and why the formats are what they are.

## How this area works

Every third-party model goes through a headless Blender script before it reaches the repo. The download itself never
lands in `public/`: the scripts read it from a local folder, re-cut it, and write a GLB into `public/assets/`. The
GLBs are committed; the downloads and the Blender run are not part of `npm run check`.

```mermaid
flowchart LR
  subgraph Downloads["Downloads (outside the repo)"]
    SF[Sketchfab GLBs]
    MX[Mixamo FBXs]
    RB[Rocketbox FBXs + TGAs]
    PH[Poly Haven / ambientCG scans]
  end
  subgraph Blender["blender -b --python tools/..."]
    PC[cars/prepare_car.py + configs/*.json]
    BP[player/build_player.py]
    PS[scenery/prepare_scenery.py]
    BPED[pedestrians/build_pedestrians.py]
  end
  subgraph Assets["public/assets (committed)"]
    CARS[cars/*.glb]
    PLAYER[player/eric.glb]
    SCEN[scenery/palms.glb, props.glb]
    PED[pedestrians/pedestrians.glb, pedestrian-clips.glb]
    TEX[textures/*/albedo|normal|orm.webp]
  end
  subgraph Runtime["src (GLTFLoader + DRACOLoader)"]
    CM[vehicle/model/carModels.ts]
    PM[player/model/playerModel.ts]
    SM[city/model/sceneryModels.ts]
    CRM[pedestrians/features/view/crowdModels.ts]
    SA[city/features/surfaces/sceneryAssets.ts]
  end
  SF --> PC --> CARS --> CM
  SF --> BP
  MX --> BP --> PLAYER --> PM
  SF --> PS --> SCEN --> SM
  RB --> BPED
  MX --> BPED --> PED --> CRM
  PH -->|resized, re-encoded by hand| TEX --> SA
```

Each script follows the same shape:

1. `bpy.ops.wm.read_factory_settings(use_empty=True)` so no user preference or startup scene leaks into the result.
2. Import the download (glTF or FBX).
3. Bake object transforms into the vertices, so every mesh sits in one known frame: metres, standing on the origin,
   Blender's Z up.
4. Re-cut: split, join, rename, rescale, decimate, re-texture.
5. Export a Draco-compressed GLB with `export_yup=True`, which converts Blender's Z-up into glTF's Y-up.

The loaders at runtime are thin. They load the GLB, look things up **by name**, and throw a descriptive error if a
name is missing. Those names are the contract between the Python tools and the TypeScript game, so most of this chapter
is about what the names and extras mean.

A note on coordinate frames, because every tool depends on it: Blender is Z-up and the exporter maps a Blender point
`(x, y, z)` to glTF `(x, z, -y)`. A car modelled with its nose toward Blender's +Y therefore has its nose toward −Z in
three.js. The exporter converts geometry and transforms, but **not custom data written into extras**. So any coordinates
a tool writes into an extra must already be in the glTF frame (see the lamp anchors below).

## Choosing sources

### Sketchfab, Mixamo and Rocketbox instead of CC0-only

**Decision.** Cars, palms and street props come from Sketchfab (mostly CC BY 4.0). The player is a Renderpeople scan
from Sketchfab, rigged and animated through Mixamo. Pedestrians are Microsoft Rocketbox avatars (MIT) with Rocketbox
clips, plus two Mixamo clips. Only the ground and wall textures are CC0.

**Why.** The stage-14 spec (`docs/superpowers/specs/2026-11-27-miami-drive-real-scenery-design.md`) started CC0-only and
says why that could not last: "there are no realistic CC0 cars, and CC0 people are stylized". The owner reprioritised on
2026-11-27 with realism first, and pre-approved Sketchfab downloads for what was then a private project. Mixamo's auto-rigger
and clip library turn a static scan into an animated character without hand rigging. Rocketbox provides many avatars
that share one Biped skeleton, which is what lets the crowd be animated from one clip set (see below).

**Alternatives considered.** The stage-14 spec weighed:
- CC0 kits for everything. Rejected because stylized cars and people clash with scanned scenery.
- Code-modelled palms and props. These shipped first, in commit `802030e`, and were replaced by Sketchfab models in
  `771c649` ("the procedural palm and prop geometry is gone").

**Trade-offs / costs.**
- Licences other than CC0 put a credit obligation on the project. `public/assets/ASSETS.md` holds the credits.
- Third-party topology is uneven. Each model needs a re-cutting tool, and for cars a per-model config.
- Branded models were accepted while the game was private; it is now a public, non-commercial study project, and
  `ASSETS.md` notes the trademarks (next section).

**Where.** `public/assets/ASSETS.md`, `tools/*/`.

### Branded Ferraris, reversing the v1 "unbranded car" rule

**Decision.** The four car models are Ferraris. The player and the traffic share them, and the game rotates through
them.

**Why.** The v1 design (`docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md`) required an original,
unbranded car that "should not obviously copy one specific real car". When the owner opened the Sketchfab route on
2026-11-27, they said brand concerns are no blocker for a private game. The repository was later made public as a
non-commercial portfolio and study project; the cars stayed, with the trademark note in `ASSETS.md`. They also chose to rotate through several models
rather than pick one hero car. The separate rule against imitating an existing *game* still holds; a real car brand is
not a game's look.

**Alternatives considered.** Keeping the code-built box car of stages 1–12, or using only an unbranded model. The
reason recorded for rejecting them is realism.

**Trade-offs / costs.** This blocks any public release as it stands. The v1 spec already scoped distribution as a
separate later step, which would have to revisit both brands and CC BY credits in-game.

**Where.** `public/assets/cars/`, `src/modules/vehicle/model/carModels.ts` (`CAR_NAMES`).

### Buildings are generated, never downloaded

**Decision.** No building model is downloaded. Every building is extruded from its OSM footprint and shaded by the
procedural facade material.

**Why.** The city is a real South Beach. A downloaded building model has its own footprint and height, and cannot match
the real footprint at that address, so the street grid, sidewalks and collision would disagree with the building. Every
building would also need placing, rotating and fitting by hand. The owner's Sketchfab permission covered buildings too;
the reason to keep generating them is fidelity to the map, not licensing.

**Alternatives considered.** The v1 design left an escape hatch: an override list keyed by OSM id, so a landmark could
later be swapped for a custom model. That list exists (`data/city/overrides.json`, read by `tools/city/build.ts`).
Today it can only *skip* a building, and it is empty.

**Trade-offs / costs.** Facades cannot reach scan-level detail. The realism budget goes into the facade shader, the
scanned plaster, concrete and gravel textures, and code-modelled details (awnings, eyebrows, fins, balconies). See
[03-rendering.md](03-rendering.md).

**Where.** `tools/city/build.ts`, `src/modules/city/features/surfaces/facadeMaterial.ts`,
`src/modules/city/features/details/`.

## Tooling choices shared by every script

### Headless Blender scripts rather than hand edits or an npm step

**Decision.** Every model is processed by a Python script run as
`blender -b --factory-startup --python tools/<area>/<script>.py -- <inputs> <outputs>`. The script's docstring, or the
README for the car tool, documents the arguments. No step runs in `npm run check`.

**Why.**
- **Reproducibility.** Re-running a script on the same download gives the same GLB. A hand-edited `.blend` would hide
  dozens of manual decisions.
- **Reviewability.** The re-cut lives in reviewable code: region boxes, budgets, scale factors, bone maps.
- **Capability.** Blender has the operations the tools need: importers for FBX and glTF, decimation, NLA baking,
  vertex-group editing, and a glTF exporter with Draco.
- **Why outside the npm build** (inferred, not recorded): the inputs are third-party downloads that are not in the
  repo, and Blender is not an npm dependency. The city build, by contrast, regenerates `public/city/` on every
  `dev`/`build` from a committed OSM snapshot.

**Alternatives considered.** Not recorded. Plausible ones are gltf-transform or a Node pipeline. Neither can rig,
retarget or decimate as directly.

**Trade-offs / costs.**
- Re-running a tool needs the original downloads, laid out as each docstring describes. Those downloads are not
  versioned anywhere.
- The scripts use Blender 4.x APIs (`surface_render_method`, `Coat Weight`), so a very old Blender will not run them.
- With no automated tests, the check is visual. `prepare_car.py` takes an optional fourth argument, a file prefix. With
  it, the script renders EEVEE previews (front view, an "exploded" view with the door, hood and trunk opened and the
  bumpers pulled off, and each LOD) so the part split and hinge pivots can be checked by eye.

**Where.** `tools/cars/prepare_car.py`, `tools/player/build_player.py`, `tools/scenery/prepare_scenery.py`,
`tools/pedestrians/build_pedestrians.py`.

### glTF binary (GLB) with Draco geometry compression

**Decision.** Every model ships as a single `.glb` with textures embedded and meshes Draco-compressed
(`KHR_draco_mesh_compression`). Each loader creates a `DRACOLoader`, attaches it to a `GLTFLoader`, and disposes it once
all loads have *settled*.

**Why.**
- glTF is the format three.js loads natively. A GLB is one request per model, with textures, skins, animations and
  extras in one file.
- Draco shrinks vertex data many times over. That matters for the cars, where LOD0 alone is budgeted around 100k
  triangles per model.
- Disposing after `Promise.allSettled` rather than after `Promise.all` comes from the car review (`70b844a`: "the Draco
  decoder outlives failed loads"). If one load failed, `Promise.all` rejected at once and disposed the decoder workers
  while the other loads still needed them.
- No decoder path is configured. In three r187, `DRACOLoader` locates its WASM decoder next to its own module through
  `import.meta.url`, so Vite bundles it with no `public/` copy.

**Alternatives considered.**
- Meshopt compression: not recorded.
- Uncompressed GLB: larger downloads, against the stage-14 anti-goal that download size and start-up time must not grow
  "so much that the game feels slow to open".

**Trade-offs / costs.**
- Draco decoding runs in workers at load time, behind the loading overlay. It costs CPU on start and a WASM fetch.
- Draco is lossy. The car tool sets quantisation explicitly: `export_draco_position_quantization=14`, normals 10 bits,
  UVs 12 bits. The other tools use the exporter's defaults.
- Draco only compresses geometry. Textures make up most of the bytes in the textured GLBs (next section).

**Where.** Each loader (`carModels.ts`, `playerModel.ts`, `sceneryModels.ts`, `crowdModels.ts`); the `export_scene.gltf`
call at the end of each tool.

### Texture formats and sizes: JPEG, WebP, PNG, and no KTX2

**Decision.** Each tool caps and encodes its textures differently:

| Output | Encoding (exporter setting) | Size cap |
|---|---|---|
| `cars/*.glb` | `export_image_format="AUTO"` (keeps the source's PNGs) | 1024 px longest side |
| `player/eric.glb` | JPEG, quality 88 | `TEXTURE_SIZE`: 2048 base colour, 1024 normal |
| `scenery/*.glb` | JPEG, quality 88; Blender falls back to PNG for an image that needs alpha (the palm leaf) | `TEXTURE_MAX` = 1024 |
| `pedestrians/pedestrians.glb` | WebP, quality 85 (`EXT_texture_webp`) | one `ATLAS` per avatar |
| `textures/*/*.webp` | WebP, loaded by `TextureLoader` | 512 to 2048 per map |

**Why.**
- The stage-14 spec allowed "JPG or WebP decoded at load. KTX2 is used only if it adds no new dependency". KTX2
  (GPU-compressed textures) would need a Basis encoder in the toolchain and a transcoder at runtime, so it was not
  adopted.
- JPEG and WebP are decoded by the browser for free.
- The pedestrian atlas carries alpha (hair and glasses are cut-outs). JPEG has no alpha channel, so the exporter would
  write PNG, which is much larger. WebP keeps alpha at lossy sizes. This is a likely reason; the commit does not say.
- The player's base colour gets 2048 because the camera sits close behind the player. That is likely why it gets twice
  the normal map's size; not recorded.
- The car tool keeps PNG through "AUTO". No reason is recorded. The likely cause is that the tool's focus was geometry,
  and the cap (1024) was the only texture rule it applied.

**Alternatives considered.** KTX2/Basis (rejected above); PNG everywhere (too large); 2K everywhere (VRAM).

**Trade-offs / costs.**
- JPEG, WebP and PNG all decode to uncompressed RGBA in GPU memory. A 2048² texture costs about 16 MB of VRAM (plus
  mipmaps) whatever its file size. KTX2 would have cut that roughly four- to eightfold. On the owner's weak GPU this is
  the real cost of the choice.
- The car GLBs still carry PNG textures, which makes them larger than JPEG would.

**Where.** The `export_scene.gltf` calls; `TEXTURE_SIZE`, `TEXTURE_MAX`, `ATLAS` and the image-scaling loop at the end
of `prepare_car.py`.

### Making opaque materials export as opaque

**Decision.** Every tool forces materials that need no transparency to export as opaque:
- They set `surface_render_method = 'DITHERED'`.
- They remove links into the Principled BSDF's `Alpha` input.
- `prepare_car.py` checks the actual alpha texels first (`opaque_alpha`) and treats an image whose alpha is everywhere
  ≥ 0.99 as opaque.

**Why.** Blender's glTF exporter writes `alphaMode: BLEND` whenever a texture's alpha is wired into the BSDF, even if
every texel is opaque. three.js then draws the mesh in the transparent pass, which costs three things:
- no depth writes;
- sorting artefacts;
- problems with TRAA's velocity buffer and shadows.

The car review records the fix: "opaque textures stop exporting as blended". Genuine cut-outs are kept and handled with
alpha *test* at runtime: palm leaves (`LEAF_ALPHA_TEST` in the palm material) and pedestrian hair (`ALPHA_TEST` in
`CrowdMaterial`).

**Alternatives considered.** Fixing `transparent` flags in TypeScript after load. That works, but it spreads knowledge
of each model's quirks into the game.

**Trade-offs / costs.** A model with real partial transparency (car glass) must be excluded by name. The car tool skips
materials whose name starts with `glass`.

**Where.** `opaque_alpha` and the loop after it in `prepare_car.py`; `opaque_unless_cutout` in `prepare_scenery.py`; the
material set-up in `build_player.py`.

## Cars: `tools/cars/prepare_car.py`

Usage (README): `blender -b --python tools/cars/prepare_car.py -- <source.glb> <out.glb> tools/cars/configs/<car>.json [preview-prefix]`.

The input is a Sketchfab car with arbitrary hierarchy, scale, orientation and material names. The output has a fixed
shape:

```
scene (extras.car = JSON metadata)
├── lod0 (empty)
│   ├── body, hood, trunk, door_L, door_R, bumper_F, bumper_R   (pivots at hinges / centres)
│   ├── wheel_FL, wheel_FR, wheel_RL, wheel_RR                   (pivots at wheel centres)
│   └── caliper_FL ... caliper_RR                                (when the model has calipers)
├── lod1 (empty)
│   ├── lod1_body          (everything but wheels, one mesh, a handful of flat materials)
│   └── lod1_wheel_FL ...  (wheels stay separate so they can still spin)
└── lod2 (empty)  same shape as lod1, lighter
```

### Normalise: bake transforms, scale to real length, nose to +Y, origin at mid-wheelbase

**Decision.** The tool takes these steps:
1. Copy shared mesh data so each object owns its mesh.
2. Bake every object's world matrix into its vertices and delete every non-mesh object.
3. Strip loose vertices.
4. Rotate the model so its long axis is Y and its nose is +Y. The config's `front` says where the nose points in the
   download.
5. Scale the long axis to the config's `length`, the real car's length in metres.
6. Put the floor at Z = 0.
7. Once the wheels are found, shift the model along Y so the origin is midway between the axles.

**Why.**
- Every later step (wheel detection, region boxes, pivots) uses absolute metres in one frame. Only that makes a
  per-car config of a dozen numbers possible.
- Loose vertices were skewing bounding boxes, and with them the hinge pivots. The car review records it: "loose
  vertices no longer skew pivots".
- The mid-wheelbase origin matches how the view places the model on the physics body. `vehicleView.ts` scales each
  model by `cfg.wheels.wheelbase / meta.wheelbase` and lifts it by `wheelCenterHeight`. A model centred on its
  wheelbase therefore lines its wheels up with the physics wheels whatever the model's overhangs. That reason is
  inferred from the view code.

**Alternatives considered.** Scaling the model to the physics car in the tool. Rejected in effect: the tool scales to
the *real* length and the view applies the physics scale. Every model then keeps its true proportions, and tuning the
physics wheelbase later needs no re-export.

**Trade-offs / costs.** The model is uniformly scaled at runtime, so its real size and the physics size can disagree a
little. A long-overhang Ferrari can look slightly bigger or smaller than its real self.

**Where.** The top of `prepare_car.py`; `createVehicleView` in `src/modules/vehicle/model/vehicleView.ts`.

### Finding the wheels from geometry, not names

**Decision.** The tool first groups each mesh into *islands*: faces connected through shared vertex positions. It does
this with union-find over positions rounded to half a millimetre, because Sketchfab meshes often have split vertices.

1. **Tyre candidates.** A tyre candidate is an island whose:
   - side profile is roughly square, 0.5–0.9 m tall and long;
   - width is 0.12–0.5 m;
   - centre height is about equal to its radius, which means it rests on the ground.
2. **One per corner.** In each quadrant the tallest candidate becomes that wheel's centre, radius and width.
3. **Fallback.** If a quadrant has no candidate, the tool unions low islands whose material name matches `wheel_mats`.
4. **Assignment.** Every island that fits inside a wheel's radius and width goes into that wheel: rim, tyre, bolts,
   brake disc. Islands with a caliper material become `caliper_<corner>` instead.

**Why.**
- Material and object names on Sketchfab are inconsistent, and a "wheel" object often includes or excludes the tyre.
  Geometry is the one thing every car shares: four round things touching the ground.
- The "fits inside the tyre radius" rule came from the car review: "Wheels take any piece that fits inside the tyre
  radius". It replaced a stricter box-corner test that left tyres in the body.
- Calipers are separate because they steer with the wheel but do not spin. The view parents a caliper to the wheel's
  *steer* node and the wheel to its *spin* node.

**Alternatives considered.** Hand-listing wheel object names in each config. That is fragile across downloads; the
`wheel_mats` fallback is the remnant.

**Trade-offs / costs.**
- The thresholds assume a car-sized vehicle with wheels in the 0.5–0.9 m range. A truck or bike would need new numbers.
- The script fails loudly ("no wheel found for FL") rather than guessing.

**Where.** `islands`, the `cands`/`wheels` block and `wheel_of` in `prepare_car.py`.

### Re-cutting the body into named damage parts with per-car region boxes

**Decision.** Every non-wheel island goes to `body`, `hood`, `trunk`, `door_L`/`door_R` or `bumper_F`/`bumper_R`. The
`region()` function sorts it by its centre against boxes from the config's `regions`:

| Part | Rule |
|---|---|
| Bumpers | Within `bumperF_depth`/`bumperR_depth` of the car's ends and below `bumperF_top`/`bumperR_top` |
| Doors | Between the wheel arches (offset by `door_front_off`/`door_rear_off`), in the `door_z` band, and further out than `door_x` of the half-width. Glass uses the smaller `door_glass_x`, because side windows lean inward. |
| Hood, trunk | Inside their `hood_y`/`trunk_y` ranges, within a central width fraction, above a height. Never glass, so windscreens stay on the body. |

An island longer than `split_faces_over` metres is labelled face by face, because some downloads model the whole shell as
one connected island. Faces inside a wheel arch on such an island still go to the wheel. The config can also:
- drop objects or single-material meshes (`drop_objects`, `drop_materials`);
- name the paint, glass, caliper and interior materials by substring.

**Why.**
- The owner wanted the car "split into named parts (body, hood, trunk, door_L/R, bumper_F/R, wheels) for the future
  damage system".
- The doors are also needed now, for the boarding animation (see [06-player.md](06-player.md)).
- Region boxes in a JSON config are the smallest per-car input that works across differently built models. Each new car
  costs a config tuned by eye with the preview renders, not code.

**Alternatives considered.** Splitting by source object or material names (inconsistent across downloads); hand-cutting
in the Blender UI (not reproducible).

**Trade-offs / costs.**
- Boxes are approximate. A door can keep a sliver of sill, or a hood a strip of wing. The preview's exploded view is the
  check.
- Only `door_L`, `door_R`, `wheel_*` and `caliper_*` are read at runtime today. `hood`, `trunk` and the bumpers are cut
  and pivoted, but nothing animates them yet: the damage stage scoped "dents, body deformation and parts falling off"
  out as a later visual stage (`docs/superpowers/specs/2026-11-27-miami-drive-car-damage-and-health-design.md`).

**Where.** `region`, `labels`, `split` in `prepare_car.py`; `tools/cars/configs/*.json`.

### Hinge pivots baked into the parts

**Decision.** After joining, the tool moves each part's origin to where it rotates and offsets the vertices to match:

| Part | Pivot |
|---|---|
| Doors | Front edge, outer side, mid-height |
| Hood | Rear edge at its top (`hood_hinge` can flip it to the front) |
| Trunk | Its cabin-side edge |
| Bumpers | Their centre |
| Wheels, calipers | The wheel centre |

**Why.** Opening a door at runtime is then one line: `door.rotation.y = ±opening × DOOR_OPEN_ANGLE` in
`vehicleView.ts`, and wheels steer and spin around their own origin. The car review is titled "true hinge pivots". The
earlier pivots were skewed by loose vertices.

**Alternatives considered.** Computing pivots at runtime from bounding boxes. That repeats the tool's work on every load
and needs the model-frame knowledge in TypeScript.

**Trade-offs / costs.** Pivots are bounding-box corners, not modelled hinge axes. A door on a strongly curved body swings
on a vertical axis through its front-outer corner, which is close but not exact.

**Where.** `set_pivot` and the block after it in `prepare_car.py`; `setDoor` in `vehicleView.ts`.

### One `paint` material, so traffic can be repainted and wrecks blackened

**Decision.** The tool replaces every material matching the config's `paint` substrings with one new material named
exactly `paint`. That material keeps the source's base colour, with metallic 0.4, roughness 0.3 and a full clear coat
at roughness 0.03 (exported as `KHR_materials_clearcoat`). Glass materials get a `glass_` prefix.

**Why.**
- `vehicleView.ts` finds meshes whose material name is `PAINT_MATERIAL` (`'paint'`). It clones that material with a new
  colour for traffic cars ("traffic rotates through them and repaints each one"), and swaps in the wreck material when
  a car burns out.
- A single named material makes that a name lookup instead of a per-model list.
- The clear coat gives the lacquered look under the physical lighting of stage 13.
- The `glass_` prefix lets later steps (opaque fix, LOD materials) recognise glass without the config.

**Alternatives considered.** Keeping each model's paint material and listing names per car in TypeScript.

**Trade-offs / costs.**
- The source's paint texture detail, if any, is discarded for a flat lacquer.
- Config substrings can be odd: on `gto288` the paint material in the download happens to be named
  `headlightframer0031`.

**Where.** The `paint` block in `prepare_car.py`; `PAINT_MATERIAL` in `vehicleView.ts`.

### Three levels of detail with triangle budgets and merged materials

**Decision.**
- **LOD0** is the full part hierarchy, decimated to `lod0_tris` if over budget. Parts under 4000 triangles are protected
  from decimation. Heavy interior materials are pre-decimated by `lod0_material_ratio`, so the cockpit does not eat the
  budget meant for the body.
- **LOD1 and LOD2** are world-baked copies:
  - islands with a diagonal under 0.10 m or 0.30 m are dropped (half that for wheels);
  - interior materials are dropped;
  - the rest is decimated to `lod1_tris` or `lod2_tris` and smoothed at 40°;
  - every material is mapped to a few flat ones (`paint` kept, `glass_lod`, `wheel_lod`, `light_lod`, `trim_lod`);
  - all non-wheel parts are joined into one `lod<N>_body` with deduplicated material slots.
- The wheels stay separate as `lod<N>_wheel_<corner>`. Doors and calipers exist only in LOD0.

**Why.**
- Traffic fills the screen with cars. A ~100k-triangle model with dozens of materials is fine for the player's car and
  ruinous repeated across a street full of traffic.
- Merged flat materials cut draw calls: a far car becomes a body with a few slots plus four wheels.
- Keeping `paint` means repainting and wreck swaps work at every distance.
- Wheels stay separate because they visibly spin and steer even at middle distance.

**Alternatives considered.** A single model with no LODs (too heavy for traffic); impostors (not recorded).

**Trade-offs / costs.**
- LOD switches (`LOD_DISTANCES` in `vehicleView.ts`) can pop.
- Doors only animate on LOD0. That is fine because boarding happens at arm's length.
- The view also had to stop shadow cameras from choosing a level. A shadow camera sits far away and would cast LOD2's
  shadow onto LOD0 (`lod.update` override, from the car review).

**Where.** `fit_budget`, `pre_decimate`, `lod_copy`, `lod_material`, `dedupe_slots` in `prepare_car.py`; `LOD_DISTANCES`
in `vehicleView.ts`. Performance context in [04-performance.md](04-performance.md).

### Measurements and lamp anchors in the scene's `car` extra

**Decision.** The tool writes a JSON string to the Blender scene's `car` custom property. The exporter emits it as
`extras`, and three exposes it as `gltf.scene.userData.car`. It holds the name, wheelbase, wheel radius, wheel-centre
height, track widths, overall size, and two lamp anchors (`headlight`, `taillight`).

A lamp anchor is computed in two parts:
- its x and height are the area-weighted centre of the lamp-material faces on the right side, near each end;
- its z is the outermost lamp face (the lamp *tip*).

The anchor is written directly in glTF axes: `{x, y: height, z: -tip}`.

**Why.**
- The view needs the model's own wheelbase and wheel-centre height to scale and seat it on the physics body, and the
  lamp positions to place the light sources ([05-vehicle.md](05-vehicle.md)).
- Computing them once in the tool keeps the loader trivial: `JSON.parse(gltf.scene.userData.car)`.
- The anchor moved to the tip in the car review ("lamp anchors sit at the lamp tips"). A centroid sat inside the
  bodywork, so lights shone from within the car.
- The manual axis flip exists because extras are opaque to the exporter's Z-up to Y-up conversion.

**Alternatives considered.** Measuring the model in TypeScript after load. Doable for size, harder for "where are the
lamps" without material names.

**Trade-offs / costs.**
- `CarModelMeta` declares only the fields the game reads. The JSON also carries length, width, height and tracks that
  nothing reads today.
- An earlier `bodyMin`/`bodyMax` pair was removed when the chassis box stopped depending on it.

**Where.** `lamp_anchor` and `meta` in `prepare_car.py`; `CarModelMeta` and `loadCarModels` in
`src/modules/vehicle/model/carModels.ts`.

### Runtime contract for cars

`loadCarModels` loads every name in `CAR_NAMES` in parallel and reports progress to the loading overlay. It requires
`lod0`, `lod1` and `lod2` nodes. The view then requires:
- `wheel_<id>` (LOD0) or `lod<N>_wheel_<id>`, for every wheel id in the car config;
- optionally `caliper_<id>`, `door_L` and `door_R`;
- the material name `paint`.

The view clones each level per car and renders every level once behind the loading overlay (`showEveryLevel`), so no
shader compiles mid-drive.

## Player: `tools/player/build_player.py`

Usage (docstring): `blender -b --factory-startup --python tools/player/build_player.py -- <mixamo dir> <source.glb> <out.glb>`.

The inputs are:
- the Renderpeople "Eric" scan from Sketchfab (`source.glb`);
- `character.fbx`: the same scan after Mixamo's auto-rigger, downloaded *with skin*;
- one `<clip>.fbx` per animation, downloaded *without skin*.

The output is `eric.glb`: one skinned mesh named `body` under an armature named `player`, with one animation per clip
file, named after the file.

### Mixamo auto-rig, then restore the scan's material

**Decision.** The tool rigs the character with Mixamo's auto-rigger and takes skeleton and skin weights from
`character.fbx`. It takes the *material* from the original Sketchfab GLB:
- textures resized to `TEXTURE_SIZE` (2048 base colour, 1024 normal);
- alpha links removed and alpha forced to 1;
- backface culling on;
- roughness set to the constant `ROUGHNESS` (0.75).

**Why.** The docstring explains: "Mixamo's auto-rigger … drops the source's textures, so the source model's material is
copied back (Mixamo keeps the UVs)". The auto-rigger saves hand-rigging a scan. The roughness constant's reason is not
recorded. Likely the scan's own roughness read as too shiny or too flat under the stage-13 lighting.

**Alternatives considered.** Hand rigging in Blender (out of scope for the project's tooling); a pre-rigged Sketchfab
character (the chosen scan was "Rigged 001", but the commit uses Mixamo's rig so Mixamo clips apply directly).

**Trade-offs / costs.**
- The skeleton is Mixamo's (`mixamorig:*` bones), so every clip must come from Mixamo or be retargeted onto it.
- Auto-rig weights are generic, and can deform badly at extreme poses.

**Where.** The material block and `character` import in `build_player.py`.

### Clips downloaded without skin, retargeted by baking world rotations

**Decision.** For each clip FBX, the tool works like this:
1. Import the FBX.
2. Add a `COPY_ROTATION` constraint on every pose bone of the character, pointing at the same-named bone of the clip's
   skeleton.
3. Bake with `bpy.ops.nla.bake(visual_keying=True, clear_constraints=True)` into a new action named after the file.
4. Delete the clip's objects and action.

**Why.** The docstring: "The clips' skeletons rest in a T-pose while the character's rests in its scan's A-pose, so each
clip is retargeted by baking world-space bone rotations onto the character." Local bone rotations are relative to the
rest pose. Copying them between skeletons with different rests would add the T-vs-A difference to every frame, and the
arms would sit about 45° off. World rotations say where each bone points, which is what the motion means. Downloading
clips without skin keeps each FBX small and avoids importing a second mesh.

**Alternatives considered.** Downloading every clip with skin on the character itself. Not recorded why not; inferred:
the tool would then have to merge many skinned copies. Blender retarget add-ons were not used, which keeps the tool to
stock Blender.

**Trade-offs / costs.**
- Baking with visual keying samples every frame, which makes files larger than sparse keys would.
- Works only because both skeletons are the same Mixamo rig, with matching bone names and bone axes. The pedestrian
  tool shows what it takes when that is not true.

**Where.** `bake()` in `build_player.py`.

### Hips copy height only, except the car clips

**Decision.**
- The hips bone gets a `COPY_LOCATION` constraint with X and Y off: only the height is copied.
- The exceptions are `TRAVEL_CLIPS`: `enterLeft`, `enterRight`, `exitLeft` and `exitRight`. These keep the full hips
  travel.

**Why.** The docstring: "the game moves the character, so any travel baked into a clip would drag the mesh off its
collider. The car clips are the exception; the game anchors them to the car instead." The kinematic character
controller owns the position ([06-player.md](06-player.md)). The animation may only bob the hips up and down. For
boarding, the opposite holds: the body must follow the clip's path into the seat. `playerModel.ts` turns the hips
position and rotation tracks of those clips into a `HipsPath`, which the boarding code follows relative to the car.

**Alternatives considered.**
- Mixamo's "In Place" download option. It only exists for some clips and drops vertical motion too.
- Stripping root motion at runtime: possible, but the tool is the one place that knows the rig.

**Trade-offs / costs.**
- Locomotion speed must be matched in code: `NATURAL_SPEED` in `playerAnimator.ts` scales playback to ground speed.
  Otherwise feet slide.
- The mirrored right-side clips are separate downloads (Mixamo's mirror option), not mirrored in code.

**Where.** `HIPS` and `TRAVEL_CLIPS` in `build_player.py`; `hipsPath` in `playerModel.ts`; `boarding.ts`.

### Centimetres to metres on the armature, and one NLA track per clip

**Decision.**
- After baking, the tool multiplies the armature's object scale by `CM_TO_M` (0.01).
- It puts each action on its own muted NLA track.
- It exports with `export_animation_mode='NLA_TRACKS'`, `export_anim_slide_to_zero=True`, `export_force_sampling=True`
  and `export_def_bones=True`.

**Why.**
- "Mixamo's FBX is in centimetres". Scaling the armature object after baking keeps the baked keys in the units they were
  sampled in, while the exported node carries the 0.01.
- NLA-track export is how Blender's glTF exporter writes several named animations from one armature.
- Slide-to-zero makes every clip start at t = 0.
- Deform-bones-only drops helper bones.

**Alternatives considered.** Applying the scale to the armature data (would need re-scaling every location key).

**Trade-offs / costs.** The 0.01 scale and the FBX axis rotation live on the armature node in the GLB. Runtime code that
reads raw bone tracks must apply that node's matrix. `hipsPath` does exactly this (`applyMatrix4(armature.matrix)`).

**Where.** The end of `build_player.py`; `hipsPath` in `playerModel.ts`.

### Runtime contract for the player

`loadPlayerModel` needs these names:
- every clip in `PLAYER_CLIPS`, named after its Mixamo file;
- the hips bone `mixamorigHips`. `GLTFLoader` sanitises node names, so `mixamorig:Hips` loses its colon.

It trims two clips at runtime with `AnimationUtils.subclip` (`FRAME_RANGES`: the climb starts from a long hang, the get-up
ends in a long idle). Adding a clip therefore means three steps: download the FBX into the Mixamo folder, re-run the
tool, and add the name to `PLAYER_CLIPS`.

## Scenery: `tools/scenery/prepare_scenery.py`

Usage (docstring): `blender -b --factory-startup --python tools/scenery/prepare_scenery.py -- <source dir> <out dir>`.

The source folder holds:
- `coconut_pack.glb` (Next Spring's palm pack);
- `hydrant.glb`, `bench.glb` and `trashcan.glb`.

Two GLBs come out:
- `palms.glb`: `palm<N>_trunk`, `palm<N>_leaf`, `palm<N>_lod1_trunk` and `palm<N>_lod1_leaf` for each chosen palm;
- `props.glb`: `<prop>_<i>`, one mesh per material.

Every mesh is baked into world space, standing on the origin in metres, so the game can instance its geometry directly.

### Re-cutting the palm pack: chosen palms, real scale, trunk base on the origin

**Decision.**
- **Palms kept.** Only the palm numbers in `PALMS` are kept: "Straight or gently leaning trunks only; the pack's S-curved
  palms look odd lining a street".
- **Scale.** Each palm is scaled by `PALM_SCALE` (0.3), because "the pack is modelled at roughly three times life size;
  this brings its trunks near a coconut palm's 0.5 m".
- **Origin.** The palm is centred on the centroid of the trunk's bottom half-metre and dropped to Z = 0.
- **Parts.** The trunk and leaf of each palm stay separate meshes.

**Why.**
- Centring on the trunk base, not the bounding box, matters for leaning palms. A bounding-box centre would put the trunk
  off its placement point, and the palm would float beside where OSM maps the tree.
- Trunk and leaf stay separate because they need different materials: the leaf is double-sided with alpha test, the
  trunk is opaque. Each part's height also feeds the wind weights computed in `palmView.ts`.

**Alternatives considered.** The stage-14 spec's code-modelled palms (shipped, then replaced for realism).

**Trade-offs / costs.**
- A handful of palm shapes, varied at runtime by yaw, tilt, scale and tint from a position hash (`palmView.ts`).
- Repetition is possible on long rows.

**Where.** `PALMS`, `PALM_SCALE`, `build_palms` in `prepare_scenery.py`; `palmView.ts`, `palmMaterial.ts`.

### A decimated far LOD for each palm

**Decision.** Each palm part gets a decimated copy (`PALM_LOD1_RATIO`: trunk 0.3, leaf 0.45) named `palm<N>_lod1_<part>`.

**Why.** There are many palms along Ocean Drive and wherever OSM maps a tree. The commit records that the decimated copy
is drawn beyond 70 m (`NEAR_DISTANCE` in `src/modules/city/features/palms/config.ts`), re-sorted between the near and
far instanced meshes as the viewer moves. The leaf keeps more of its triangles than the trunk because its silhouette is
what reads at distance.

**Alternatives considered.** Fewer fronds or no shadows for far palms (the spec's fallback idea); billboards (not
recorded).

**Trade-offs / costs.**
- Two instanced meshes per palm part and level, with `frustumCulled = false`, because instances move between levels and
  no single bounding box covers them.
- A re-sort whenever the viewer moves `RESORT_DISTANCE`.

**Where.** `decimate`, `PALM_LOD1_RATIO` in `prepare_scenery.py`; `createPalms` in `palmView.ts`.

### Props scaled to real heights and joined per material

**Decision.**
- Each prop is scaled uniformly to a real-world height from `PROP_HEIGHTS` (hydrant, bench, trash can), centred on its
  footprint and floored at Z = 0.
- Its meshes are joined into one mesh per material, named `<prop>_<i>`.

**Why.**
- Sketchfab props come at arbitrary scales. A target height in metres is the one number that makes them right next to a
  car and a person.
- Joining by material is explained in the code: "One mesh per material, so each prop instances as few draw calls as it
  has materials". `propsView.ts` builds one `InstancedMesh` per part.

**Alternatives considered.** Joining everything into one mesh with a texture atlas (fewer draws, more tool work; not
recorded).

**Trade-offs / costs.** Props with many materials cost that many draw calls, regardless of how many props are on screen.

**Where.** `PROP_HEIGHTS`, `join_by_material`, `build_props` in `prepare_scenery.py`;
`src/modules/city/features/props/propsView.ts`.

### Texture cap and opaque export

**Decision.**
- Every image above `TEXTURE_MAX` (1024) is scaled down.
- Every material exports opaque except the palm leaf material (`Leaf`), which keeps its alpha as a cut-out.

**Why.** The stage-14 spec set 1K as the default texture size for the owner's GPU. The opaque-export reasons are covered
in the shared section above.

**Trade-offs / costs.** The props GLB is still the larger of the two, because each prop arrives with its own set of
textures.

**Where.** `shrink_images`, `opaque_unless_cutout` in `prepare_scenery.py`.

### Runtime contract for scenery

`loadSceneryModels` collects every mesh by name:
- **Palms.** Names are parsed with `PALM_PART` (`/^palm(\d+)_(lod1_)?(trunk|leaf)$/`). Every palm must have trunk and
  leaf at both levels, or loading throws. Palm numbers are only identifiers, so adding a palm to `PALMS` needs no game
  change.
- **Props.** Each prop's parts are found by the `<kind>_` prefix for each entry in `PROP_KINDS`. Adding a prop kind
  needs:
  - a new `PROP_HEIGHTS` entry;
  - a `PROP_KINDS` entry;
  - placements from the city build ([02-city-data-pipeline.md](02-city-data-pipeline.md)).

## Pedestrians: `tools/pedestrians/build_pedestrians.py`

Usage (docstring): `blender -b --factory-startup --python tools/pedestrians/build_pedestrians.py -- <avatars dir> <rocketbox clips dir> <mixamo dir> <out dir>`.

The inputs are:
- one folder per Rocketbox avatar, with its FBX and `*_color.tga` textures;
- Rocketbox's motion-extracted clip FBXs;
- the player's Mixamo folder, reused for the `fallBack` and `getUp` clips.

Two GLBs come out:
- `pedestrians.glb`: every avatar as its own skinned mesh and armature, no animations;
- `pedestrian-clips.glb`: one bare armature named `clips` carrying every clip as an animation, plus a `clipSpeeds`
  extra.

The runtime side, instanced skinning from a bone texture posed on the CPU, is
[08-pedestrians.md](08-pedestrians.md). This section covers only what the files must look like for it to work.

```mermaid
flowchart TB
  A[Avatar FBX] --> N[normalized_avatar: apply transforms,<br/>fold face bones, adopt unweighted vertices]
  N --> AT[packed_atlas: one texture per avatar]
  AT --> P[pedestrians.glb]
  R[Male_Adult_01 normalised] --> RIG[bare rig 'clips']
  RC[Rocketbox clip FBX] -->|same Biped: copy world rotations,<br/>scale pelvis height| RIG
  MC[Mixamo clip FBX] -->|bone map + T-pose swing alignment| RIG
  RIG --> C[pedestrian-clips.glb + clipSpeeds]
```

### One clip set for every avatar, on a shared Biped skeleton

**Decision.**
- Clips are baked once, onto a bare rig made from the reference avatar (`REFERENCE`, a Rocketbox male). They ship in
  their own file.
- Avatars ship without animations.
- At runtime any clip drives any avatar. Only the pelvis height is rescaled per avatar (`pelvisScale` in
  `crowdModels.ts`).

**Why.** The docstring: "every Rocketbox avatar shares the Biped skeleton, so a clip's bone rotations fit them all and
only the pelvis height is rescaled." One clip set means:
- one sampled rotation table per clip at load;
- one animation system for the whole crowd;
- a file size that does not grow with the number of avatars.

**Alternatives considered.** Embedding clips in each avatar (duplicated data); a different avatar library (Rocketbox's
shared skeleton is the deciding feature).

**Trade-offs / costs.**
- Avatars must truly share the skeleton. The loader throws "does not share the crowd skeleton" otherwise, and two of the
  normalisation steps below exist to guarantee it.
- Limb proportions differ between avatars while rotations are shared. Small foot-slide or hand clipping is accepted.

**Where.** `REFERENCE`, the main block of `build_pedestrians.py`; `skeletonOf`, `avatarOf` in `crowdModels.ts`.

### Normalising each avatar: transforms applied, face bones folded, unweighted vertices adopted

**Decision.** `normalized_avatar` takes these steps:
1. Delete empties and the import's action, and reset the pose to rest.
2. Apply location, rotation and scale to the armature and mesh, giving metres, identity object transforms and the feet
   at the origin.
3. Merge the weights of every bone under `Bip01 Head` into the head vertex group, and delete those bones
   (`fold_face`).
4. Give every vertex that no bone weights the weights of its nearest weighted vertex, found with a KD-tree
   (`adopt_unweighted`).

**Why.**
- **Transforms.** Rocketbox FBXs carry their unit and axis conversion on the objects. Once applied, every avatar's bone
  rest matrices are in the same frame as the clip rig's. The runtime computes each avatar's bind matrices straight from
  `boneInverses` and `bindMatrix`.
- **Face bones.** The docstring: "The face bones are folded into the head since nothing animates them, which keeps the
  skeleton small enough for the game to pose every pedestrian on the CPU." Every bone costs CPU per pedestrian per
  frame, and three texels per bone (`BONE_TEXELS`) in each instance's row of the bone texture.
- **Unweighted vertices.** From the code comment: "A few avatars have vertices no bone moves, which the glTF exporter
  would pin to an extra root bone". That extra bone would break the shared skeleton.

**Alternatives considered.** Keeping face bones for expressions (nothing animates them); fixing weights by hand in
Blender (not reproducible).

**Trade-offs / costs.**
- No facial animation is possible without rebuilding.
- Adopted vertices move with their neighbours, which is right for stray verts and wrong for a genuinely separate
  accessory. The tool prints `ADOPTED <name> <count>` so a surprising count shows up.

**Where.** `normalized_avatar`, `fold_face`, `adopt_unweighted` in `build_pedestrians.py`.

### A per-avatar texture atlas with cut-out colour fill

**Decision.** Each avatar's separate materials (body, head, and cut-out parts such as hair and glasses) are packed into
one `ATLAS`-sized image (1536 × 1024):

```
 0                1024           1536
 +----------------+--------------+ 1024
 |                |    head      |
 |     body       +--------------+  512
 |  (1024x1024)   | cut-out 1    |
 |                | cut-out 2 …  |  (equal horizontal slices)
 +----------------+--------------+ 0
```

- UVs are remapped into each region. `u % 1.0` folds wrapped UVs into the tile.
- Body and head alpha are forced to 1.
- In cut-out regions, every transparent texel's colour is replaced by the mean colour of the opaque texels.
- The avatar gets one material: roughness `ROUGHNESS`, with the atlas in base colour and alpha.

**Why.**
- **One material per avatar.** The crowd draws one instanced mesh per avatar, so the whole crowd costs a draw call per
  avatar on screen. Several materials would multiply that.
- **The colour fill.** The code comment: "Transparent texels keep the opaque texels' mean colour so filtering never
  bleeds the source's magenta." Rocketbox's transparent texels are magenta, and bilinear filtering and mipmaps blend
  neighbouring texels. Without the fill, hair edges would get a pink fringe.
- **WebP.** The atlas has alpha. WebP keeps it at a lossy size, where JPEG cannot hold alpha at all (see the format
  section).

**Alternatives considered.** Keeping Rocketbox's separate materials (more draw calls); dilating texels outward
(more correct at the edges; the mean colour is simpler and enough at crowd distance).

**Trade-offs / costs.**
- Fixed regions downscale each source texture. A pedestrian's face gets a 512² quarter.
- UVs that cross a tile boundary inside one face would tear under the `% 1` fold. This is inferred as a theoretical
  risk; Rocketbox UVs stay inside their tiles.
- The cut-outs are alpha-tested at `ALPHA_TEST` (0.5) in `CrowdMaterial`, so hair edges are hard rather than soft.

**Where.** `ATLAS`, `atlas_regions`, `packed_atlas`, `atlas_material` in `build_pedestrians.py`; `CrowdMaterial` in
`src/modules/pedestrians/features/view/crowdMaterial.ts`.

### Rocketbox clips copied by world rotation, pelvis height rescaled

**Decision.** Each Rocketbox clip is baked onto the `clips` rig with an identity bone map.
- **The `bake()` loop.** Bones are walked parents first. For each frame, every mapped bone takes the source bone's
  *world* rotation. Its translation comes from the parent chain at rest, and the result is keyed as a local quaternion.
- **The pelvis.** It also keys a location. X and Y stay at rest; Z is the source pelvis height times a ratio.
- **Female clips.** These are baked onto the male reference rig with the ratio `male pelvis height / female pelvis
  height`, so a female walk keeps its legs straight on the shared rig.
- **Frames.** `ROCKETBOX_CLIPS` can trim a clip. Looping clips drop their last frame, "which repeats the first".

**Why.** It is the same idea as the player tool: world rotations transfer motion regardless of rest-pose differences.
Rocketbox avatars share bone names and axes, so no offset is needed. The bake is done by hand rather than with
constraints and `nla.bake`. That gives exact control over the pelvis and over which frames are keyed, and the same
`bake()` serves the Mixamo path below.

**Alternatives considered.** Not recorded.

**Trade-offs / costs.**
- Every frame is keyed: no curve simplification.
- Horizontal pelvis motion is discarded. The game moves pedestrians along the walkway graph, as with the player.

**Where.** `bake`, `bake_rocketbox`, `clip_frames`, `ROCKETBOX_CLIPS` in `build_pedestrians.py`.

### Clip speeds measured in the tool, stored in the `clipSpeeds` extra

**Decision.** Rocketbox clips are *motion-extracted*: the root object travels. The tool measures that travel from the
first frame to one past the last, divides it by the clip's duration, and stores metres per second per clip in a JSON
`clipSpeeds` custom property on the `clips` rig. It reaches the game as `rig.userData.clipSpeeds`.

**Why.**
- At runtime a clip's speed lets the animator play it at `rate = pedestrian pace / clip speed`, which keeps feet from
  sliding.
- It also lets the animator pick, per pedestrian, a walk style whose own speed fits their pace (`GAIT_FIT` in
  `crowdAnimator.ts`).
- The loader treats "has a speed" as "loops" (`loops: speed !== undefined`). The non-looping Mixamo clips get no entry.
- Measuring in the tool avoids hand-typed numbers that would drift from the files.

**Alternatives considered.** A hand-maintained table of speeds in TypeScript (drifts; this is how the player does it with
`NATURAL_SPEED`).

**Trade-offs / costs.** "Has a speed means loops" couples two meanings in one field. A future looping clip with no
travel (a new idle) still works only because idles travel ~0 m/s and still get an entry.

**Where.** `bake_rocketbox` and `rig['clipSpeeds']` in `build_pedestrians.py`; `sampledClip` in `crowdModels.ts`;
`crowdAnimator.ts`.

### Mixamo clips retargeted onto Biped with a T-pose swing alignment by joint positions

**Decision.** The knockdown clips `fallBack` and `getUp` come from Mixamo, the same downloads as the player's. They are
retargeted onto the Biped rig in five steps:

1. **Bone map.** `MIXAMO_BONES` maps Mixamo names to Biped names, spine through fingers. Unmapped Biped bones stay at
   rest.
2. **Reference pose.** The Mixamo clip files rest in a T-pose, so each clip's own rest is the source reference.
   (While the retarget was being debugged, the auto-rigged `character.fbx` bind pose was tried as the reference
   instead; it gave identical results, which is how the real fault, the bone axes below, was isolated.)
3. **Yaw alignment.** A yaw `align` is computed from the hips' left-to-right direction in each skeleton (thigh to thigh),
   so both face the same way.
4. **Per-bone swing.** For each mapped bone, a *swing* rotates the Biped bone's direction onto its Mixamo counterpart's
   T-pose direction. The direction is measured from the bone's joint to its child's joint (`AIM`).
5. **Offset and bake.** Each bone's offset is `(align · R_mixamoRest)⁻¹ · swing · R_bipedRest`. The bake then sets each
   Biped bone's world rotation to `align · R_mixamoWorld(frame) · offset`. The pelvis height is scaled by the ratio of
   the two rest hip heights. `getUp` is trimmed by `MIXAMO_CLIPS` to frames 60–185: "The get-up clip lies still for
   its first two seconds and stands idle after it is up".

**Why.** The two skeletons differ in three ways at once:
- **Bone names.** Solved by the map.
- **Rest pose.** Mixamo rests in a T-pose; Rocketbox's Biped rests in an A-pose.
- **Bone axes.** The decisive problem, in the code's words: "Biped bones do not point along their own axis, so a bone's
  direction is taken from its joint to its child's." In 3ds Max's Biped, a bone's local axes are unrelated to the
  direction from its head to its tail as Blender sees it. A plain world-rotation copy, as in the player tool, would
  therefore turn each Biped bone to the Mixamo bone's *orientation*, and the limb would point the wrong way.

The swing fixes this per bone. At the Mixamo T-pose frame, the formula gives the Biped bone exactly
`swing · R_bipedRest`, which is the Biped bone in a T-pose. Every later frame applies the source's rotation *relative
to its T-pose*. The motion carries over, and the rest-pose and axis differences cancel.

**Why Mixamo clips at all.** The commit and README say only that the player's Mixamo fall and get-up are reused. The
likely reasons are not recorded. One is that the Rocketbox clip set used has no knockdown and get-up. The other is that
reusing the player's clips makes a knocked-down pedestrian move like a knocked-down player. The owner chose
fall-and-get-up over ragdoll or staying down (see [08-pedestrians.md](08-pedestrians.md)).

**Alternatives considered.** Blender's retargeting add-ons (not stock); a ragdoll (rejected by the owner for
knockdowns).

**Trade-offs / costs.**
- **Twist.** The swing aligns each bone's *direction* only. Twist about the bone axis is taken from the source's rest
  relationship, so forearm and finger twists can be slightly off.
- **Unmapped bones.** Biped bones without a Mixamo counterpart stay at rest during these clips.
- **Two trims.** The same `getUp` file is trimmed in two places with different ranges: by the pedestrian build
  (`MIXAMO_CLIPS`) and at runtime for the player (`FRAME_RANGES` in `playerModel.ts`).

**Where.** `MIXAMO_BONES`, `AIM`, `bake_mixamo` in `build_pedestrians.py`.

### Export: two files, NLA tracks, WebP

**Decision.**
- **What goes where.** `export(..., use_selection=True)` writes `pedestrians.glb` from the avatars with
  `export_animations=False`. It writes `pedestrian-clips.glb` from the rig alone, with each baked clip on its own muted NLA
  track. Imported clip files are discarded together with every action they brought (`discard`), so FBX helper
  actions such as `Bip01 Footsteps` never reach the export.
- **Shared settings.** Both use `NLA_TRACKS`, slide-to-zero, forced sampling, extras on, WebP at quality 85, Draco, and
  deform bones only.

**Why.** Avatars and clips change independently, and the runtime treats them differently. Each avatar becomes an instanced
mesh with remapped `skinIndex`. The clips are sampled once at `CLIP_FPS` into flat `Float32Array`s of quaternions per
bone plus a pelvis track (`sampledClip`), for CPU posing.

**Runtime contract.** The loader expects these names:
- a node named `clips`, whose pelvis is `Bip01_Pelvis` (sanitised from `Bip01 Pelvis`);
- `clipSpeeds` in its extras;
- clip names with an `f_` or `m_` prefix and the walk, run and idle stems listed in `crowdAnimator.ts`, plus `fallBack`
  and `getUp`;
- avatars whose names contain `Female` for women. The `female` flag comes from the Rocketbox folder name.

`GLTFLoader` makes node names unique, so every avatar after the first has its bones suffixed `_<n>`. The loader strips
that suffix (`UNIQUE_SUFFIX`) when it maps each avatar's joints onto the canonical bone order.

**Trade-offs / costs.** Forced sampling keys every bone on every frame, including translation and scale tracks the
runtime ignores (it reads only rotations and the pelvis position), so the clips file is larger than the data used.

**Where.** `export` and the main block of `build_pedestrians.py`; `loadCrowdModels` in `crowdModels.ts`.

## Scanned textures under `public/assets/textures`

### CC0 photo-scanned PBR sets, packed as albedo, normal and ORM WebP

**Decision.**
- Ground and wall surfaces use scanned CC0 sets from Poly Haven and ambientCG. Each set is `albedo.webp`, `normal.webp`
  and `orm.webp`.
- ORM packs ambient occlusion in R and roughness in G, with B unused.
- Normal maps use the OpenGL convention.
- `sceneryAssets.ts` loads them with `TextureLoader`, sets the colour space per map (`SET_MAPS`: sRGB for albedo, none
  for normal and ORM) and sets `RepeatWrapping`.

**Why.**
- The stage-14 spec: "scanned CC0 photo sets … mixed with code-generated variation", because scanned surfaces "change
  most of the screen at once" at an affordable cost.
- ORM packing is the spec's "pack roughness with other single-channel maps (ORM-style) wherever it saves a texture".
- City geometry has no UVs, so these textures are projected in world space (planar on ground, box/triplanar on walls)
  and broken up with macro variation against visible tiling. See [03-rendering.md](03-rendering.md).
- Only albedo is colour data. Normals and roughness must be read linearly, or lighting comes out wrong.

**Alternatives considered.**
- KTX2: rejected unless it needs no new toolchain dependency.
- PNG: too large.
- Separate roughness and AO files: an extra texture fetch and more memory.

**Trade-offs / costs.**
- The resizing and re-encoding were done by hand at download time. There is no script in `tools/` for textures, so
  rebuilding a set means repeating that by hand.
- Sizes are mixed (see the contradictions list).

**Where.** `public/assets/textures/`, `src/modules/city/features/surfaces/sceneryAssets.ts`,
`groundMaterial.ts`, `facadeMaterial.ts`.

### Asphalt keeps only a normal map

**Decision.**
- Roads use only `textures/asphalt/normal.webp`, the fine-aggregate normal map from Poly Haven's *Asphalt Pit Lane*.
- The colour and roughness come from code: near-black, smooth.
- The first asphalt sets (*Asphalt 02* with its albedo and ORM, and the pit-lane set as a patch texture) were removed in
  `802030e`: "smooth black asphalt".

**Why.** The commit records only the outcome ("smooth black asphalt"), not the reasoning. The owner's standing
constraints explain the direction: realism first, and asphalt must never look like a mirror. Inferred from the code:
driving roughness and colour from code gives exact control of the specular response. It also gives the markings
layer's wheel-track darkening a known base to darken. The scanned normal map is kept for fine aggregate detail. See
[03-rendering.md](03-rendering.md) for the material itself.

**Trade-offs / costs.** Roads lose scanned colour variation. The material adds it back procedurally.

**Where.** `TEXTURE_SETS.asphalt` in `sceneryAssets.ts`; `groundMaterial.ts`.

## Licensing and attribution

### One `ASSETS.md` beside the files

**Decision.** `public/assets/ASSETS.md` lists every file under `public/assets/`: asset name, source URL, author, licence
and the files it covers. Below the table it explains the conventions a reader of the GLBs needs:
- ORM channels and the OpenGL normals;
- car part and LOD names, and the `car` extra;
- player clip names;
- pedestrian atlas, face-bone folding and `clipSpeeds`;
- palm and prop naming.

**Why.**
- CC BY 4.0, used by the Sketchfab models, requires credit. The credit lives in the repository, which is published
  with the game, rather than in-game.
- The spec asked for "a single file in the repo" listing every downloaded asset.
- CC0 needs no credit, but the textures are recorded too, so every file's provenance is answerable.
- Mixamo's terms (royalty-free in projects) and Rocketbox's MIT licence are recorded per file.
- A Mixamo clip baked into a Rocketbox rig, as with `fallBack` and `getUp` in `pedestrian-clips.glb`, is credited
  under both.

**Alternatives considered.** Per-folder `LICENSE` files (the v1 plan's `LICENSES.md` idea); in-game credits (only
needed if the game is ever distributed).

**Trade-offs / costs.**
- `ASSETS.md` describes file contents (part names, clip names), so it must change whenever a tool changes its output
  naming.
- The city tiles carry OSM's ODbL obligations, which are separate and only matter on distribution
  ([02-city-data-pipeline.md](02-city-data-pipeline.md)).

**Where.** `public/assets/ASSETS.md`.

## Adding a new asset: the checklist this pipeline implies

1. Download into its own empty folder outside the repo. Never execute anything that came with it.
2. Record source, author and licence in `public/assets/ASSETS.md`.
3. Extend or configure the right tool:
   - **A car:** a new `tools/cars/configs/<car>.json` with `length`, `front`, material substrings and region boxes,
     tuned with the preview renders. Then add the name to `CAR_NAMES` in `carModels.ts`.
   - **A player clip:** the FBX (without skin) in the Mixamo folder, plus the name in `PLAYER_CLIPS`.
   - **A palm:** its number in `PALMS`.
   - **A prop:** a `PROP_HEIGHTS` entry, plus a `PROP_KINDS` entry and placements in the city build.
   - **An avatar:** a folder in the avatars directory; it must be a Rocketbox Biped.
   - **A pedestrian clip:** an entry in `ROCKETBOX_CLIPS` or `MIXAMO_CLIPS`, and in `crowdAnimator.ts` if it is a new
     gait.
4. Re-run the tool, then `npm run check`, then look at it in the browser at the end of the stage.

## Things in this area that look wrong or contradictory

These were found while writing this chapter and are recorded here, not fixed:

- **Texture sizes break the stage-14 rule.** The spec set "Textures are 1K. 2K is allowed only for asphalt". On disk,
  `concrete`, `grass` and `sand` ship 2048² albedo and normal maps, while asphalt's only map is 1024². The reason is not
  recorded.
- **`ASSETS.md` overstates WebP.** It says "Textures are resized and re-encoded as WebP". That is true of
  `textures/`. The GLBs embed PNG (cars, the palm leaf), JPEG (player, scenery) or WebP (pedestrians).
- **`getUp` is trimmed twice, differently.** The pedestrian build trims it (`MIXAMO_CLIPS`); the player trims it at
  runtime (`FRAME_RANGES`).
- **`prepare_car.py` is undocumented in itself.** It has no docstring, unlike the other three tools. Its optional
  fourth `preview` argument is not mentioned in the README usage line.
- **A latent `blend_method` bug.** In `prepare_car.py`, `m.blend_method = "OPAQUE" if hasattr(m, "blend_method") else
  None` assigns even when the attribute is missing, which would raise on a Blender without `blend_method`.
- **The `car` extra carries unread fields.** `length`, `width`, `height`, `trackFront` and `trackRear` are not declared in
  `CarModelMeta` and nothing reads them. Likewise, `hood`, `trunk` and `bumper_*` are produced for a damage stage that
  has not happened yet.
- **Texture preprocessing is not reproducible.** There is no script for the textures, so how `textures/` was resized
  and packed lives only in the commit history and `ASSETS.md`'s prose.
