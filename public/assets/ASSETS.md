# Assets

Every file under `public/assets/` is listed here with its source and licence. The game is private, so CC-BY models
from Sketchfab are allowed alongside CC0 textures; CC-BY requires the credit kept below. Textures are resized and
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

The car models are re-cut into named parts (`body`, `hood`, `trunk`, `door_L`, `door_R`, `bumper_F`, `bumper_R`,
`wheel_*`, `caliper_*`) with three levels of detail (`lod0`, `lod1`, `lod2`) and Draco-compressed. The scene's `car`
extra holds the model's measurements and lamp anchors.
