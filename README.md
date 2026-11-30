# Miami Drive

A browser driving game built with three.js (WebGPU) and Rapier physics.

`npm install`, then `npm run dev` to play and `npm run check` for typecheck, module boundaries and build.
The code is a modular monolith with vertical slices; [docs/architecture.md](docs/architecture.md) explains its shape.
[docs/guide/](docs/guide/README.md) is a study guide to every system and the technical decisions behind it.

The game drives through South Beach, Miami, built from an OpenStreetMap snapshot (© OpenStreetMap contributors).
`npm run city:build` turns the committed snapshot into `public/city/` (it runs before `dev` and `build`), and
`npm run city:fetch` refreshes the snapshot from Overpass. The build also writes `traffic.json`, a lane graph (one
right-hand lane per direction, curved junction connectors and signalled stop lines, pruned to its largest strongly
connected part) that the debug panel's `Traffic lanes` toggle draws. AI cars drive that graph around the player,
stopping at the signals, taking turns at unsignalled junctions and braking for the player; the quality preset sets
how many (`?bench` has none). Beside it, `walkways.json` is a pedestrian graph of sidewalk centrelines, corner
joins, crosswalks (tied to the crossed road's signal group where a signalled junction is near) and footpaths, pruned
to its largest connected part. Pedestrians walk it around the player, cross on red, run from danger, fall when a car
hits them, and a driver pulled from a traffic car runs off; the quality preset sets how many.
They wear Microsoft Rocketbox avatars, built by `tools/pedestrians/build_pedestrians.py`, which also folds Rocketbox's
walk, run and idle clips and the player's Mixamo fall and get-up onto one shared Biped skeleton. Each pedestrian draws
an avatar, a walk style that fits its pace, and a slight height difference when it spawns. They are drawn as one
instanced mesh per avatar: the CPU poses every pedestrian into a texture of world-space skinning matrices (with the
previous frame's beside it for TRAA) and the vertex shader skins each instance from its own row, so the crowd costs a
draw call per avatar on screen rather than one per person.
Road markings follow the same lane layout as the lane graph (`tools/city/streetLayout.ts`): OSM `lanes:forward` and
`lanes:backward` where tagged, else `lanes=` split evenly with an odd lane left as a two-way centre turn lane, else one
lane per direction. AI cars keep to the kerb lane of each direction, so they run between the lines: a double yellow
centre line on two-way roads (off-centre where the directions have different lane counts), solid-and-dashed yellow
pairs around a centre turn lane, dashed white lane dividers, white edge lines on major roads (yellow on the left of
one-way ones), and at signalled junctions a white stop bar just ahead of where the AI cars stop, with a ladder
crosswalk beyond it. Lines stop short of junctions, curve through sharp bends where the lane graph curves (breaking
where the width or lane layout changes), and wear through to the asphalt in the material. The road ribbons also carry
wheel-track data, so the asphalt darkens and smooths faintly along every painted lane.
Roads are smooth near-black asphalt, with only a scanned fine-aggregate normal map; the other ground surfaces use
scanned CC0 textures from `public/assets/`, projected in world space since the city geometry has no UVs;
`public/assets/ASSETS.md` records the source, author and licence of every file there. The beach blends dry,
foot-trodden and wet scanned sand along the shore field, with a seaweed wrack line drawn in the material. Under the sea
a sand seabed falls away from the shoreline along the same field, in the beach's wet-sand look with caustics by day; the
water above it takes its colour from the depth, reflects with fresnel and breaks into foam and swash near the shore,
while buoyancy and swimming keep the flat water level.
Palms and street props are Sketchfab models (credited in `public/assets/ASSETS.md`), re-cut by
`tools/scenery/prepare_scenery.py` in headless Blender into `public/assets/scenery/`: coconut palms of several heights,
each with a decimated copy, and a hydrant, a bench and a trash can, all standing on the origin in metres. Palms stand
where OSM maps trees and along Ocean Drive, each one picking a model, yaw, slight tilt and size from its position, and
sway in the wind; the ones near the viewer draw the full model and the rest the decimated one, re-sorted as the viewer
moves. The city build places fire hydrants along the sidewalks of drivable roads, clear of crossings, corners and
driveways, and benches along the beach walk facing the sea and beside park paths, with a trash can past the end of
about half of them. Hydrants block the car and the player like posts; benches and trash cans are only seen.
Building details are modelled in code: the build places awnings over deco shopfronts, eyebrows over deco windows and parapet fins on long deco walls, and balconies on residential
mid-rises, on walls that face a street and in step with the facade shader's window grid; on those walls the shader
stops painting its own eyebrows, balconies and fins. Textures load behind the loading overlay, and one frame rendered
there with culling off compiles every shader and uploads every texture before play starts.
The cars are Sketchfab models (CC BY, credited in `public/assets/ASSETS.md`), the player's and the traffic's alike;
traffic rotates through them and repaints each one. `tools/cars/prepare_car.py` re-cuts a downloaded model in headless
Blender (`blender -b --python tools/cars/prepare_car.py -- <source.glb> <out.glb> tools/cars/configs/<car>.json`):
it scales and orients it, finds the wheels, splits the body into named parts (`hood`, `trunk`, `door_L`/`door_R`,
`bumper_F`/`bumper_R`, wheels and calipers) with their hinge pivots for later damage, and adds two lighter levels of
detail with merged materials. Each config holds the region boxes that decide which piece goes to which part. In game
each model is scaled to the physics wheelbase and its wheels follow the suspension; the levels swap with distance.
The player is a Renderpeople scan rigged and animated with Mixamo (credited in the same file), assembled in headless
Blender by `tools/player/build_player.py` from the Mixamo downloads and the source model's textures. Its clips play
from the controller's state: idle, walk, jog and sprint follow the ground speed, jump and fall in the air with a
landing after a long drop, tread water and swim, a ledge climb out of the water, a fall onto the back when knocked
down with a get-up after it, and the same fall when dying, before the screen fades. Getting in or out by a side door
plays Mixamo's car clips (mirrored for the right side), anchored to the car: the player's body follows the clip's hips
while the door swings open and shut on its hinge, and the model sinks to a sports car's lower seat; the rear door is
still a plain walk-in.
Cars take damage from crashes, then smoke, catch fire and explode, throwing people and cars nearby.
You and the pedestrians have health: hard hits and blasts hurt, the player regenerates, and pedestrians do not and can die. Dying fades the player out and respawns them on foot on the nearest street, at full health.
Add `?pista` to the URL for the test track.

## Controls

The game starts on foot next to your car, parked at the kerb of Ocean Drive (`?bench` starts in the car). F gets into any car that
is stopped or nearly stopped, yours or a traffic car, from either door or the back; in the car, F gets out once the car is
nearly stopped, on the driver's side, the passenger's side or behind, whichever is free.
A traffic car you take loses its AI driver and, once you leave it, stays parked until you are far away. Your own car is never recycled, except that a wrecked one is replaced at the kerb once it is out of view.

Keyboard and mouse, on foot:

- WASD or arrows: jog, relative to the camera
- Shift: sprint
- Space: jump
- F: get in a car
- R: respawn (in the city, on the nearest street)

Keyboard and mouse, in the car:

- W or ↑: throttle
- S or ↓: brake; hold at a stop to reverse
- A/D or ←/→: steer
- Space: handbrake
- F: get out
- R: reset the car upright (in the city, onto the nearest road)

In both: mouse drag orbits the camera, and ` (backquote) opens the debug panel. A building or wall between you and the camera pulls
the camera in front of it, and it eases back out once the view is clear.

Gamepad, on foot:

- Left stick: jog
- LB: sprint
- A: jump
- X: get in a car
- Y: respawn

Gamepad, in the car:

- RT: throttle
- LT: brake
- Left stick: steer
- B: handbrake
- X: get out
- Y: reset

In both, the right stick orbits the camera.

## Performance

The Render folder's `Qualidade` select switches between three presets, Baixa, Média (the default) and
Alta; the presets live in `src/modules/rendering/quality.ts`. Each sets the pixel-ratio cap, the shadow map size,
texture anisotropy, bloom, the anti-aliasing, the screen-space effects, the water reflections with their resolution, how finely the
sea and seabed are meshed, and whether palms, building details and street props cast shadows.

- **Baixa** is for weaker GPUs: hardware MSAA, no bloom, no water reflections, no screen-space effects, a coarser
  sea mesh, and no shadows from palms, building details or street props.
- **Média** uses temporal anti-aliasing (TRAA), which smooths thin geometry such as lamp posts and palm trunks,
  plus ground-truth ambient occlusion (GTAO).
- **Alta** keeps TRAA, takes its occlusion from screen-space global illumination (SSGI), which also bounces
  light between surfaces, and adds screen-space reflections (SSR).

The occlusion and bounced light leave emissive surfaces alone, so neon, lit windows and lamp heads keep their
strength.
SSR reflects what is on screen on glossy surfaces, weighted by fresnel and steeply by roughness: car paint, car
glass and building glass get clear reflections, while the asphalt, only slightly glossier at night, shows faint
blurred streaks of street lights and headlights. Off screen the material's own environment lighting remains.
Car glass, and the few see-through parts some car models carry, is
drawn in the main scene pass under TRAA, dithered per pixel (alpha hashing) so the accumulation resolves it into
smooth transparency with anti-aliasing, occlusion and reflections; on Baixa, without TRAA, it blends as authored.
The sea keeps its planar reflection and is left out of SSR. Under TRAA, smoke, fire and the explosion flash are
drawn after the anti-aliasing so they never leave trails, and camera cuts (respawn, car reset) restart its
history. The preset applies at once and is remembered in `localStorage` across reloads. The individual toggles
(shadows, bloom, anti-aliasing, occlusion, global illumination, `Reflexos`, water reflections) and the effects'
tunables still work on top of the active preset.

The debug panel's Render folder shows `GPU time`: the GPU span of one frame, measured with WebGPU
timestamp queries from just before the frame's first GPU work (sky and environment bakes) to the end of
post-processing. It reads `-` when the browser or adapter lacks the `timestamp-query` feature. Input and
physics run before the span opens, but CPU time spent encoding the passes inside it still counts, so it is
an upper bound on GPU work rather than an exact figure.

Add `?bench` to the URL for the benchmark drive. It fixes the clock at night (`?bench=12` fixes it at that hour instead), waits for
shaders and environment bakes, then moves the car at a steady speed up Ocean Drive and on toward Collins Avenue,
without stepping physics and ignoring player input; `src/modules/debug/features/benchmarkDrive/benchmark.ts` holds the hour, speed and
duration. At the end an overlay and a
`console.table` give the average, 95th-percentile and worst frame time in ms for the CPU (the interval
between frames) and the GPU (one reading per resolved frame), plus the frame count and the quality settings
in use. Compare runs at the same window size and display refresh rate. A CPU average pinned at the refresh
interval means the frame is vsync-bound; a GPU span close to it means the frame budget is nearly spent, and
one well below it leaves room for heavier settings. The benchmark needs the city, so `?bench` with `?pista`
only shows a notice. It runs without traffic, pedestrians or car damage: those need physics steps and their random
spawns would make every run a different drive, so their cost is not in its numbers. Measure them by playing with the
debug panel's GPU time instead.
