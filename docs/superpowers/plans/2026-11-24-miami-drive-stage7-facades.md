# Facade Detail and Building Styles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Buildings stop reading as boxes with a window grid. Each wall gets windows laid out to fit it, with corner piers, frames and sills. The three styles become distinct:
- **Art deco:** eyebrow ledges, pastel accent speed-lines, fins and a plinth.
- **Residential:** balcony slabs and closed shutters.
- **Glass towers:** mullions and spandrels.

Roofs get parapets and their own color.

**Architecture:** The city build gives every building vertex more facade data: the distance along its wall, the wall's length and the building's height. It also raises parapets and colors roofs. The existing TSL facade material (`src/render/facadeMaterial.ts`) uses the per-wall data to center a window grid on each wall instead of the world grid, then layers the style details as procedural masks. No textures and no extra geometry beyond parapets.

**Tech Stack:** three 0.187 TSL, Node 24 `tools/city`, Vite + TS strict.

**Spec:** `docs/superpowers/specs/2026-11-23-miami-night-drive-v1-design.md`, sections "Rendering and the day cycle" (facades bullet), "Art direction" (art-deco pastels against teal water) and build order item 7.

## Global Constraints

- One TSL material for buildings, drawing floors, windows, frames and materials procedurally from world position and building data. No hand-made landmarks, and no recreation of any real named building.
- Keep the night window schedule exactly as it is today: hash inputs `(seed, floorIndex, columnIndex)`, the schedule, colors, strengths (0.6) and `DAYTIME_GLOW`. Only `columnIndex` and `floorIndex` now come from the per-wall grid.
- Palette tokens only. Accent colors for deco come from the spec tokens `mint`, `coral`, `sunsetOrange`, `blush`. New tokens: `roofLight: '#d9d2c5'`, `roofDark: '#6b6a66'` (both palettes), `trimLight: '#f7f1e8'`.
- At least 30 FPS at default quality. The facade shader is the heaviest in the scene, so add no texture fetches and no loops.
- No automated tests. The gate is `npm run check`. Throwaway checks go in the scratchpad.
- Near-zero comments, no dead code, English code.
- Performance and look are checked at 12:00 and 20:30 on Ocean Drive and on Collins Avenue.

## Review Focus

1. **Short walls.** Walls under about 4 m (corners, chamfers, tiny OSM segments) must not show slivers of window. They show plain wall or one centered window. Owned by Task 2.
2. **Curved and many-segment footprints.** A rounded corner made of many short segments must read as continuous wall, with no jitter of frames. Owned by Task 2.
3. **Low buildings.** A one-storey building (height under 4 m) must not show a floor of windows cut by the parapet or cornice. Owned by Task 2.
4. **Night continuity.** The lived-in window schedule must still work: some lit, some dark, wrapping past midnight. Closed-shutter windows never light. Owned by Task 2.
5. **Parapets from the chase camera.** Parapets are visible at roof edges and never z-fight the roof. Owned by Task 1.

---

### Task 1: Build: per-wall facade data, parapets, roof colors

**Files:**
- Modify: `tools/city/geometry.ts`, `tools/city/build.ts`, `tools/city/palette.ts`, `src/theme/palette.ts`, `src/world/cityData.ts`, `src/world/cityScene.ts`

**Interfaces:**
- **Tile buildings.** `facade` becomes 4 floats per vertex, `[seed, style, wallU, wallLength]`.
  - `wallU` is the distance in meters from the wall segment's start corner to the vertex along that wall: 0 at one end, `wallLength` at the other.
  - On roof vertices `wallU = wallLength = 0`.
  - New `facadeTop: number[]`: 1 float per vertex, the building's roof height. Parapets sit above it.
- **Loader.** `BuildingMesh.facade` is 4-wide, and a new `facadeTop: Float32Array`. `cityScene.ts` sets `facade` with item size 4 and adds a `facadeTop` attribute with item size 1.
- **Parapets.** Every outer and hole wall extends from the roof height up by the parapet height: deco 0.9 m, residential 0.6 m, tower 1.2 m. A second wall, the same segment with reversed winding so it faces inward, covers roof height up to roof + parapet. That makes the parapet zero-thickness, which is fine at game distances. The roof stays at the building height, so there is no z-fighting. Parapets stay in the collider, like walls.
- **Roof color.** The roof polygon uses `roofLight` for deco and residential and `roofDark` for towers, not the wall color.

- [ ] **Step 1:** Change `extrudeBuilding` (or add a sibling the build uses) so it produces the wall vertices with their `wallU`/`wallLength`, the parapets, and the roof in roof color. The build pushes `[seed, style, wallU, wallLength]` and `facadeTop` per vertex, in the same order as the vertices. Parapet vertices carry the same wall data, so the shader can paint them.
- [ ] **Step 2:** Update the loader and the `cityScene.ts` attributes. The shader still compiles because it reads `.xy` of the wider attribute. Task 2 rewrites it.
- [ ] **Step 3: Verify.**
  - Throwaway check over all tiles: `facade.length === 4 × vertices`, `facadeTop.length === vertices`, and every wall vertex has `0 ≤ wallU ≤ wallLength + 1e-3`.
  - `npm run city:build` stays under 5 s.
  - In the browser, parapets are visible from the chase camera and roofs read lighter or darker than walls.
  - `npm run check` is green.
- [ ] **Step 4:** Hand back uncommitted. Message: `feat(city): per-wall facade data, parapets and roof colors`.

### Task 2: Facade material: fitted windows and style details

**Files:**
- Modify: `src/render/facadeMaterial.ts`

**Interfaces:**
- Consumes the `facade` (vec4) and `facadeTop` (float) attributes from Task 1. Keeps `createFacadeMaterial(): MeshStandardNodeMaterial`.

- [ ] **Step 1: Per-wall grid.**
  - Corner pier margin: 0.8 m each side (deco 1.0 m).
  - Usable width = `wallLength − 2·margin`.
  - `columns = floor(usable / columnWidth)`. Column widths stay as today: deco 3.2, residential 2.8, tower 1.8.
  - If `columns < 1`, the wall shows no windows (Review Focus 1). Otherwise the columns are centered: `cellU = (wallU − margin − slack/2) / columnWidth`, where `slack = usable − columns·columnWidth`. Mask out `cellU < 0` and `cellU ≥ columns`.
  - Floors: ground floor height as today. The window rows stop below `facadeTop − 0.6 m`, so no row is cut at the top (Review Focus 3).
  - `floorIndex`/`columnIndex` come from this grid and feed the unchanged night schedule.
  - On walls shorter than 0.3 m along u, which happens on curves made of many tiny segments, show plain wall with no frames (Review Focus 2).
- [ ] **Step 2: Common details, all styles.**
  - Window frame: a 0.08 m border in `trimLight` mixed 50% with the wall color.
  - Sill: a 0.12 m strip just under each window in `trimLight`.
  - Ground grime: wall albedo darkened by up to 10%, from 1.2 m down to 0 m.
  - Value noise: ±3% at about 1 m scale on walls.
  - Parapet cap: the top 0.15 m of the wall, where `positionWorld.y > facadeTop + parapet − 0.15`, in `trimLight`.
  - Antialias every new band edge with the existing `fwidth` + `smoothstep` technique.
- [ ] **Step 3: Art deco (style 0).**
  - Accent color = one of `[mint, coral, sunsetOrange, blush]`, picked by `seed`.
  - Eyebrow ledge: above each upper window, a 0.15 m `trimLight` strip with a 0.3 m band beneath it darkened by 25%, a fake overhang shadow. It extends 0.25 m past the window on each side.
  - Speed lines: three 0.1 m accent bands with 0.15 m gaps, between the top window row and the roof.
  - Plinth: the bottom 0.5 m in the accent color darkened by 30%.
  - Fin: on walls longer than 12 m, for half the buildings (by seed), a 0.8 m accent band centered on the wall from the first floor up through the parapet. Windows under the fin are masked out.
  - Shopfronts stay as today.
- [ ] **Step 4: Residential (style 1).**
  - Balcony slabs for 40% of buildings (by seed): at each floor line above the ground floor, a 0.2 m `trimLight` strip with a 0.3 m band beneath it darkened by 25%.
  - Closed shutters: 20% of windows (by the window hash) render as wall color darkened by 15%, with faint horizontal slats (0.1 m period). They never light at night (Review Focus 4).
- [ ] **Step 5: Tower (style 2).**
  - Mullions: 0.06 m dark lines (`palette.glass`) at every column edge and floor edge inside the glass.
  - Spandrel: the band between window rows (the non-window part of each floor) in `glassTower` darkened by 30%, not wall color.
  - Glass tint per building: `seed` lerps 0–20% between today's tower glass and `palette.glass`.
- [ ] **Step 6: Verify in the browser.** Use your own `npx vite --port 5299 --strictPort`; never stop the server on 5199.
  - 12:00 on Ocean Drive: deco buildings read as pastel with eyebrows, speed lines and plinths, windows centered with corner piers, no slivers on short or curved walls.
  - Collins and side streets: residential balconies and shutters, towers with mullions.
  - 20:30: lit and dark windows mixed as before, shutters dark, no window cut at the roofline.
  - FPS ≥ 30. Report frame time and draw calls versus before.
  - `npm run check` is green.
- [ ] **Step 7:** Hand back uncommitted. Message: `feat(facades): fitted windows and distinct deco, residential and tower styles`.
