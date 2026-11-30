# Assets

Every file under `public/assets/` is listed here with its source and licence. The game is a non-commercial study
project, so CC-BY models from Sketchfab are used alongside CC0 textures; CC-BY requires the credit kept below. The
car models depict real Ferrari cars; the brand and its trademarks belong to their owner and are shown here only as
part of this non-commercial project. Textures are resized and
re-encoded as WebP; `orm` packs ambient occlusion in R and roughness in G (B is unused), and normal maps use the OpenGL
convention.

| Asset | Source | Author | Licence | Files |
|---|---|---|---|---|
| Asphalt Pit Lane | https://polyhaven.com/a/asphalt_pit_lane | Dimitrios Savva | CC0 | `textures/asphalt/normal.webp` |
| Concrete Floor 03 | https://polyhaven.com/a/concrete_floor_03 | Rob Tuytel, Matterfield | CC0 | `textures/concrete/albedo.webp`, `normal.webp`, `orm.webp` |
| Grass 001 | https://ambientcg.com/view?id=Grass001 | ambientCG (Lennart Demes) | CC0 | `textures/grass/albedo.webp`, `normal.webp`, `orm.webp` |
| Aerial Beach 01 | https://polyhaven.com/a/aerial_beach_01 | Rob Tuytel | CC0 | `textures/sand/albedo.webp`, `normal.webp`, `orm.webp` |
| Ground 054 | https://ambientcg.com/view?id=Ground054 | ambientCG (Lennart Demes) | CC0 | `textures/sand-trodden/albedo.webp`, `normal.webp`, `orm.webp` |
| Aerial Beach 02 | https://polyhaven.com/a/aerial_beach_02 | Rob Tuytel | CC0 | `textures/sand-wet/albedo.webp`, `normal.webp`, `orm.webp` |
| Painted Plaster Wall | https://polyhaven.com/a/painted_plaster_wall | Amal Kumar | CC0 | `textures/plaster/albedo.webp`, `normal.webp`, `orm.webp` |
| Concrete Wall 008 | https://polyhaven.com/a/concrete_wall_008 | Dario Barresi, Charlotte Baglioni | CC0 | `textures/concrete-wall/albedo.webp`, `normal.webp`, `orm.webp` |
| Gravel Concrete | https://polyhaven.com/a/gravel_concrete | Dario Barresi, Charlotte Baglioni | CC0 | `textures/roof-gravel/albedo.webp`, `normal.webp`, `orm.webp` |
| Ferrari F40 | https://sketchfab.com/3d-models/ferrari-f40-52a66c41cfcd4f999fb1b1c49bf24d70 | Black Snow | CC BY 4.0 | `cars/f40.glb` |
| Ferrari 288 GTO | https://sketchfab.com/3d-models/ferrari-288-gto-e83da098149746b5a3ba6f1661645b09 | Randomness | CC BY 4.0 | `cars/gto288.glb` |
| 2023 Ferrari SF90 XX Stradale | https://sketchfab.com/3d-models/2023-ferrari-sf90-xx-stradale-2c80c667232544649328cf3589921bcd | Ddiaz Design | CC BY 4.0 | `cars/sf90.glb` |
| 2020 Ferrari Roma | https://sketchfab.com/3d-models/2020-ferrari-roma-cbc0c13c0fb54fc8bbfa79a9ff99e3aa | Ddiaz Design | CC BY 4.0 | `cars/roma.glb` |
| Eric Rigged 001 | https://sketchfab.com/3d-models/a46bc9f67aaa415bb4f3241eef900e7f | Renderpeople | CC BY 4.0 | `player/eric.glb` (mesh and textures) |
| Mixamo animations and auto-rig | https://www.mixamo.com | Adobe | Mixamo terms (royalty-free in projects) | `player/eric.glb` (skeleton and clips) |
| Realistic Palm Tree 2 Free | https://sketchfab.com/3d-models/d05c8ffb6ec64a7184c4b673e21f7224 | Next Spring | CC BY 4.0 | `scenery/palms.glb` |
| Fire Hydrant (Low Poly) | https://sketchfab.com/3d-models/069176742f1c4b7f8f57aaa86c53f0d5 | Berk Gedik | CC BY 4.0 | `scenery/props.glb` (`hydrant_*`) |
| Classic Park Bench (Low Poly) | https://sketchfab.com/3d-models/01a5b64427984632bb44242da3813bb1 | Berk Gedik | CC BY 4.0 | `scenery/props.glb` (`bench_*`) |
| Green City Trash Can | https://sketchfab.com/3d-models/c5d23e21daef4fc2a62704149f5f9af6 | Raphael Escamilla | CC BY 4.0 | `scenery/props.glb` (`trashcan_*`) |
| Microsoft Rocketbox Avatar Library | https://github.com/microsoft/Microsoft-Rocketbox | Microsoft | MIT | `pedestrians/pedestrians.glb`, `pedestrians/pedestrian-clips.glb` (walk, run and idle clips) |
| Mixamo animations | https://www.mixamo.com | Adobe | Mixamo terms (royalty-free in projects) | `pedestrians/pedestrian-clips.glb` (`fallBack`, `getUp`) |

The car models are re-cut into named parts (`body`, `hood`, `trunk`, `door_L`, `door_R`, `bumper_F`, `bumper_R`,
`wheel_*`, `caliper_*`) with three levels of detail (`lod0`, `lod1`, `lod2`) and Draco-compressed. The scene's `car`
extra holds the model's measurements and lamp anchors.

The player is the Renderpeople scan, rigged by Mixamo's auto-rigger and carrying Mixamo clips, assembled by
`tools/player/build_player.py`; its clips are named after the files they came from (`idle`, `jog`, `swim`, ...).

The pedestrians are Rocketbox avatars chosen for a Miami street, each one mesh named after its Rocketbox folder with
its materials packed into a single texture atlas and its face bones folded into the head. `pedestrian-clips.glb` is a
bare Biped rig carrying every clip, named after its Rocketbox file (`f_walk_stroll_01`, `m_run_fast_01`, ...) or Mixamo
clip; its `clipSpeeds` extra holds each looping clip's own speed in metres per second. Both come from
`tools/pedestrians/build_pedestrians.py`.

The palm pack is cut into one model per palm (`palm<N>_trunk`, `palm<N>_leaf`, and a decimated `palm<N>_lod1_*`) and
the props into one mesh per material, all by `tools/scenery/prepare_scenery.py`.
