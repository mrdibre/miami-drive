# Real Scenery — Design

Stage 14. The owner's direction since 2026-11-27 is that realism comes first. The owner pre-approved downloading any CC0 asset into the repo. They chose this route: "real scenery first", with cars and people moved to stage 15.

## Intent

Stage 13 made the light physical, but the surfaces it lands on are still flat vertex colours and a procedural shader. Palms are a cylinder with a cone on top. Scanned CC0 textures and real-shaped palms change most of the screen at once, and the cost stays affordable on the owner's weak GPU.

## Goals

- **Ground textures:** CC0 PBR textures (albedo, normal, roughness), scanned from real surfaces:
  - asphalt on roads;
  - concrete on sidewalks;
  - grass on parks;
  - sand on the beach, with the existing wet-sand band kept.
- **Road markings:** worn painted lines on drivable roads, taken from the OSM road and lane data the build already has:
  - centre lines;
  - lane dividers;
  - edge lines;
  - crosswalks at signalised intersections.
- **Facade surfaces:** walls get stucco or plaster, and concrete detail through normal and roughness maps. Each wall keeps its pastel palette colour as a tint, and the procedural windows, ledges and neon stay. Flat roofs get a roof texture such as gravel, membrane or concrete.
- **Palms:** palms built in code in the Miami Beach shape. Coconut and royal palms have a tall, slightly curved, ringed trunk and a crown of drooping fronds. They use CC0 bark and frond textures. Each palm varies in height, lean, rotation and frond count. Fronds sway gently in the wind.
- **Street props:** Poly Haven CC0 models placed by the city build:
  - fire hydrants along sidewalks;
  - benches along the beach walk and in parks.
- **Building details (owner-approved 2026-11-27):** code-modelled detail meshes on facades: awnings over shopfronts, balcony slabs with railings on residential mid-rises, Art Deco eyebrows and parapet fins. They are instanced or merged per tile, cheap enough for Média.
- **Beach and ocean, photographic (owner, 2026-11-27):**
  - **Sand:** scanned dry sand, smooth wet sand near the waterline, and a dark wet band that follows the swash. A wrack line of seaweed and debris along the high-tide mark, plus wind ripples and foot-trodden patches.
  - **Ocean:**
    - waves displaced in geometry near the shore (physics keeps the flat water level, and the visual amplitude stays small);
    - waves that break and roll in, with foam lines and a swash that runs up the sand and drains;
    - turquoise shallows over a visible sandy seabed with caustics, deepening to blue;
    - sun glitter, and subsurface glow on wave crests.
- **Asset record:** a single file in the repo lists every downloaded asset with its source URL, author and licence.

## Non-goals

- Cars, people and the player figure are stage 15.
- Weather and wet streets.
- Anything that is not CC0.

## Anti-goals

The stage fails if any of these happens:
- **Visible tiling:** obvious repeating patterns on roads, walls or sand at driving height.
- **A frame-rate drop on the owner's machine.** The owner reported stutter in stage 13. Média must stay smooth.
- **TRAA trails on swaying palms:** vertex animation must write correct motion vectors.
- **Night loses its look:** lamp pools, neon and lit windows keep their strength, and the textures don't turn night into noise.
- **Download size or start-up time grows so much that the game feels slow to open.**

## Constraints

- three 0.187 WebGPU/TSL, the current module layout (docs/architecture.md), and `npm run check`.
- **City geometry has no UVs.** Textures are projected in world space: planar for ground, and box or triplanar projection for facades.
- **Budget (`?bench` GPU average):**
  - Média ≤ 14 ms. Today it is about 7.5 ms at night.
  - Alta ≤ 33 ms.
  - Baixa stays light.
  - The bench must also run once by day, because textures matter most by day.
- **Assets:**
  - They live under `public/assets/`.
  - Textures are 1K. 2K is allowed only for asphalt, if it visibly earns it.
  - Total new download should stay modest: aim for the low tens of MB, and the builder reports the real size.

## Approaches

1. **Real scenery first, in stages (chosen by the owner).** Stage 14 covers scanned textures, road markings, procedural palms and street props. Stage 15 covers cars and people. CC0 is only realistic for scenery: Poly Haven and ambientCG have scanned surfaces, but there are no realistic CC0 cars, and CC0 people are stylized.
2. **CC0 kits for everything at once.** Rejected because stylized cars and people would clash with realistic scenery.
3. **One big stage including cars and people.** Rejected because it is too large and mixes unrelated reviews.

## Decided

**Sources:**
- Surfaces come from scanned CC0 photo sets (Poly Haven, ambientCG), mixed with code-generated variation.
- Palms, street props and building details are modelled in code, as the owner chose on 2026-11-27. They may use CC0 textures on their surfaces.
- If no CC0 frond texture is good enough, the frond is generated in code: an alpha-cut leaf card with procedural leaflets.

**Anti-tiling:** every tiled texture is broken up with world-space macro variation, at least one of:
- low-frequency colour and roughness noise;
- a second scale blended in;
- stochastic or rotated sampling.

**Markings:**
- They are generated by the city build tool into the tile data, as thin decal geometry or a per-tile mask.
- They are shaded as worn paint, with a little more roughness and less contrast at night.
- They must not z-fight with the road.

**Palms:**
- They replace today's cylinder and cone instances, at the same placements: OSM `natural=tree` plus the Ocean Drive row.
- They are instanced. The wind sway is a vertex `positionNode` animation, with the previous-frame offset fed to velocity so TRAA does not smear them.
- They cast shadows. Fronds use alpha test, not blending.

**Props:** the build tool places them, data-driven like lamps:
- hydrants at a spacing along sidewalks, clear of driveways and crossings;
- benches along the beach walk and in parks.

Instanced, they collide only if cheap. Hydrants block the car like a static collider; benches can be visual only.

**Presets:** textures are on in every preset. Baixa may use lower anisotropy and skip normal maps on distant ground.

**Licences:** `public/assets/ASSETS.md` lists each asset: name, source URL, author, licence (CC0) and the files it covers.

## My calls (from the builder check)

- **Markings source:** markings are derived from the same road width, oneway and lane offsets that the traffic lane graph uses, so AI cars drive between the painted lines. Reading OSM `lanes=` or turn tags is not required. Crosswalks go at signalised intersections, using the walkway crossings the build already produces.
- **City data:** `public/city/` is generated by `npm run city:build` and is not committed. The tile schema can change freely: rebuild, with no version gate. Tile growth should stay small, and the builder reports it.
- **Hitches count, not just the average:** the owner felt stutter in stage 13. Shaders and textures must be compiled and uploaded before play starts, so nothing hitches when it first comes into view. Measure a day and a night bench before any change, as the baseline.
- **Texture memory:** pack roughness with other single-channel maps (ORM-style) wherever it saves a texture. Use JPG or WebP decoded at load. KTX2 is used only if it adds no new dependency.
- **Hydrants:** they reuse the existing post-collider path that lamp posts use. Whether they are breakable like lamp posts or static is the builder's choice, whichever reuses more.
- **All OSM trees become palms in this stage.** Palms read as Miami Beach, and a second, broadleaf tree type is deferred. If the bench needs it, far palms get fewer fronds and drop shadow casting (a simple LOD tier).
- **Loading:** the existing loading overlay ("Carregando a cidade…") covers asset loading. Its text can show progress if the wait grows past a couple of seconds.
- **Acceptance:** screenshots at the four hours, before and after, saved to the scratchpad. The owner signs off at the end of the stage.

## Left to the builder

- Exact assets and texture scales, chosen by eye at 06:30, 12:00, 19:00 and 00:00.
- The texture format: JPG, PNG, WebP or KTX2. KTX2 only if it needs no new toolchain dependency.
- How markings are encoded.
- The palm mesh topology.
- Prop spacing.
- Loading: assets load before play starts. Show progress if the wait becomes noticeable.
