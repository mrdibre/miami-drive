# 02 — City data pipeline

South Beach in the game is not modelled by hand. It is computed from an OpenStreetMap (OSM) snapshot by a Node build
step, written to static files, and loaded by the browser at start-up. This chapter follows the data from the Overpass
API to the meshes, colliders and graphs that the rest of the game uses. It covers the decisions made along the way.

How materials shade these meshes is in [03 — Rendering](03-rendering.md). How the AI drives the lane graph is in
[07 — Traffic](07-traffic.md), and how people walk the walkway graph is in [08 — Pedestrians](08-pedestrians.md).
[04 — Performance](04-performance.md) covers the budget side of collider building and instancing.

## How this area works

```mermaid
flowchart LR
  OP[Overpass API] -->|npm run city:fetch| SNAP[data/osm/south-beach.json<br/>committed]
  OVR[data/city/overrides.json] --> BUILD
  SNAP -->|npm run city:build<br/>runs before dev and build| BUILD[tools/city/build.ts]
  BUILD --> TILES[public/city/tiles/*.json]
  BUILD --> MAN[public/city/manifest.json]
  BUILD --> SHORE[public/city/shore.bin]
  BUILD --> TJ[public/city/traffic.json]
  BUILD --> WJ[public/city/walkways.json]
  MAN & TILES & SHORE -->|loadCity| CITY[city module:<br/>scene, colliders, road index, lamp pool]
  TJ -->|loadTrafficGraphData| TRAFFIC[traffic module]
  WJ -->|loadWalkwayGraphData| PEDS[pedestrians module]
```

There are two programs, and they share no code:

- **The tools** (`tools/city/`) are plain TypeScript files that Node runs directly. `fetch.ts` downloads the raw OSM
  data once. `build.ts` turns it into game data. The build runs in this order:
  1. Parse OSM into typed features: buildings, roads, coastlines, areas, lamps, trees and signals.
  2. Build land polygons from the coastline and a land mask from them.
  3. Clip roads to the land.
  4. Extrude buildings and place facade details and neon.
  5. Lay road ribbons, sidewalks, ground areas and the coastal skirt into 250 m tiles.
  6. Place lamps, palms, hydrants and benches.
  7. Build the traffic lane graph, then the walkway graph, then the road markings. Markings depend on both graphs.
  8. Bake the shore distance field.
  9. Write everything and print a report.
- **The runtime** (`src/modules/city/`) fetches the manifest, all tiles and the shore field in parallel. It turns them
  into three.js meshes (one per layer per tile) and Rapier colliders, and it builds a road-point index for respawning
  and street names. The lane and walkway graphs are loaded by the modules that own them, `traffic` and `pedestrians`,
  in the same `Promise.all` in `src/app/game.ts`.

The entry point that ties the build together is `main()` in `tools/city/build.ts`. Read it top to bottom, beside this
chapter.

---

## Where the city comes from

### Prepare the city ahead of time, not at runtime

**Decision.** A Node script queries Overpass once and the raw response is committed as `data/osm/south-beach.json`. A
second script turns it into per-tile files under `public/city/`. The browser never talks to OSM.

**Why.** The v1 spec weighed this against querying Overpass on every start. Building ahead gives fast loads, works
offline, is deterministic (the same snapshot always gives the same city), and does not depend on a public server that
rate-limits. It costs one build step.

**Alternatives considered.**
- *Fetch OSM at runtime:* simpler at first, but slow, rate-limited and fragile.
- *Google Photorealistic 3D Tiles:* rejected in the spec for three reasons. Daylight is baked into the textures, so
  night looks wrong. A single photogrammetry shell is poor for physics collision. And it needs a paid, rate-limited
  API key.
- *Downloaded building models:* rejected in conversation with the owner, because they cannot match the real
  footprints. Buildings stay generated from OSM footprints even now that cars, people, palms and props are downloaded
  models.

**Trade-offs.** Refreshing the map is a deliberate act (`npm run city:fetch`). The snapshot is a few MB of JSON in the
repo. OSM data is ODbL, so the game must show `© OpenStreetMap contributors`. The build writes that string into the
manifest, and the runtime shows it (`createAttribution` in `game.ts`). Publishing would also bring ODbL share-alike
duties for the generated tiles. The spec deferred that.

**Where.** `tools/city/fetch.ts`, `tools/city/build.ts`, `package.json` (`city:fetch`, `city:build`, `predev`,
`prebuild`).

### Commit the snapshot, regenerate the output

**Decision.** The raw snapshot is committed. `public/city/` is git-ignored, and `npm run city:build` rebuilds it
before every `dev` and `build` through the `predev`/`prebuild` hooks. The build deletes the output folder first
(`rmSync`), so stale tiles never survive. The schema has no version field.

**Why.** The output is a pure function of the snapshot and the code, so committing it would only add churn and merge
conflicts. The stage 14 spec says the tile schema "can change freely: rebuild, with no version gate". An early fix
commit also removed an unread `version` field from the manifest. A tile change and the loader change that reads it
ship in the same commit, and the next `dev` rebuilds.

**Trade-offs.** Every `dev` start pays for the build (a few seconds; the build prints its own time). Contributors need
a Node with type stripping (`engines.node` in `package.json`).

**Where.** `.gitignore`, `package.json`, the `rmSync` near the end of `main()` in `tools/city/build.ts`.

### A fetcher that cannot leave a half-written snapshot

**Decision.** `fetch.ts` sends one Overpass QL query for the bounding box. The query asks for buildings, highways,
coastline, beach/sand/water, parks and grass, street lamps and trees, followed by `(._;>;); out body;` so every
referenced node comes along with its coordinates and tags. The fetcher tries three public endpoints in order:
- It retries each one with exponential backoff (`BACKOFF_MS`) on network errors, timeouts, HTTP 429, 5xx, a non-JSON
  body or an empty result.
- It fails fast on any other 4xx, because a malformed query will not get better by retrying.
- It writes to a `.tmp` file and renames it into place only after parsing succeeded.

**Why.** The stage 3 plan's first review item was "Overpass busy or down": public Overpass servers are often
overloaded. The rename makes the write atomic, so a failed fetch leaves the old snapshot intact. A later fix added
`REQUEST_TIMEOUT_MS` because a stalled request could otherwise hang forever.

**Trade-offs.** Traffic signals are not named in the query. They arrive only because they are nodes of `highway`
ways, which the recursion `(._;>;)` pulls in with their tags. A signal node that is not on a fetched way would be
missed. The User-Agent is a generic `miami-drive-city-fetch`.

**Where.** `tools/city/fetch.ts`.

### A fixed bounding box and origin

**Decision.** `tools/city/bbox.ts` holds two constants. `BBOX` is the snapshot's south/west/north/east. `ORIGIN` is
roughly Ocean Drive at 10th Street, the zero of the world coordinate system.

**Why.** The v1 spec scoped the first milestone to South Beach, from South Pointe to around 20th Street and from the
bay edge to the ocean. It required that later areas (Downtown, Brickell, the MacArthur Causeway) could be added
without moving anything already built. A fixed origin means new tiles line up with old ones. The owner later decided
to drop the causeway until a downtown milestone, and that decision shows up in the build: drivable roads over water
are cut away (see "Roads only over land" below).

**Trade-offs.** Changing `ORIGIN` would shift every coordinate in the game, including any hand-tuned position. The
bounds are the projected bbox corners, so the map edge is a straight line through the bay and the ocean.

**Where.** `tools/city/bbox.ts`, `extractFeatures` in `tools/city/osm.ts` (bounds).

### Tools are TypeScript run by Node; the runtime never imports them

**Decision.** Tool files are `.ts` that Node runs directly with type stripping. They import each other with explicit
`.ts` extensions and use only erasable syntax: no enums, no namespaces, no parameter properties. They may import
`three` (the build uses `ShapeUtils.triangulateShape`). The runtime re-declares the JSON shapes it reads instead of
importing them from `tools/`:
- `CityManifest` and `RawTile` in `src/modules/city/model/cityData.ts`;
- `TrafficGraphData` in `src/modules/traffic/model/trafficGraph.ts`;
- `WalkwayGraphData` in `src/modules/pedestrians/model/walkwayGraph.ts`.

**Why.** The stage 3 plan wanted no transpile step or extra dependency for the tools. Type stripping only handles
syntax that can be deleted, which explains the erasable-only rule. Keeping `src/` free of tool imports keeps the
browser bundle free of Node code, and it keeps the module boundary rules (see `docs/architecture.md`) about `src/`
alone.

**Trade-offs.** Each contract exists twice, once in `tools/city/types.ts` and once in `src/`. Nothing checks that they
agree. A field renamed on one side only shows up as `undefined` at runtime. The same goes for constants copied across
the boundary (see "Known gotchas").

**Where.** `tsconfig.json` (includes `tools`, `allowImportingTsExtensions`), `tools/city/types.ts`, the runtime files
named above.

---

## Coordinates and projection

### A local flat plane in metres around the origin

**Decision.** `project(lat, lon)` is an equirectangular projection around `ORIGIN`:
`x = R·Δlon·cos(lat0)·π/180`, `z = −R·Δlat·π/180`, with `R = 6378137` m. Axes are +X east, +Z south and +Y up, which
is three.js's convention with north toward −Z. Yaw 0 faces −Z. Several tools compute yaw as `atan2(-dx, -dz)`
(`yawOf` in `build.ts`), and the runtime graphs use the same formula.

**Why.** The area is about 2.4 km × 2.9 km, so a flat-earth approximation is off by far less than OSM's own accuracy.
Metres let physics, tiles and tuning values share one unit. The spec chose a local tangent plane so later areas reuse
the origin.

**Alternatives considered.** Web Mercator, or a proper UTM projection. Both are more accurate over large areas and
pointless here. Mercator would also scale metres with latitude.

**Trade-offs.** Not suitable if the map ever grows to tens of kilometres. Every developer has to remember that "north"
is −Z.

**Where.** `tools/city/projection.ts`.

### One winding convention for every ring

**Decision.** `signedArea` computes the shoelace formula on (x, −z), in other words as seen from above with north up.
Outer rings are normalized to positive area (counter-clockwise) and holes to negative, by `normalizeRing`.

**Why.** The flat triangulator, the extruder (whose walls must face outward) and the coastline tracer all depend on
orientation. Fixing it once at parse time means no later step has to guess. The coastline tracer uses the same
convention to detect a coastline that runs the wrong way (see below).

**Where.** `tools/city/projection.ts`, `toRing` in `tools/city/osm.ts`.

---

## Reading OSM

### Polygons from closed ways and multipolygon relations, deduplicated

**Decision.** `extractFeatures` builds polygons in two ways:
- **Closed ways.** A closed way tagged as a building or area kind becomes a polygon.
- **Multipolygon relations.** Member ways are stitched end to end by shared node ids (`stitchRings`) into outer and
  inner rings. A ring that cannot be closed is skipped and counted in a warning.

Three filters clean the result:
- A way that is also the outer member of a same-feature multipolygon is skipped, so the relation does not draw it a
  second time.
- Identical rings of the same feature are dropped, using `ringKey`, a rotation-invariant key of rounded points.
- Rings smaller than `MIN_RING_AREA` are dropped.

**Why.** OSM often maps the same thing twice: a building way plus a relation that uses it, or duplicate water areas.
Duplicates gave z-fighting and doubled colliders. The fix commit "keep roads on land, re-space ground layers, dedupe
OSM polygons" added both filters. Tiny rings are mapping noise.

**Trade-offs.** The dedupe compares exact rounded rings. Two slightly different drawings of one building both survive.

**Where.** `tools/city/osm.ts`.

### An override list keyed by OSM id

**Decision.** `data/city/overrides.json` is a list of `{ osmId, skip: true }`. The build drops the listed buildings.
It is currently empty.

**Why.** The v1 spec asked for this hook so that a building could later be swapped for a custom model "without
changing the pipeline's shape". It also gives a cheap fix for a broken OSM footprint without editing the snapshot.

**Trade-offs.** Only `skip` exists. A replacement model would still need runtime support.

**Where.** `data/city/overrides.json`, the start of `main()` in `tools/city/build.ts`.

---

## Buildings

### Height: tags first, then guesses

**Decision.** `buildingHeight` tries these sources in order:
1. The `height` tag, accepting `12`, `12 m` and `12.5m`.
2. `building:levels × LEVEL_HEIGHT`, where `LEVEL_HEIGHT` is 3.2 m.
3. A default per `building=` value, from `HEIGHT_BY_BUILDING`.
4. A guess from the footprint area.

The result is clamped between `MIN_HEIGHT` and `MAX_HEIGHT`.

**Why.** This is the cascade from the v1 spec. Many South Beach buildings have no height tag, and a plausible guess is
better than a flat city. The 3.2 m storey is a common average floor-to-floor height.

**Trade-offs.** Untagged buildings get round, repeated heights. A wrongly tagged one (a stray `height=300`) is only
caught by the clamp.

**Where.** `buildingHeight` in `tools/city/osm.ts`.

### Three styles from height and location

**Decision.** Each building gets one of three styles:
- **`tower`** if its height is at least `TOWER_HEIGHT`.
- **`deco`** if it is below `DECO_MAX_HEIGHT` and its centroid is within `DECO_RADIUS` of `Ocean Drive` or `Collins
  Avenue` (`DECO_STREETS`).
- **`residential`** otherwise.

Wall colour follows style. Deco picks blush, mint or cream by `id % 3`, residential and tower each have one colour,
and roofs are light, or dark for towers.

**Why.** The spec's art direction is pastel art deco along the famous streets, mid-rise residential behind them and
glass towers above a height threshold. The style is the main switch for the facade shader (see [03](03-rendering.md))
and for which details the build places. The OSM id gives a deterministic choice, so the city looks the same on every
build.

**Alternatives considered.** Reading `building:architecture` or historic-district data. Reason not recorded. Likely
because those tags are sparse in the snapshot, while street proximity is always available.

**Where.** `extractFeatures` in `tools/city/osm.ts`; `buildingColor` and `roofColor` in `tools/city/build.ts`.

### Extrusion with parapets, and facade data on every vertex

**Decision.** `extrudeBuilding` raises a vertical wall for every edge of the outer ring and of each hole, up to the
height plus a per-style parapet (`PARAPET_HEIGHT`). An inward wall and a flat cap give the parapet a real thickness
(`PARAPET_THICKNESS`). It then triangulates a flat roof at the building height. There is no floor. Alongside the
mesh it emits per-vertex data:
- **`facade` (vec4):** `[seed, style, wallU, wallLength]`.
  - `seed` comes from the OSM id (`facadeSeed`, a Knuth multiplicative hash).
  - `style` is the style code, plus `MESH_DETAILS_FLAG` when the build placed mesh details on that wall.
  - `wallU` is the distance along the wall from its start corner.
  - `wallLength` is the wall's length.
  - Parapet insides, caps and roofs get zeros.
- **`facadeTop` (float):** the roof height.

**Why.** The stage 7 facades plan moved the window grid from world space to the wall: knowing `wallU` and
`wallLength`, the shader can centre whole windows on each wall and keep corners clean. Parapets break up the box
silhouette. The first version was zero-thickness. A follow-up fix ("thick parapets with caps, shadow bias…") gave
them thickness, likely because a single face looked paper-thin and leaked shadow. The flag tells the shader to stop
painting the eyebrows, balconies and fins that the mesh now provides (see details below).

**Alternatives considered.** UV-mapped textures on buildings. Rejected: the geometry has no UVs, and the spec wanted
one procedural material driven by building data. Textures are projected in world space instead ([03](03-rendering.md)).

**Trade-offs.** The vertex data grows by five floats per vertex. Parapet walls are part of the building mesh, so they
are also in the collider.

**Where.** `extrudeBuilding` in `tools/city/geometry.ts`, the building loop in `tools/city/build.ts`, `facadeSeed` in
`tools/city/details.ts`.

### A whole building goes to the tile of its centroid

**Decision.** Buildings are not clipped at tile boundaries. Each building is appended to the tile that contains its
footprint centroid.

**Why.** Cutting walls at tile edges would split the per-wall facade data and add seams. Since every tile loads at
start-up (see "Tiles"), a building that pokes into a neighbour's tile is harmless.

**Trade-offs.** Tile bounding spheres overlap. That would matter for streaming or per-tile culling, which the game
does not do.

**Where.** The building loop in `tools/city/build.ts`.

### Mesh details placed by the build, in step with the shader's window grid

**Decision.** `placeDetails` walks each non-tower building's outer walls. For each wall it first checks that the wall
faces a street: `facesStreet` marches outward up to `FRONTAGE_REACH`, and the wall counts if it hits a drivable
non-service road before it hits another building. On walls that pass:
- **Deco:** awnings over shopfronts, eyebrows over upper windows and, on long walls, a parapet fin.
- **Residential**, at least `BALCONY_MIN_FLOORS` storeys: balconies.

Positions come from `FACADE_GRID` in `src/modules/city/features/surfaces/facadeGrid.ts`, the same column width, floor
height and margins the facade shader paints windows on, so meshes sit on the painted windows. Whether a building gets awnings, fins or balconies is a deterministic share of its seed,
computed with `Math.fround`.

**Why.** The owner approved code-modelled facade details in stage 14 to add depth the shader alone cannot. Placing
them at build time keeps the runtime a plain instancer ([03](03-rendering.md)). Street-facing walls only, because
details on back walls cost triangles nobody sees. `Math.fround` is likely there so the share matches the float32
arithmetic the shader uses on the same seed (inference). Otherwise the build and the shader could disagree on a
building near a threshold.

**Trade-offs.** The build imports the grid from the runtime's source tree (`facadeGrid.ts` is plain data with no
imports, so Node can load it). An earlier version kept a hand copy in the tool, and changing one copy without the
other would have left balconies floating between windows.

**Where.** `tools/city/details.ts`.

### Neon as tiny geometry strips on Ocean Drive

**Decision.** `neonStrips` adds a thin emissive band (`STRIP_BOTTOM` to `STRIP_TOP`, offset `WALL_OFFSET` from the
wall) on each deco wall that:
- is at least `MIN_EDGE_LENGTH` long;
- lies within `MAX_STREET_DISTANCE` of Ocean Drive;
- faces it (`FACING_THRESHOLD`).

The colour comes from the building id, out of four palette tokens. At runtime these strips use an unlit material whose
glow rises at night.

**Why.** The spec made neon on Ocean Drive part of the night look. Strips are cheap geometry, emissive without any
real light, and bloom does the rest ([03](03-rendering.md)).

**Where.** `tools/city/neon.ts`, `createNeonMaterial` in `src/modules/city/city.ts`.

---

## Roads and sidewalks

### Road classes, widths and lane counts from tags

**Decision.** `ROAD_BY_HIGHWAY` maps each `highway=` value to a kind (`major`, `secondary`, `local`, `service`,
`path`) and a default width. Paths are not drivable. A road is one-way when `oneway=yes` or `junction=roundabout`.
Lane counts come from `taggedLanes`:
1. `lanes:forward` and `lanes:backward` when both are tagged, plus one centre turn lane when `lanes` is larger than
   their sum.
2. Otherwise `lanes` split with one known direction.
3. Otherwise `lanes` split evenly, with an odd lane left as a two-way centre turn lane.
4. Otherwise one lane per direction.

When lanes are tagged, the width is `total × LANE_WIDTH` (3.3 m) instead of the class default. Sidewalks go on drivable
non-service roads unless `sidewalk=no|none`.

**Why.** The width rule comes from the spec ("width from `lanes` or highway class"). The asymmetric layouts and turn
lanes came later ("asymmetric lane layouts and centre turn lanes from OSM lane tags"), once markings made a wrong lane
count visible. Collins Avenue and Alton Road have unequal directions.

**Trade-offs.** Untagged roads all get the class width, so a wide residential street can look narrow. `turn:lanes`
and lane-change tags are ignored.

**Where.** `tools/city/osm.ts`.

### One street layout for lanes, AI cars and paint

**Decision.** `tools/city/streetLayout.ts` is the single source for lane geometry:
- `laneLayout` gives the forward, backward and turn counts and the lane width.
- `laneOffsetOf` gives the kerb lane's centre offset.
- `stopLineSetback` gives the distance from a junction to the stop line.
- It also holds the shared thresholds for when a joint counts as a bend.

`traffic.ts` uses it to place lanes and stop lines, and `markings.ts` uses it to paint them.

**Why.** The stage 14 builder decided that "AI cars drive between the painted lines". The only robust way to
guarantee that is to compute both from the same numbers. The commit that introduced markings moved the AI from the
stage 10 rule (one lane at `width/4`) to the kerb lane of the shared layout ("AI drives the kerb lane").

**Trade-offs.** AI cars only use the kerb lane of each direction. Inner lanes are painted but empty (see
[07](07-traffic.md)).

**Where.** `tools/city/streetLayout.ts`.

### Roads only over land

**Decision.** Every road is clipped to the snapshot bounds (`clipPolylineToRect`, Liang–Barsky per segment). The
drivable ones are then cut where they leave land (`mask.splitOverLand`). Pieces shorter than `MIN_ROAD_LENGTH` are
dropped. The build reports how many km of drivable road this removed.

**Why.** There is no bridge geometry. A ribbon over water would be a road you can see but fall through, since the
ground under it is water. Dropping the causeway was the owner's call. Footpaths are not split, since they are not
driven and their ribbons only paint the surface.

**Trade-offs.** Bridges and causeways simply end at the shore.

**Where.** `tools/city/clip.ts`, `tools/city/landMask.ts`, the road filter in `main()`.

### Ribbons with miter joins, layered by road class

**Decision.** `ribbon` turns a centreline into a flat strip:
- It uses miter joins up to `MITER_LIMIT`, and bevels with a filler triangle beyond that.
- Each road kind sits at its own height in `ROAD_Y`, a few millimetres apart, all above the ground layers.
- Heights are rounded to 1 mm in the output; horizontal coordinates to 1 cm.

**Why.** Where two ribbons overlap at a junction, the same height would z-fight (flicker as the depth test picks one
or the other). Same-kind overlaps are invisible because they share a colour. Different kinds are separated by height.
The 1 mm rounding exists because the original 1 cm rounding erased the 5 mm offsets ("heights are rounded to 1 mm so
the 5 mm road offsets survive the output rounding").

**Alternatives considered.** Building real junction polygons (union of ribbons). More correct, much more geometry
code. Reason for not doing it not recorded. Likely that the layering was enough at chase-camera distances.

**Trade-offs.** Overlapping triangles still cost overdraw. The surfaces float a few cm above the ground. That is
invisible, and the car does not drive on them anyway (next decision).

**Where.** `ribbon` in `tools/city/geometry.ts`, `ROAD_Y` in `tools/city/build.ts`.

### Roads are visual; the car drives on the land

**Decision.** The tile collider is made of buildings, sidewalks and ground only. Road ribbons and markings are not
collided. The car's wheels touch the land polygon at y = 0, and the ribbon floats a few centimetres above it.

**Why.** Inferred from the code: the ground layer already covers every road, so a road collider would duplicate
triangles and put tiny steps at every junction where ribbons of different heights overlap. Leaving them out gives one
continuous flat surface.

**Trade-offs.** The visual surface and the physical one differ by a few centimetres. Wheels visibly sink by that much.
The margin is small enough not to read.

**Where.** `mergeCollidable` in `src/modules/city/features/colliders/cityColliders.ts`.

### Raised sidewalks with a curb, cut back at junctions

**Decision.** `curbedStrip` builds a `SIDEWALK_WIDTH` strip on each side of a road with sidewalks. Its top is at
`CURB_HEIGHT` (0.12 m), with a vertical curb face toward the road. `junctionCuts` finds every point shared by three or
more drivable arms. It cuts the sidewalk back there by the widest road's half-width plus `JUNCTION_CLEARANCE`, so
corners are open for crossing and turning.

**Why.** The curb is a physical feature: the stage 3 plan wanted the car to bump over it at an angle without launching
or stopping dead. The same cuts later defined where crosswalks go (walkway graph) and where hydrants may not stand.

**Trade-offs.** Sidewalk strips of crossing roads overlap at corners, and adjacent sidewalks do not merge into corner
plazas. `CURB_HEIGHT` is not its own number: it is `SIDEWALK_TOP` from `src/modules/city/config.ts`, the height the runtime
stands hydrants and their colliders on, so built kerbs and runtime props cannot disagree.

**Where.** `tools/city/sidewalks.ts`, `curbedStrip` in `tools/city/geometry.ts`.

### Wheel-track data on the road mesh

**Decision.** For traffic roads, the build adds a third per-vertex attribute, `wheelTracks`, to the road mesh:
- the lateral position from the left edge;
- the lane width;
- a presence factor that ramps from 0 to 1 over `WHEEL_TRACK_RAMP` past each junction's reach.

`wheelTracks` in `markings.ts` computes it. The road polyline gets extra vertices (`withStations`) where the ramp
starts and ends.

**Why.** The asphalt material darkens and smooths faintly along each painted lane, where tyres would polish it, and
fades that out inside junctions ([03](03-rendering.md)). Doing it per vertex from the layout keeps the wear aligned
with the lane lines.

**Where.** `wheelTracks` in `tools/city/markings.ts`, the road loop in `main()`.

---

## Coast, land and water

### Land polygons traced from coastline ways, and strict about bad data

**Decision.** `buildLandPolygons` follows the OSM coastline rule: walking along a coastline way, land is on the left.
It works like this:
1. Stitch coastline ways end to start (within `ENDPOINT_TOLERANCE`).
2. Keep closed chains fully inside the bounds as islands, when they wind counter-clockwise.
3. Clip open chains to the bounds rectangle into pieces that enter and leave through the boundary. Each entry and exit
   point gets a position along the rectangle's perimeter.
4. Trace land rings: follow a piece, then walk the perimeter counter-clockwise to the next entry point, picking up the
   corners on the way, and repeat until the ring closes.

The tracer throws in three cases:
- a coastline piece starts or ends strictly inside the bounds: `Coastline gap near (x, z)`;
- pieces do not close into land rings;
- a traced ring has negative area: `Coastline direction inconsistent`.

The build also throws if the origin is not on land.

**Why.** The OSM coastline is lines, not polygons, so land has to be reconstructed. This perimeter walk is the
standard way to do it. Bad coastline data produces a flooded or missing city, so the stage 3 plan made "broken
coastline stitching" a review item. The build must stop with a message naming the problem rather than ship a wrong
map. The origin check catches a reversed coastline, which turns the sea into land.

**Alternatives considered.** Using OSM's preprocessed land polygons (osmdata.openstreetmap.de). Reason not recorded.
Likely because it is a separate download, while the coastline ways come in the same query.

**Trade-offs.** A future snapshot with a coastline gap fails the build until someone fixes it. That is the intended
behaviour, but it blocks `npm run dev`.

**Where.** `tools/city/coastline.ts`.

### Water areas inside land become holes, if they stay within one tile

**Decision.** `natural=water` areas fully inside a land ring become holes in that ring's ground (`ringInsideRing`).
Only holes that lie within a single tile are used. Holes that cross a tile boundary are ignored and counted in a
warning. The land mask uses the same filtered list of holes.

**Why.** Ground is clipped per tile with Sutherland–Hodgman, which clips one ring and cannot carry a hole across the
cut. Using the same list for the mask keeps rendering and the land/water test in agreement. Otherwise a pond could be
drawn as land and treated as water, or the other way round.

**Trade-offs.** A large lake crossing tile lines would be drawn as land. The build prints how many holes this ignored.

**Where.** `addGround` and the `landHoles`/`maskHoles` lines in `tools/city/build.ts`.

### A land mask with a spatial grid

**Decision.** `createLandMask` answers two questions:
- `contains(p)`: is the point in a land ring and not in a hole?
- `splitOverLand(polyline)`: which pieces of a polyline lie over land?

`splitOverLand` finds every crossing of a segment with a coast edge, using a `CELL` grid of edges, and keeps the
sub-segments whose midpoints are on land.

**Why.** Many steps need this test: road clipping, road points, the spawn, hydrants, benches, U-turn connectors, the
shore field and skirt orientation. The grid keeps crossing tests local.

**Where.** `tools/city/landMask.ts`.

### Ground layers at separate heights

**Decision.** Land is drawn at `LAND_Y` (0), beach at 0.01 and park at 0.02 (`AREA_Y`). Each area polygon is clipped
to every tile it touches.

**Why.** Beach and park areas overlap land and sometimes each other. Separate heights avoid z-fighting. Roads sit
above all three.

**Where.** `addGround` in `tools/city/build.ts`.

### A coastal skirt so land does not float

**Decision.** `addSkirts` drops a vertical sand-coloured wall from y = 0 to `-SKIRT_DEPTH` along every land-ring and
water-hole edge that has water on exactly one side. It probes the mask `SKIRT_PROBE` metres to each side, so the wall
faces the water. Edges lying on the bounds rectangle are skipped. Skirts are their own tile layer, rendered with the
sand material and left out of the collider.

**Why.** The water plane sits at `WATER_LEVEL` (−0.3 m). Without a wall, the land edge reads as a floating slab from a
low camera (stage 6 review focus). Keeping skirts a separate layer, instead of merging them into `ground`, let the
client build the collider from `ground` without picking those triangles back out. The stage 8 plan offered that
choice when colliders moved to the client.

**Where.** `addSkirts` in `tools/city/build.ts`.

### A signed shore-distance field baked into a byte texture

**Decision.** `bakeShoreField` samples the land mask at every texel centre of a grid `SHORE_TEXEL` (4 m) wide. The grid
covers the bounds plus `SHORE_MARGIN` (600 m) on every side. It runs a two-pass 8-neighbour chamfer distance transform
(weights 1 and √2) twice, once from land and once from water. The signed distance `d` (positive over water, negative
over land) is stored as `clamp(round(128 + d/2))` in one byte per texel. That covers ±256 m at 2 m steps. It is
written raw to `shore.bin`, and the manifest's `shore` records its origin, size and texel size.

**Why.** The water and the beach both need to know how far a point is from the shoreline:
- water uses it for depth colour, foam and swash;
- the seabed uses it for its slope;
- the sand uses it for the wet band and the wrack line.

A texture lookup in the shader is much cheaper than geometric queries. The chamfer transform is a classic O(n)
approximation of Euclidean distance, accurate to a few percent, which is plenty here. One byte per texel keeps the file
small. The margin ensures that, past the bounds, the clamp-to-edge sampler reads open water instead of smearing
coastline into the sea (stage 6 review focus 1).

**Alternatives considered.** Computing distance per vertex on the water mesh. That would not reach the sand shader and
would tie it to mesh density. A float texture would be more precise and four times larger.

**Trade-offs.** 4 m texels blur the shoreline. The materials smooth it with noise. Distances beyond ±256 m saturate,
which the materials treat as "deep" or "inland".

**Where.** `tools/city/shoreField.ts`; `shoreDistanceAt` in `src/modules/city/features/surfaces/shoreField.ts` decodes
it in TSL.

---

## Tiles and the output format

### 250 m tiles, all loaded at start-up

**Decision.** `TILE_SIZE` is 250 m. A tile key is `${floor(x/250)}_${floor(z/250)}`. The manifest lists every key,
and the client fetches all of them in parallel. There is no streaming.

**Why.** The stage 3 plan chose it: the whole area fits in memory, and one load is simpler than a streaming system.
Tiles still bound mesh sizes, so each layer is one draw call per tile instead of one giant buffer. They also keep the
door open for streaming when Downtown is added.

**Trade-offs.** Start-up downloads the whole city (the build prints the output size; it is tens of MB of JSON).
Everything is in the scene graph and relies on frustum culling per mesh. See [04](04-performance.md) for the budget
side.

**Where.** `TILE_SIZE`, `tileKey` and `tileAt` in `tools/city/build.ts`; `loadCity` in
`src/modules/city/model/cityData.ts`.

### How geometry is split into tiles

**Decision.** Each kind of geometry is assigned to tiles its own way:
- **Area polygons** are clipped to each tile rectangle (`clipPolygonToRect`, Sutherland–Hodgman).
- **Polylines** (road ribbons, sidewalks, markings) are cut into runs by `tileRuns`. Consecutive segments go to the
  tile of their midpoint, and each run overlaps the next by one point, so the ribbons join without a gap.
- **Buildings, neon and details** go to their centroid's tile. Point placements go to their own tile.

**Why.** Polygons need exact clipping so ground does not overlap. Ribbons only need continuity, and clipping them
exactly would break their miter joins.

**Where.** `tileRuns`, `addGround` and `withinOneTile` in `tools/city/build.ts`; `tools/city/clip.ts`.

### Plain JSON with rounded numbers and baked vertex colours

**Decision.** Each tile is a JSON object with one indexed mesh per layer:
- `buildings`, with `facade` and `facadeTop`;
- `roads`, with `wheelTracks`;
- `markings`, `sidewalks`, `ground`, `skirt` and `neon`.

It also carries placement lists:
- `lamps` and `palms` as `[x, z]`;
- `hydrants` and `benches` as `[x, z, yaw]`;
- `details` grouped by kind as `[x, y, z, yaw, width]`.

Each mesh carries positions, normals, colours (sRGB 0–1, three decimals) and indices. Positions are rounded to 1 cm
horizontally and 1 mm vertically, and normals to three decimals. The loader converts colours to linear (`srgbToLinear`)
and every array to a typed array.

**Why.** JSON needs no tooling and is easy to inspect in a debugger. Rounding cuts the file size a lot. The colours are
authored as sRGB palette values, but three.js shades in linear space. An early fix ("linear vertex colors") added the
conversion after the city came out washed out.

**Alternatives considered.** A binary format or glTF per tile. Smaller and faster to parse, but needs an encoder and
decoder. The spec left the tile format to the builder. Only the shore field, which is a raw image, went binary.

**Trade-offs.** JSON parsing of the whole city is a visible part of start-up, and the files are larger than binary.

**Where.** The write loop at the end of `main()` in `tools/city/build.ts`; `toTile` and `toMeshArrays` in
`src/modules/city/model/cityData.ts`.

### Vertex colour doubles as the surface id

**Decision.** At runtime, `groundSurfaceOf` classifies each ground, road and sidewalk triangle by its vertex colour.
It finds the nearest of the asphalt, sidewalk, land, grass and sand palette colours. `toGroundGeometry` then regroups
the index buffer so each surface gets its own material group (scanned asphalt, concrete, grass or sand textures; see
[03](03-rendering.md)).

**Why.** Inferred: the tiles already carried palette colours from stage 3, so reusing them as surface ids added no
field to the format when textures arrived in stage 14. Footpaths use the sidewalk colour, so they get concrete.

**Trade-offs.** The baked colour is part of the data contract. `tools/city/palette.ts` therefore builds its colours
from `src/shared/theme/palette.ts`, the palette the classifier reads, rather than keeping its own hex values; only the
two road-paint colours, which no runtime code compares against, live in the tool alone.

**Where.** `tools/city/palette.ts`, `groundSurfaceOf` in `src/modules/city/features/surfaces/groundMaterial.ts`,
`toGroundGeometry` in `src/modules/city/city.ts`.

### The manifest: bounds, spawn, road points, shore, attribution

**Decision.** `manifest.json` holds everything that is not per tile:
- `bounds`;
- the sorted `tiles` list;
- the `spawn` pose;
- `roadNames` and `roadPoints`: `[x, z, yaw, nameIndex]` every `ROAD_POINT_SPACING` (10 m) along drivable roads, only on
  land and at least `ROAD_POINT_FOOTPRINT_CLEARANCE` from any building;
- the `shore` field's placement;
- the `attribution` string.

**Why.** Road points are a cheap answer to "where is the nearest road, which way does it run, and what is it called".
The car reset, respawn, exiting a car that is adrift, the HUD's street name and the benchmark route all ask that
question. Names are interned in `roadNames` to keep the points small.

**Where.** The `roadPoints` loop and the manifest `write` in `tools/city/build.ts`; `CityManifest` in
`src/modules/city/model/cityData.ts`.

### Build-time reporting and hard failures

**Decision.** The build prints a summary:
- tiles, and buildings per style;
- neon strips and road segments, with how much drivable road was dropped off land;
- road points, lamps (OSM plus procedural), palms, hydrants, benches and details per kind;
- the shore field size and skirt walls, and the land fraction;
- the traffic graph: lanes, connectors, junctions, merged junction nodes, signalled junctions, connectors dropped as too
  tight, and the share of lane length kept after pruning;
- the walkway graph: edges, crossings and kept share;
- markings, the spawn, output MB and build seconds.

Warnings cover unclosed multipolygon rings, coastline slivers and ignored holes. Any thrown error prints its message
and exits 1, which fails `npm run dev` and `npm run check`.

**Why.** There are no automated tests (owner's choice). The printed stats are how each stage verified the pipeline. A
sudden drop in "kept after pruning" or a jump in "too tight" is the regression signal. Failing hard keeps a broken city
from reaching the browser.

**Trade-offs.** Someone has to read the numbers. Nothing compares them to a baseline automatically.

**Where.** The end of `main()` in `tools/city/build.ts`.

---

## Placements

### Lamps: OSM where mapped, procedural elsewhere

**Decision.** `placeLamps` keeps every OSM `highway=street_lamp` node that is clear of the roadway. It adds a lamp
every `LAMP_SPACING` along drivable non-service roads, alternating sides, at the edge plus `LAMP_EDGE_OFFSET`. A
procedural lamp is dropped if it is within `LAMP_OSM_CLEARANCE` of an OSM lamp, inside a building, or on another
road's carriageway (`createRoadClearance`).

**Why.** This is the spec's rule: real positions where OSM has them, a regular row where it does not. The road
clearance check came from a fix ("keep lamps and palms off drivable roads"), because offsets at junctions put posts in
the crossing road.

**Where.** `tools/city/placements.ts`. At runtime the same list feeds the breakable lamp posts, the light-pool texture
and the real lights ([03](03-rendering.md)).

### Palms: OSM trees plus the Ocean Drive row

**Decision.** `placePalms` uses every OSM `natural=tree` as a palm. It adds a row every `PALM_SPACING` on the east
(beach) side of Ocean Drive, then drops any palm inside a building or on a road.

**Why.** From the spec. The stage 14 spec decided that every OSM tree becomes a palm for now: palms read as Miami
Beach, and a broadleaf type is deferred. Which model, yaw, tilt and size each palm gets is decided at runtime from its
position ([03](03-rendering.md)).

**Where.** `tools/city/placements.ts`.

### Hydrants and benches, clear of everything that matters

**Decision.** `placeHydrants` puts one every `HYDRANT_SPACING` along each sidewalk span, alternating sides, near the
kerb. It skips the first and last `HYDRANT_CORNER_CLEARANCE` of each span, and rejects a spot that:
- is off land or near a building;
- is on a carriageway or a driveway (`service` roads);
- is close to a lamp or palm;
- is near a crosswalk edge of the walkway graph;
- is near the spawn car or the player's spawn point.

`placeBenches` samples footpaths:
- Where the sea is closer on one side (`seaSide` probes the land mask) and that side is beach or park, the bench faces
  the sea.
- Otherwise it stands in a park facing the path.

Benches must keep their full length on land, clear of roads, other paths, posts and each other.

**Why.** The stage 14 spec asked for hydrants "clear of driveways and crossings" and benches "along the beach walk
and in parks". Hydrants are solid posts at runtime, so one at a crossing or at the spawn would trap a pedestrian or the
player. That explains the long list of exclusions. Hydrants come after the walkway graph in the build order because
they need its crossings.

**Where.** `tools/city/placements.ts`, the `placeHydrants`/`placeBenches` calls in `main()`.

### The spawn: a kerb on Ocean Drive, chosen by the build

**Decision.** `kerbSpawn` scans Ocean Drive (`SPAWN_STREET`) for a kerb-side parking spot `KERB_CAR_OFFSET` from the
edge. It keeps the one nearest the origin that:
- leaves the traffic lane clear (`PARKED_CAR_LANE_CLEARANCE`);
- is on land and clear of buildings;
- is at least `SPAWN_JUNCTION_CLEARANCE` from a junction;
- has a free spot for the player beside it.

The car faces along a one-way road, or north on a two-way road. It throws if no spot qualifies.

**Why.** The game starts on foot next to a parked car. The car must not block the AI lane, and the player must not
appear inside a wall. Doing it at build time means the check runs once, against exact geometry, and a bad snapshot
fails loudly.

**Trade-offs.** `playerBeside` must agree with the runtime's `besidePassengerDoor` in
`src/modules/player/model/spawn.ts`. Both compute the spot from the same two configs (the car's
`chassis.halfExtents` and the player's `car.spawnGap` and `car.doorOffsetZ`), which the build imports directly; both
config files are plain data, loadable by Node.

**Where.** `kerbSpawn` and `playerBeside` in `tools/city/build.ts`.

---

## The traffic lane graph

AI cars need a **directed graph**. Nodes are not stored explicitly. Each **segment** is a polyline a car can follow,
with a list of `next` segments it may continue onto. There are two kinds of segment:
- **lanes** run along a road and end at a stop line;
- **connectors** run through a junction from one lane's end to another lane's start.

Only `major`, `secondary` and `local` roads carry traffic; service roads and paths never do. The output is
`traffic.json`, with `junctions` (`x`, `z`, `signal`) and `segments` (`points`, `kind`, `next`, `junction`,
`endJunction`, `group`). How the AI uses it is chapter [07](07-traffic.md).

```mermaid
flowchart TD
  R[traffic roads] --> P[split into pieces<br/>at junctions and sharp kinks]
  P --> N[nodes: arms per point<br/>trim per junction]
  N --> C[corridors between junctions<br/>→ cluster close junctions]
  C --> S[snap OSM signals<br/>stretch trims to stop lines]
  S --> L[lanes: trimmed, offset to kerb lane<br/>one or two per piece]
  L --> J[join lanes at plain bends<br/>or queue transition connectors]
  J --> X[junction connectors<br/>tangent curves, drop too tight]
  X --> U[U-turn bulbs at two-way dead ends]
  U --> G[signal groups by approach axis]
  G --> K[keep largest strongly connected component]
```

### Split roads into pieces at junctions and sharp kinks

**Decision.** `splitPieces` cuts each traffic road wherever:
- a point is shared by `JUNCTION_MIN_ARMS` (3) or more arms, counted across all roads with `pointKey` (coordinates
  rounded to 1 cm);
- the road turns more sharply than `MAX_TURN_COS` (30°).

**Why.** OSM ways do not stop at junctions; one way often runs through many. Cutting at kinks lets the build curve a
connector through a sharp bend instead of offsetting a polyline around a corner, which would fold over itself.

**Where.** `splitPieces` in `tools/city/traffic.ts`.

### Trim lanes back from each junction: the stop line

**Decision.** At each junction node, lanes stop short by a trim:
- at least the widest road's half-width plus `STOP_LINE_CLEARANCE`;
- at least `RIGHT_TURN_RADIUS` plus the widest lane offset, so a right turn fits a car's turning circle.

At signalled junctions the trim is stretched to `stopLineSetback`, which leaves room for the crosswalk and the stop
bar. When a short road cannot fit both trims plus `MIN_LANE_LENGTH`, `trims` shrinks them. Hard (junction) ends keep
priority over soft ones.

**Why.** The trimmed end is where an AI car stops for a red light. Connectors need space inside the junction to curve.
The signalled setback puts the car's stop point just behind the painted stop bar.

**Where.** `collectNodes`, `trims` and `buildLanes` in `tools/city/traffic.ts`; `stopLineSetback` in
`tools/city/streetLayout.ts`.

### Cluster junctions joined by very short roads

**Decision.** `junctionCorridors` traces the road chains between junction nodes. `clusterJunctions` merges two
junctions with union-find when the chain between them is shorter than both trims plus `MIN_JUNCTION_LINK`. A chain
shorter than both trims plus `CLUSTER_CHORD_LINK` is also absorbed when both ends already belong to the same cluster.
A cluster has one id, one signal flag and one set of signal groups. Connectors run straight across it, from every
outer arriving lane to every outer leaving lane reachable through the inner chains (respecting one-way).

**Why.** Dual carriageways and offset junctions are mapped in OSM as two or more junction nodes a few metres apart.
Treated separately, each would get trimmed lanes too short to drive and separate signals that could turn green out of
sync in the middle of one crossing. The stage 10 plan specified the merge ("dual-carriageway crossings"). A later fix
("absorb short same-junction roads") added the chord rule, because the code comment says a short road between two
members "cuts across its box: a lane on it would stop past the cluster's centre".

**Trade-offs.** A large cluster gives long connectors. The build reports how many OSM junction nodes it merged.

**Where.** `junctionCorridors` and `clusterJunctions` in `tools/city/traffic.ts`.

### One lane per direction, on the kerb lane

**Decision.** `buildLanes` offsets each trimmed piece by `laneOffsetOf(road)` to the right of travel. It emits one
lane for a one-way road and two (one reversed) for a two-way road.

**Why.** Traffic drives on the right. One lane per direction keeps the AI simple: no lane changes. Using the kerb lane
of the painted layout keeps cars between the lines on multi-lane roads.

**Alternatives considered.** One graph lane per painted lane, with lane changes. Not taken. It would multiply segments
and need lane-change logic in the driver.

**Where.** `buildLanes` in `tools/city/traffic.ts`.

### Plain bends join; real transitions get a connector

**Decision.** At a node with exactly two arms (a road continuing, or two ways meeting end to end), the build compares
the arms. If the lane offset barely changes (`MAX_SHARED_OFFSET_STEP`) and the turn is gentle (`MAX_JOINT_TURN_COS`),
the two lanes share an end point (`mitered`) and link directly. Otherwise both lanes are set back by
`TRANSITION_SETBACK` and joined with a curved connector.

**Why.** Most two-arm nodes are just way splits along a straight road, and a direct join avoids hundreds of tiny
connectors. Where the width or lane count changes, or the road bends sharply, a smooth curve keeps the car from
snapping sideways. The markings use the same test to decide where lines break (see "Markings").

**Where.** `needsTransition` and the two-arm loop in `buildTrafficGraph`.

### Connectors as tangent curves; turns too tight to drive are dropped

**Decision.** `tangentCurve` builds each connector so that it is tangent to both lanes. When the two tangent lines meet
ahead, it uses a straight run along the longer leg and then a near-circular arc, a cubic Bézier with the standard
`4/3·tan(θ/4)` handle length. When they do not meet, it uses a chord-scaled S-curve. Whichever shape has the larger
minimum radius wins. `minRadius` checks the curve, including the joins to the lanes on each side. If it is below
`MIN_TURN_RADIUS` (the car's turning circle), the connector is dropped and counted as "too tight". Connectors whose
midpoint is over water are also dropped. At a junction the build adds no U-turn unless it is the only way out.

**Why.** The AI uses pure-pursuit steering ([07](07-traffic.md)), and a kinked or impossibly tight path makes it cut
corners or run wide into kerbs. The fix "tangent connectors, drop turns tighter than a car can drive" replaced simpler
curves. The code comment explains the straight run: with unequal legs, "a straight run along the longer one keeps the
arc round instead of tightening at the short end".

**Trade-offs.** Some legal turns disappear from the graph. Their count is printed, so a jump is visible.

**Where.** `tangentCurve`, `cubic`, `minRadius` and `connect` in `tools/city/traffic.ts`.

### U-turn bulbs at two-way dead ends

**Decision.** A two-way lane that ends away from any junction (a dead end, or the map edge) gets a bulb-shaped U-turn
connector onto its opposite lane (`bulb`, with `BULB_RADIUS` and `BULB_APPROACH`). The bulb is only added if every
point is on land and clear of buildings.

**Why.** Without it the lane is a sink: a car would reach the end with nowhere to go, and pruning would delete the
whole street. The stage 10 plan's review focus was "every lane has at least one successor".

**Where.** `bulb` and the dead-end loop in `buildTrafficGraph`.

### Signals snap to clusters; groups split by approach axis

**Decision.** Each OSM `highway=traffic_signals` node marks the nearest junction cluster within `SIGNAL_SNAP` as
signalled. For each signalled cluster, `assignSignalGroups` treats every approaching lane's final heading as an
undirected axis. It sweeps candidate split axes in `SPLIT_AXIS_STEP` increments, puts approaches within
`GROUP_HALF_WIDTH` (45°) of the split in group 0 and the rest in group 1, and keeps the split with the widest angular
gap between the groups.

**Why.** OSM tags signals on nodes near, not always on, the junction node. At runtime a signalled junction alternates
two groups ([07](07-traffic.md)), so the build has to decide which approaches move together. The first version
assigned groups more naively. The fix "split signal groups by approach axis" made it robust to streets that are not
quite perpendicular.

**Trade-offs.** Exactly two phases: no protected left turns, no three-way phasing.

**Where.** The signal loop and `assignSignalGroups` in `tools/city/traffic.ts`.

### Prune to the largest strongly connected component

**Decision.** `largestComponent` runs an iterative Tarjan's algorithm over the segment graph and keeps only the
largest strongly connected component (SCC). Indices are remapped, junctions renumbered to the ones still used, and the
share of lane length kept is reported. Only stop lines on kept lanes are passed on to the markings.

**Why.** An SCC is a set of nodes where each can reach every other along directed edges. Keeping only the largest SCC
guarantees that a car on any kept segment can always continue forever. There are no dead-end traps and no isolated
islands where spawned cars would be stuck. The stage 10 plan required it. The iterative form avoids JavaScript stack
overflows on a deep recursion.

**Trade-offs.** Streets connected only one way into the network (an entry-only one-way spur, for instance) vanish from
traffic. The kept share is printed so the loss is visible.

**Where.** `largestComponent` and the output section of `buildTrafficGraph` in `tools/city/traffic.ts`.

---

## The walkway graph

Pedestrians need an **undirected graph**:
- **nodes** are `[x, z]` points;
- **edges** carry a polyline, a height `y` (`CURB_HEIGHT` on sidewalks, 0 on crossings and footpaths) and `crossing`.

`crossing` is `null` on ordinary walkways. It is `{ junction, group }` on a road crossing, with `junction` an index
into `traffic.json`, or −1 when the crossing is unsignalled. The output is `walkways.json`. How pedestrians walk it is
chapter [08](08-pedestrians.md).

### Sidewalk centrelines, clear of other carriageways

**Decision.** For every sidewalk span (after the junction cuts), `sidewalkEdges` offsets the road centreline by half
the road width plus half the sidewalk width on each side. It then samples the line every `SAMPLE_SPACING` and keeps
only runs that are clear of every other drivable carriageway (`blockerAt`, with a small `ROAD_CLEARANCE_MARGIN`).

**Why.** The sidewalk mesh can overlap a crossing road's carriageway where roads meet at odd angles. A pedestrian
following the raw offset line would walk down the middle of another street. The spec's first review rule is "never on
the road outside a crossing".

**Where.** `sidewalkEdges` and `classify` in `tools/city/walkways.ts`.

### Corner joins and gap fills

**Decision.** Two passes connect the sidewalk pieces:
- **Corner joins.** `cornerJoins` connects sidewalk ends of different roads within `CORNER_REACH`, when the straight
  line between them crosses no carriageway.
- **Gap fills.** `gapFills` walks the gap between two consecutive sidewalk spans of the same road. Where the gap
  crosses a road with no sidewalks of its own (typically a service road or driveway), it continues the sidewalk. If
  the gap actually crosses the other road's centreline, it adds a short crossing edge instead.

**Why.** Corners are how people turn onto the cross street. Driveways and service roads cut sidewalks at junction
nodes, but people walk straight across them. Without gap fills the graph would break at every driveway.

**Where.** `cornerJoins`, `gapFills` and `gapFill` in `tools/city/walkways.ts`.

### Crosswalks at junction cuts, bound to the right signal

**Decision.** At every sidewalk span end that was cut by a junction, `crosswalks` joins the left and right sidewalk
ends with a crossing edge at road level. `crossingFinder` then binds it to a signal:
1. Find the traffic junction nearest the crosswalk midpoint, within `CROSSING_JUNCTION_REACH`.
2. If it is signalled, take the approaching lanes that run along the crossed road. These are lanes nearly
   perpendicular to the crosswalk (`ALONG_ROAD_COS`).
3. Adopt the `group` of the one whose stop point is nearest.

A crosswalk that also crosses another road's centreline, or finds no matching approach, is marked unsignalled
(`junction: -1`).

**Why.** At runtime a pedestrian waits for the crossed road's group to show red ([08](08-pedestrians.md)). Binding it
to the wrong group would send people into moving traffic. The fix "mark ambiguous crosswalks unsignalled" added the
fallback: when the build cannot tell which signal governs a crosswalk, unsignalled is the safe answer, since
pedestrians then look for gaps in traffic instead of trusting a light.

**Trade-offs.** Crosswalks exist only at junctions. There are no mid-block crossings, which matches the pedestrian
spec ("cross streets only at corners").

**Where.** `crosswalks` and `crossingFinder` in `tools/city/walkways.ts`.

### Footpaths, snapped into the sidewalk network

**Decision.** `footpaths` cuts `path` roads at their shared points and keeps runs clear of carriageways (with a wider
margin than sidewalks). `snapPaths` connects each path end within `PATH_SNAP` of a sidewalk edge with a short
connector. It splits the sidewalk edge at the foot of that connector so a node exists there. Closed loops are split in
two (`splitLoop`), so no edge starts and ends at one node.

**Why.** Park paths and the beach walk are where benches stand and where people stroll. Unsnapped, they would be
islands that pruning deletes. Self-loop edges would confuse the node-based walking logic.

**Where.** `footpaths`, `snapPaths`, `splitAt` and `splitLoop` in `tools/city/walkways.ts`.

### Weld by rounded position; keep the largest connected component by length

**Decision.** Edge ends become nodes by their coordinates rounded to 1 cm, so touching edges share a node. A
union-find then keeps the connected component with the greatest total edge length. The build reports the share kept.

**Why.** It is the same guarantee as for traffic: any pedestrian can walk anywhere in the kept network. Because the
graph is undirected, plain connected components are enough (no SCC). Weighting by length keeps the real network,
rather than a dense cluster of short pieces.

**Where.** `largestComponent` and the node/edge output in `buildWalkwayGraph`.

---

## Road markings

### Markings are build-time geometry from the street layout

**Decision.** `roadMarkings` emits thin ribbons ("stripes"), lifted `MARKING_LIFT` above their road and assigned to
tiles like other ribbons. `lineSpecs` decides which lines each traffic road gets:
- dashed white dividers between same-direction lanes;
- a double yellow centre line on two-way roads, off-centre when the directions have different lane counts;
- solid-and-dashed yellow pairs around a centre turn lane;
- white edge lines on `major` and `secondary` roads (`EDGE_LINE_KINDS`), with the left one yellow on one-way roads.

Dashes repeat `DASH_LENGTH` every `DASH_PERIOD`.

**Why.** The stage 14 spec offered "thin decal geometry or a per-tile mask" and left the encoding to the builder.
Geometry keeps lines crisp at any distance without a huge mask texture. It also lets the material ([03](03-rendering.md))
shade them as worn paint with their own roughness. Deriving them from `streetLayout.ts` puts AI cars between the lines.

**Alternatives considered.** A per-tile marking mask sampled by the asphalt shader. Rejected implicitly: at 1 cm line
widths it would need a very high resolution.

**Trade-offs.** Many tiny quads. The build prints the stripe count, and the tile size grows with it.

**Where.** `tools/city/markings.ts`.

### Lines stop at junctions, stop bars sit at the AI's stop point

**Decision.** Each road collects "cuts" along its length, where no line is painted:
- **Junctions.** `junctionLayout` computes how far each arm's lines must stop short of a junction. The `reach` is
  derived from the angles and widths of the other arms. Lines stop at the larger of that reach and the crosswalk
  setback.
- **Stop bars.** For every stop line the traffic graph kept, `stopBar` paints a white bar just ahead of where the AI
  stops, across the approaching lanes only. It cuts the lines from the bar to the junction and marks a "stop zone" one
  stopped car long behind it.
- **Crosswalks.** Ladder crosswalks are painted only on signalled crossings from the walkway graph, and only where they
  do not overlap a stop zone.
- **Bends.** At two-arm bends (the same test the traffic graph uses), lines break. If the layout is identical on both
  sides and no other cut interferes, the solid lines are redrawn along a quadratic curve through the bend.

**Why.** Real markings stop at the junction box, and a stop bar where cars do not actually stop looks wrong. Using the
traffic graph's stop lines makes paint and AI agree by construction. The stage 14 spec asked for crosswalks "at
signalised intersections, using the walkway crossings the build already produces", which explains the order in
`main()`: traffic, then walkways, then markings.

**Trade-offs.** Unsignalled junctions get no stop bars or crosswalk paint, even though pedestrians cross there.

**Where.** `junctionLayout`, `stopBar`, `crosswalk`, `bendLines` and `roadMarkings` in `tools/city/markings.ts`.

---

## The runtime side

### Loading: one parallel burst, one error type

**Decision.** `loadCity` fetches the manifest, then all tiles and `shore.bin` in parallel, under Vite's
`import.meta.env.BASE_URL`. Any failure becomes a `CityLoadError` with the cause attached. `game.ts` loads the traffic
and walkway graphs in the same `Promise.all` and wraps their failures in the same error, through `asCityLoadError`. It
does the same for scenery textures, scenery models, car models, the player model and crowd models. `main.ts` turns that
error into a pt-BR message ("Não foi possível carregar a cidade. Recarregue a página.") and shows a different message
for WebGPU start-up failures.

**Why.** A missing tile and a missing traffic graph mean the same thing to a player: the city did not load. Telling
that apart from "your browser cannot run WebGPU" gives the right advice. The base URL keeps the game working when it
is served from a sub-path.

**Where.** `src/modules/city/model/cityData.ts`, `loadCityAndGraphs` in `src/app/game.ts`, `src/main.ts`.

### One mesh per layer per tile

**Decision.** `createCityScene` makes one `Mesh` for each non-empty layer of each tile: ground, roads, sidewalks,
markings, skirt, neon and buildings.
- Ground, road and sidewalk geometries are split into material groups by surface (see "Vertex colour doubles as the
  surface id").
- Roads get the extra `wheelTracks` attribute, and buildings `facade` and `facadeTop`.
- Buildings cast and receive shadows. Ground layers only receive them.
- Palms, props and details are instanced across all tiles.
- The water and seabed are single meshes centred on the bounds.

**Why.** Merging a whole tile layer into one buffer keeps draw calls in proportion to tiles, not buildings. The
rendering side is in [03](03-rendering.md) and the budget reasoning in [04](04-performance.md).

**Where.** `src/modules/city/city.ts`.

### Colliders built on the client from the render meshes

**Decision.** `addCityColliders` concatenates each tile's `buildings`, `sidewalks` and `ground` positions and indices
into one static Rapier trimesh. It adds a static cylinder for each palm and each hydrant (standing on `SIDEWALK_TOP`).
Roads, markings, neon and the skirt are not collided. Lamp posts are not created here: they are breakable bodies owned
by the `breakLampPosts` slice.

**Why.** The first pipeline wrote a separate `collider` field into every tile, which was the same triangles shipped
twice. The stage 8 performance plan moved collider building to the client to shrink the download. It required an
equivalence check: same triangle count and position checksum as before. One trimesh per tile keeps Rapier's broad
phase coarse and cheap. Posts are cylinders because a trimesh palm would be far more expensive and no more useful.

**Alternatives considered.** Simplified collision meshes (boxes per building), as the v1 spec suggested. Reason not
recorded. Likely that the render footprints are already simple extrusions, so a trimesh of them is cheap and exact.

**Trade-offs.** Start-up spends CPU building trimeshes. Collision equals visual geometry, so a parapet blocks a
climbing player exactly as drawn. Details (awnings, balconies) and benches have no collision.

**Where.** `src/modules/city/features/colliders/cityColliders.ts`. See [04](04-performance.md) for the cost side.

### A road index for "nearest street"

**Decision.** `createRoadIndex` buckets the manifest's road points into a 50 m grid. `nearest(x, z, accept?)` searches
outward ring by ring. It stops as soon as the best hit is closer than any unsearched ring could be, and it honours an
optional filter. `isOpenStreet(world, x, z)` raycasts down at the point and at a ring of samples around it, against
world colliders only (`GROUP_WORLD`). It accepts the spot only if every ray hits world geometry no higher than
`STREET_MAX_GROUND_Y`. A building, palm, hydrant or lamp post fails the test, and so does open water, where the ray
hits nothing. Cars are not in the world group, so they do not count. `closerHeading` picks whichever of a road's two directions is closer to a given heading.

**Why.** Several systems share the question "put this on a real street":

| Consumer | What it asks |
|---|---|
| Car reset (`R`) and falling into water | nearest open street, facing the car's current direction |
| Player respawn | nearest street for the on-foot respawn |
| Exiting a car adrift in water | a street to put the player on |
| HUD place name | nearest named road (`accept: name !== null`) |
| Traffic spawning | `isOpenStreet` to reject lane points blocked by world geometry (its own `hasClearance` handles other cars) |
| Benchmark drive | the road points of named streets for its route |

Road points are already kept `ROAD_POINT_FOOTPRINT_CLEARANCE` from footprints, but they are centreline samples. The
raycast ring checks the area around the spot (`STREET_FOOTPRINT_RADIUS`) against the actual colliders, posts and
fallen lamp poles included.

**Where.** `src/modules/city/model/roadIndex.ts`. Consumers: `src/modules/vehicle/features/reset/carReset.ts`,
`src/modules/player/features/respawn/respawn.ts`, `src/modules/player/features/enterExitCar/enterExitCar.ts`,
`src/modules/hud/placeName.ts`, `src/modules/traffic/features/spawning/spawning.ts`,
`src/modules/debug/features/benchmarkDrive/benchmark.ts`.

### The lamp-pool texture is computed on the client

**Decision.** `createLampPool` rasterises every lamp into a single-channel texture over the city bounds
(`POOL_TEXEL_METERS` per texel, falloff to `POOL_RADIUS`). The ground and marking materials sample it for street-light
pools. Contributions are kept as unclamped `Uint16` sums beside the clamped bytes, so `setLit(x, z, false)` can
subtract one lamp exactly when a lamp post is knocked down.

**Why.** The spec ruled out thousands of real lights: lamp light on the ground is faked in the shader, and only a few
nearby lamps are real lights ([03](03-rendering.md)). Building the texture at load instead of at build time costs
little and keeps it editable at runtime. The code comment explains the sums: they let "a single lamp be taken out
again where pools overlap past full brightness".

**Where.** `src/modules/city/model/lampPool.ts`.

### The test track behind `?pista`

**Decision.** With `?pista` in the URL, `game.ts` skips the city entirely and builds the test track: an infinite
half-space ground collider, four boundary walls, a TSL grid floor, a braking straight with distance lines, a skid-pad
ring and a slalom of instanced cones. Systems that need the city receive `null` and switch themselves off: the road
index, water level, traffic, pedestrians and the benchmark.

**Why.** The spec made "car on a flat test track" the first milestone, and the owner tuned the car there before any
city existed. Keeping it reachable lets car tuning happen without loading the city or meeting traffic. It lives in the
city module because it is the alternative world.

**Where.** `src/modules/city/features/testTrack/testTrack.ts`, the `params.has('pista')` branch in `src/app/game.ts`.

### How the graphs are consumed

**Decision.** Each graph is loaded and indexed by the module that uses it, not by `city`:
- **`traffic`.** `createTrafficGraph` converts each segment to `Float32Array` coordinates with cumulative distances.
  It answers `sample(segment, distance)` (binary search, then lerp) and `segmentsNear(x, z, radius)`, a 50 m grid with
  a per-query visit stamp so a segment is visited once.
  - Spawning picks lanes (`junction < 0`) near the player.
  - The driver follows `next`.
  - Perception reserves junctions by `junction` and reads signals through `endJunction` and `group`.
  - The signal view and the debug `Traffic lanes` overlay draw stop lines from the same fields.
- **`pedestrians`.** `createWalkwayGraph` adds the same sampling and grid. It stores node-to-edge incidence in
  compressed (CSR) arrays for `edgesAt(node)`, and it has a `nearest(…)` query with an accept filter. `isSidewalk(edge)`
  is `crossing === null`. Walking, crossing, fleeing, spawning and rejoining all build on these.

**Why.** The architecture rule is that a module owns its model. The `city` module knows how to make South Beach, while
traffic and pedestrians know what a lane or a walkway means to them. Flat typed arrays and allocation-free queries
matter because these run every fixed step for every agent.

**Where.** `src/modules/traffic/model/trafficGraph.ts`, `src/modules/pedestrians/model/walkwayGraph.ts`.

### Small shared helpers in `city/model`

`model/` also holds pieces shared by several city slices, each small:
- **`carBody.ts`** is a structural type, "something with a Rapier body", so breakable lamp posts can react to any car
  without importing the vehicle or traffic modules. It is the example `docs/architecture.md` gives for depending
  downward.
- **`valueNoise.ts`** is a TSL value-noise function used by facade details.
- **`meshParts.ts`** (`PartMerger`, `chamferedBox`) merges code-modelled parts into one geometry with per-vertex
  surface data, for the building details.
- **`sceneryModels.ts`** loads the palm and prop glTF files and sorts their meshes by name: `palm<N>_[lod1_]trunk|leaf`
  for palms, `<kind>_…` for props. It throws if a palm lacks a part or a level of detail. The models themselves are
  covered in [09](09-asset-pipeline.md).

---

## Known gotchas

These are the couplings that no type checker or config file will reveal. Each one is a value or rule that lives in
two places.

- **Tools import runtime data files.** The palette, the facade grid, the kerb height and the player spawn spot are
  shared by importing plain-data files from `src/` (`palette.ts`, `facadeGrid.ts`, `city/config.ts`, the car and
  player configs). Those files must stay free of browser or three.js imports, or the Node build can no longer load
  them.
- **JSON contracts.** They are declared in `tools/city/types.ts` and again in each runtime loader.
- **Tile-crossing holes.** A water hole or park hole that crosses a tile boundary is silently dropped from the ground,
  with only a console count.
- **Traffic signals in the fetch.** They come in only through the node recursion of the fetch query, not through an
  explicit clause.
