# Miami Drive — v1 Design

## Intent

An original open-world driving game in the urban-crime-sandbox genre, built for the browser with
three.js. The owner is new to game development and wants a foundation that can grow into a full
game (on-foot play, traffic, missions, story) later. v1 is the first slice: **drive one car through
a real part of Miami at any hour of a full 24-hour day.** The two qualities that matter most are
**physics that feel right** and **visuals as realistic as a solo developer can get**. 30 FPS is an
acceptable floor.

Why this slice: driving is the core of the genre and the hardest system to make feel right. A real
city at night (and through the day) is the experience the owner pictures when imagining playing it.

## Goals

- A real, recognizable South Beach, Miami, built from OpenStreetMap: actual street grid, building
  footprints and heights, coastline, beach and ocean.
- A continuous 00:00–24:00 day cycle. One in-game day = 48 real minutes by default. Sun position,
  sky, haze, exposure, shadows, water and city lights all follow the clock.
- Night is a first-class look: streetlights, lit windows that switch on and off, neon on Ocean
  Drive, headlights, reflections on asphalt and water.
- A car with a realistic core and forgiving feel (owner's choice "B"): real mass, suspension, body
  roll, load-sensitive tire grip and weight transfer. Assists (traction control, stability control,
  ABS) are on by default and can be switched off individually, which brings the car close to
  simulation without a rebuild.
- Drivable with keyboard and gamepad. Third-person chase camera.
- Holds at least 30 FPS on the owner's machine (Apple M5 Pro, 16-core GPU, 3024×1964 Retina) in
  desktop Chrome, at the default quality preset, with render pixel ratio capped at 1.5. Higher
  presets may drop below 30.

## Non-goals (v1)

- Traffic, pedestrians, people on foot, entering or leaving the car, missions, story, police, HUD
  beyond a minimal speedometer and clock, audio beyond engine and tire sound (audio is a stretch
  goal), weather, saving, mobile support, multiplayer.
- Hand-made landmark buildings. Every building is procedural in v1. The tile build should accept an
  (empty for now) override list keyed by OSM id, so a building can later be swapped for a custom
  model without changing the pipeline's shape.
- Publishing or deploying. v1 runs locally only. Distribution (ODbL share-alike obligations for the
  generated tiles, hosting, download size) is a separate later step.
- Downtown, Brickell and the MacArthur Causeway. These are the planned second milestone; v1 design
  must not block adding them (tiled world, coordinate system centered on a fixed origin).

## Anti-goals

- **A car that feels floaty or arcade-like.** If it grips like glue or slides like ice, v1 failed
  even if everything else works.
- **A recreation of any existing game.** No names, characters, vehicles, logos, map art, music or
  UI copied or imitated from GTA or any other title. The car is an original model with no real brand.
- **A slideshow.** Dropping below 30 FPS in normal driving is a failure, not a polish item.
- **Feature creep.** Nothing from the non-goals list sneaks into v1.

## Constraints

- three.js `WebGPURenderer` with TSL for all custom materials and post-processing. WebGL fallback
  is not required for v1.
- Target browser: current desktop Chrome. Edge and Safari should work but are not gated.
- OpenStreetMap data is ODbL licensed: the game must show "© OpenStreetMap contributors" on screen.
- All 3D assets must be openly licensed (CC0 preferred) and their licenses recorded in the repo.
- The owner is learning: code should be plain, small modules with clear names, and no clever
  abstractions a beginner can't follow.

## Approaches considered

1. **Prepare the city ahead of time (chosen).** A Node script fetches OSM data for the area once,
   stores the raw snapshot in the repo, and a build step turns it into compact per-tile files the
   game loads. Fast loads, offline, deterministic, no runtime dependency on a public server. Costs
   one build step.
2. **Fetch OSM at runtime.** The browser queries the Overpass API on every start. Simpler at first,
   but slow, rate-limited and fragile.
3. **React Three Fiber on top of three.js.** Good for web apps; for a game with a fixed-step physics
   loop it adds a layer the owner would have to learn on top of three.js.

Chosen: approach 1, with plain three.js and TypeScript (no React). Approaches 1 and 3 are not
exclusive, but the owner delegated the call and plain three.js is clearer for learning.

Rejected for city visuals: Google Photorealistic 3D Tiles. Daylight is baked into the textures, so
night looks wrong; the single photogrammetry shell is poor for physics collision; it needs a paid,
rate-limited API key.

## Decisions

### Stack

- Vite + TypeScript (strict), npm.
- `three` (WebGPU build, TSL), `@dimforge/rapier3d-compat` for physics, `lil-gui` for the debug
  panel.
- No automated tests (owner decision): the quality gate is typecheck plus build.
- Physics runs at a fixed 60 Hz in an accumulator loop, decoupled from rendering; rendering
  interpolates between the last two physics states.

### World coordinates

- Local tangent plane in meters, centered on a fixed origin (roughly Ocean Drive at 10th Street).
  +X east, +Z south, +Y up (three.js convention). The same origin is used when later areas are
  added, so their tiles line up.
- Area for v1: South Beach, approximately latitude 25.766–25.792, longitude -80.144 to -80.126
  (South Pointe to around 20th Street, Biscayne Bay edge to the ocean). About 2.9 km × 1.8 km plus
  ocean margin.

### City data pipeline

- `tools/city/fetch` — queries Overpass once for the bounding box and saves the raw OSM JSON to the
  repo (`data/osm/south-beach.json`). Rerun only to refresh.
- `tools/city/build` — reads the snapshot and writes per-tile files to `public/city/` (generated,
  not committed; run automatically before `dev` and `build`). Each tile contains merged geometry
  for buildings, roads, sidewalks, beach and land, plus instance lists (streetlights, palm trees,
  neon signs) and simplified collision meshes.
- Buildings: extruded footprints. Height from `height`, else `building:levels` × 3.2 m, else a
  default by building type and area. Each building gets a deterministic seed (from its OSM id) and
  a style class: art deco low-rise near Ocean Drive and Collins Avenue, residential mid-rise, glass
  high-rise above a height threshold.
- Roads: ribbons from centerlines, width from `lanes` or highway class; lane markings and curbs.
  Sidewalks along roads. Ground is flat at a fixed elevation; real elevation data is not needed for
  South Beach (it is nearly flat).
- Coastline, beach (`natural=beach`) and water polygons become ground and water surfaces.
- Streetlights from OSM `highway=street_lamp` where tagged, otherwise placed procedurally along
  roads at a regular spacing. Palms from `natural=tree` where tagged, otherwise along Ocean Drive
  and the beach edge.

### Rendering and the day cycle

- A game clock drives everything. Sun direction comes from a real solar-position calculation for
  Miami's latitude and longitude on a configurable date (default: a date in spring). Moon is
  simpler (opposite-ish to the sun, fixed phase).
- Sky: three.js TSL sky (`SkyMesh`) driven by sun direction, plus height fog / haze whose color and
  density follow time of day. Environment lighting regenerated from the sky at intervals, not every
  frame.
- Sun: one directional light with cascaded shadow maps.
- Exposure and tone mapping (AgX or ACES) adapt to time of day so noon and midnight both read well.
  Bloom for lights at night.
- Facades: one TSL material for buildings, procedurally drawing floors, windows, frames and
  materials from world position and the building seed. Windows are reflective by day and emissive
  at night; each window turns on and off at a randomized time so the city looks lived-in.
- Night lighting: thousands of real lights are not affordable. Streetlamp heads are emissive
  instances; their light on the ground is faked with light pools in the ground and road shader.
  Only the car's headlights, tail lights, and a small pool of the nearest streetlights (about 8–16)
  are real lights.
- Wet look: the asphalt shader keeps reflections and specular strength high enough at night to give
  the classic "lights on asphalt" look without rain.
- Ocean: three.js TSL water surface (`WaterMesh` or equivalent) reflecting the sky and city, with
  sunrise and sunset glint. Visual only; driving into the water respawns the car on the nearest road.

### Art direction

Chosen by the owner from mockups: **"Real by day, cinematic at the edges."** A blend of a
photographic look and a warm cinematic grade, where the drama comes from the time of day.

- **Midday:** as close to a real photo as possible. Neutral white balance, natural saturation,
  bright hazy daylight, art-deco pastel buildings (blush, mint, sand, cream) against teal water.
- **Dawn and sunset:** warm and saturated. Orange, coral and violet skies, glowing haze, water
  catching the sun, stronger bloom.
- **Night:** deep blue-violet sky and ambient light, warm window and streetlamp light, neon accents.
- The color grade is blended by **sun elevation**, not by clock hour, so dawn and sunset move with
  the real solar calculation. Roughly: neutral grade above about 15° elevation, cinematic grade
  from about 15° down to just below the horizon, night grade below that.
- **HUD:** dark translucent glass panels with a thin sunset-gradient accent (orange → coral →
  violet). Art-deco display face (Poiret One) for the street name and speed, Inter for small text
  and the clock. Both fonts are open-licensed (OFL) and bundled locally.
- **Palette tokens:** cream `#f4ece2`, blush `#f2c1b5`, mint `#8fd1cf`, sunset orange `#ff9f45`,
  coral `#e2557a`, violet `#5b2d78`, glass `#141620`. Defined once in code and reused by HUD and
  debug overlay.
- HUD copy is in pt-BR (street and place names stay as they are in OSM).

### Vehicle

- Chassis: Rapier dynamic rigid body, about 1,400 kg, low center of mass, simplified collider.
- Four raycast wheels implemented in our own code (not Rapier's built-in vehicle controller): per-
  wheel spring and damper, anti-roll bars, wheel inertia and spin.
- Tires: simplified Pacejka "magic formula" for longitudinal and lateral force, combined through a
  friction ellipse, scaled by the load on that wheel. Weight transfer emerges from the suspension.
- Drivetrain: engine torque curve, automatic gearbox (manual shifting optional), rear-wheel drive
  with a limited-slip differential, brakes with front/rear bias.
- Assists: ABS, traction control, stability control; each on by default, each toggleable in the
  debug panel. Speed-sensitive steering and smoothed steering input for keyboards.
- All tuning values in one config file, editable live in the debug panel.
- Collisions with buildings, curbs and streetlights use the static tile colliders. Streetlights are
  rigid (no breakable props in v1).

### Camera and input

- Chase camera with spring smoothing, looking slightly ahead in turns. Mouse/right-stick orbit with
  auto-return.
- Keyboard (WASD / arrows, Space handbrake, R reset) and gamepad (triggers for throttle and brake).

### Debug panel

- Time-of-day slider and time speed, date, car tuning, assist toggles, shadow/bloom quality,
  FPS and frame-time readout, collider wireframes.

### Project layout (initial shape)

```
tools/city/        OSM fetch and tile build scripts (Node)
data/osm/          raw OSM snapshot (committed)
public/city/       generated tiles (not committed)
public/assets/     car, palm, lamp models + LICENSES.md
src/core/          game loop, clock, input
src/world/         tile loading, sky, sun, water, city lights
src/vehicle/       chassis, wheels, tires, drivetrain, assists
src/render/        renderer setup, materials (TSL), post-processing
src/camera/        chase camera
src/debug/         debug panel
```

### Verification

- No automated tests (owner decision). Behavior is checked with the in-browser telemetry in the debug
  panel and with throwaway headless simulations kept outside the repo.
- Visual checks by running the game at fixed times (06:30, 12:00, 19:00, 00:00) and while driving.
- Frame time measured in the debug panel during a scripted drive along Ocean Drive and Collins.

### Build order

1. Scaffold: Vite + TS, WebGPU renderer, fixed-step loop, flat ground, debug panel.
2. Car on a flat test track: suspension, tires, drivetrain, assists, chase camera. Tune until it
   feels right. This is the most important milestone. Sanity targets for a sporty road car:
   0–100 km/h in 5–6 s, about 0.9–1.0 g peak lateral grip, 100–0 km/h in about 35–38 m.
   **The plan pauses here for the owner to test-drive before city work starts.**
3. City pipeline: fetch, build tiles, load them, collide with them.
4. Day cycle: sky, sun, shadows, haze, exposure.
5. Night: facade windows, streetlights and light pools, headlights, neon, bloom.
6. Ocean and beach.
7. Facade detail and building styles.
8. Performance pass to hold 30 FPS.

## Left to the builder

- Tile size, file format for tiles, and how many tiles are loaded around the car.
- Exact shader techniques for facades, light pools and water, within the decisions above.
- The specific CC0 car, palm and lamp models. The car must be unbranded and should not obviously
  copy one specific real car. It needs separate wheel and light meshes for the vehicle code.
- Initial tuning numbers for the car (the owner will tune by feel).
- Shadow cascade counts, bloom settings, quality presets.
