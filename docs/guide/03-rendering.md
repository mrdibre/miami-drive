# 03 · Rendering

How a frame of Miami Drive gets drawn: the WebGPU renderer and its TSL materials, the post-processing chain (temporal
anti-aliasing, ambient occlusion, global illumination, reflections, bloom, grade and tone mapping), the sky and the
24-hour light, shadows, and the materials and visual features of the city. Performance knobs (presets, the GPU timer,
`?bench`, instancing and levels of detail) are in [04 · Performance](04-performance.md); this chapter mentions them
only where a visual decision depends on them.

## How rendering works

Everything is drawn by three.js's `WebGPURenderer` (from `three/webgpu`). No material is written in GLSL or WGSL:
every custom surface is a **TSL** node graph (three's "three shading language", from `three/tsl`). In TSL you build a
shader by composing JavaScript calls such as `positionWorld.xz.mul(0.1)` or `mix(a, b, t)`; three compiles the graph to
WGSL for WebGPU. A node material (`MeshStandardNodeMaterial`) keeps three's physically based lighting and lets you
replace any input with a node: `colorNode`, `roughnessNode`, `normalNode`, `emissiveNode`, `positionNode` and so on.

The frame, in the order `src/app/game.ts` runs it after physics:

```mermaid
flowchart TD
  A[sky.update: sun from the clock,<br/>lighting keyframes, uniforms,<br/>shadow cascades, env rebake if due] --> B[views sync: cars, player,<br/>palms LOD, traffic, crowd, street lights]
  B --> C[chase camera]
  C --> D[post.update: bloom strength<br/>and grade weights]
  D --> E1
  subgraph P [post.render — Medium and High]
    E1[MRT scene pass, opaque only:<br/>colour, depth, normal, velocity,<br/>reflectivity, surface] --> E2[GTAO or SSGI, SSR]
    E2 --> E3[compose: occlusion, bounce,<br/>reflection]
    E3 --> E4[TRAA]
    E4 --> E5[unjittered transparent pass:<br/>smoke, fire, flash, glass]
    E5 --> E6[bloom]
    E6 --> E7[grade by sun elevation]
    E7 --> E8[AgX tone mapping and<br/>exposure from the lighting state]
  end
```

On Low the middle collapses: one multisampled scene pass, then bloom (off on that preset), grade and tone mapping.

Two shared uniforms tie the world to the clock. `nightFactor` (0 by day, 1 at night) and `gameHour` live in
`src/shared/time/timeUniforms.ts`; the sky writes them every frame and every night-aware material reads them. That is
how a lit window, a lamp pool, the asphalt's gloss and the water's foam all change together without the materials
knowing about the sky.

---

## The renderer

### WebGPU and TSL, no WebGL fallback

**Decision.** The game uses `WebGPURenderer` only, and every custom material and post effect is TSL.

**Why.** The v1 design required it ("three.js `WebGPURenderer` with TSL for all custom materials and
post-processing. WebGL fallback is not required for v1"), and the target is current desktop Chrome. TSL is what the
three version in use builds its own new effects in: the TRAA, GTAO, SSGI, SSR and bloom nodes this chapter relies on
ship as TSL display nodes (`three/addons/tsl/display/*`) and slot into the same node graph as our materials.

**Alternatives considered.** WebGL with hand-written GLSL (the older, better-documented path); a WebGL fallback for
browsers without WebGPU. The spec rules out the fallback for v1.

**Trade-offs.** Browsers without WebGPU cannot run the game. Some internals the code needs are not public API, so a
few places reach into private fields (the TRAA history target, effect nodes' render targets, the builder's
`needsPreviousData()`), and a three upgrade can break them.

**Where.** `src/modules/rendering/renderer.ts`.

### Tone mapping with AgX, exposure driven by the sun

**Decision.** The renderer uses `AgXToneMapping`. Its `toneMappingExposure` is not fixed: the sky sets it every frame
from the lighting keyframes (`exposure` in `src/modules/environment/lighting.ts`), high at night and lower at noon.

**Why.** The spec asked for "exposure and tone mapping (AgX or ACES) [that] adapt to time of day so noon and midnight
both read well". A single exposure cannot do both: the scene's real light levels differ by orders of magnitude between
sunlight and lamp light. An early fix (`fix(day): no daytime bloom and a lower noon exposure`) lowered the noon end
below the plan's value. AgX over ACES: reason not recorded; AgX is the gentler curve in highlights, which
suits neon and lamps (inference).

**Alternatives considered.** ACES (allowed by the spec), or an automatic exposure that meters the frame. Metering was
not tried; the keyframe table is deterministic and art-directable.

**Trade-offs.** Every emissive strength is tuned against a night exposure that is much higher than the day one. That
is why emissive values in the code are far below the numbers the stage plans proposed: with exposure near its night
peak plus bloom, the planned strengths blew out (the owner's tuning, recorded in conversation).

**Where.** `renderer.ts`, `src/modules/environment/sky.ts` (`renderer.toneMappingExposure = state.exposure`),
`lighting.ts`.

### A transparent canvas

**Decision.** The renderer is created with `alpha: true`.

**Why.** It makes the clear alpha 0, and the TRAA chain's transparent-effects pass uses its alpha as *coverage* to lay
smoke and fire over the anti-aliased scene. Without it the effects pass would be opaque everywhere. The reason is
recorded in the comment in `renderer.ts`.

**Where.** `renderer.ts`, `postProcessing.ts` (`resolved = traa.rgb * (1 − effects.a) + effects.rgb`).

---

## The post-processing chain

The chain lives in `src/modules/rendering/postProcessing.ts` and is a three `RenderPipeline` whose `outputNode` is
rebuilt when a setting changes. It was built in stage 13, "realistic rendering", after the owner said realism now
comes first ("realism is the most important thing").

### Screen-space effects from one MRT pass

**Decision.** On Medium and High the scene is drawn once into a **multiple render target** (MRT) pass that writes
five outputs at once: the lit colour, a packed view-space normal, a per-pixel velocity, a "reflectivity" pair and a
"surface" term. Every screen-space effect reads from these.

A short glossary for this section:
- **Screen-space** effects work only from what is already in the frame's buffers (depth, normals, colour), so they are
  cheap and need no scene acceleration structure, but they cannot see anything off screen or behind something.
- **Velocity** is how far each pixel moved since the last frame, in screen space. Temporal effects use it to find
  where a pixel was last frame.

**Why.** The stage 13 design weighed three routes to realism and chose screen-space ray marching with three's own
display nodes because it gives real per-pixel ray marching in the browser today. **Path tracing** (three-gpu-pathtracer)
was rejected: WebGL, offline-oriented, needs many samples, cannot run a dynamic city in real time. **Baked lighting**
was rejected because a 24-hour cycle and moving cars make baked light wrong most of the time. Hardware ray tracing is
not exposed by any shipped browser. A world-space software ray tracer (a city BVH traced in TSL compute) was planned as
a follow-up spike on top of this MRT pass; it was deferred and has not been built.

**Trade-offs.** Screen-space effects have the classic artefacts: reflections vanish at screen edges, occlusion only
"sees" what is visible. The MRT pass is also bounded by WebGPU's default limit of 32 bytes of colour attachments per
sample, which is why the code shrinks targets: the normal and the surface term are 8-bit, velocity drops to two
channels, and the reflectivity pair is two 8-bit channels (comment in `createTraaChain`).

**Where.** `createTraaChain` in `postProcessing.ts`.

### Temporal anti-aliasing (TRAA) instead of MSAA on Medium and High

**Decision.** Medium and High anti-alias with three's `TRAANode`; Low keeps 4× hardware MSAA. Both chains are built
up front and the preset picks one.

**How TRAA works, briefly.** Each frame the camera's projection is shifted by a sub-pixel *jitter*. The node keeps a
*history* image and blends each new frame into it, using the velocity buffer to find where each pixel was last frame
(reprojection). Over several frames the jittered samples average into a smooth, supersampled-looking image. It
smooths what MSAA cannot: thin geometry smaller than a pixel (lamp posts, palm trunks, window frames) and shading
aliasing inside surfaces.

**Why.** The stage 13 goals: "no shimmering edges or crawling thin geometry (lamp posts, palm trunks, window frames)".
TRAA also gives the screen-space effects a temporal accumulator, and the effects want single-sample depth and normal
buffers, which a multisampled pass would have to resolve first (inference). The plan feared switching between MSAA and TRAA would need a renderer rebuild and a
reload; it does not, because the sample count belongs to the scene pass, not the renderer.

**Alternatives considered.** MSAA everywhere (kept for Low, where no screen-space effects run); FXAA/SMAA-style
post filters (not discussed in the records).

**Trade-offs.** TRAA's failure mode is ghosting: anything whose velocity is wrong smears. That single fact drives
several decisions below (the transparent pass, the velocity of swaying palms and waves, history resets on camera cuts,
and the crowd's previous-frame skinning). The inactive chain's render targets are disposed when the preset changes,
so the unused chain costs no GPU memory (`renderTargetsOf` and `flush`).

**Where.** `createMsaaChain`, `createTraaChain`, `flush` in `postProcessing.ts`; `antialias` in
`src/modules/rendering/quality.ts`.

### Transparent effects drawn after TRAA, from an unjittered camera

**Decision.** The MRT scene pass draws opaque objects only (`scenePass.transparent = false`). A second pass,
`UnjitteredPassNode`, draws only transparent objects, after TRAA, against the scene pass's depth buffer, with the
camera's jitter switched off for its duration. Its colour is composited over the TRAA result using its alpha as
coverage.

**Why.** The stage's anti-goal was "ghosting or smearing on moving cars, people, smoke and fire". Smoke and fire are
transparent, write no depth and have no meaningful velocity, so TRAA would smear them. Drawn after TRAA they get no
accumulation; and because nothing then averages away the jitter, the pass turns the jitter off so they do not shake
(comment on `UnjitteredPassNode`). The flame and flash materials blend additively in colour but leave alpha alone,
because "glow covers nothing" (comment in `src/modules/vehicle/features/fire/fireView.ts`).

**Alternatives considered.** The plan listed writing zero velocity plus a "reactive mask" so TRAA trusts the current
frame for those pixels. The separate pass is simpler and needs nothing from the materials.

**Trade-offs.** *Every* transparent material lands in this pass, not just effects, and a surface drawn there gets no
anti-aliasing, no ambient occlusion and no screen-space reflections. That is why car glass is moved out of it under
TRAA (next decision).

**Where.** `UnjitteredPassNode` and `createTraaChain` in `postProcessing.ts`.

### Car glass is dithered into the scene pass under TRAA

**Decision.** The downloaded cars keep their glass (and, in one model, a few see-through body parts) as alpha-blended
materials. At load, `carModels.ts` collects every transparent material of each model. Whenever the anti-aliasing mode
changes, `postProcessing` notifies its listeners (`onAntialiasChange`) and the app calls
`setCarTransparencyDithered(carModels, mode === 'traa')`. Under TRAA those materials stop blending and use alpha
hashing instead: each pixel is drawn or discarded with a probability equal to its opacity, they write depth, and
transmission is turned off. On Low (MSAA) they blend as authored.

**Why.** Blended glass was drawn in the transparent pass after TRAA, so the windscreen, the part of the car the camera
looks through most, had jagged edges and none of the reflections the documentation promised. Alpha hashing makes a
transparent surface behave like an opaque one for the renderer: it is in the MRT scene pass, so it gets velocity,
TRAA, AO and SSR. The per-pixel noise is exactly what TRAA's accumulation is good at averaging away.

**Alternatives considered.**
- **Making glass opaque and tinted:** reflections and AA for free, but the cabin and the driver could no longer be seen.
- **Alpha hashing on every preset:** under MSAA there is no accumulation to hide the dither, so the glass would look
  like a screen door; Low keeps blending.
- **Writing glass into the velocity target from the transparent pass:** three's transparent pass is not part of the
  MRT, and changing that would mean reaching deeper into the post chain's internals.

**Trade-offs.** Hashed glass can shimmer slightly in motion while TRAA catches up, and the shadow pass hashes it too,
so glass casts a partial shadow. Switching presets recompiles those materials once.

**Where.** `setCarTransparencyDithered` in `src/modules/vehicle/model/carModels.ts`; `onAntialiasChange` in
`src/modules/rendering/postProcessing.ts`; the subscription in `src/app/game.ts`.

### Resetting TRAA history on camera cuts

**Decision.** `post.resetHistory()` reseeds TRAA's history from the current frame. The game calls it whenever the
camera teleports (respawn, car reset), through `cameraCut.snap()` in `game.ts`.

**Why.** After a teleport the history holds a different place; blending it in would smear the old view over the new
one. The reseed copies the current frame into the history (the same thing three does on resize), so the new view
starts sharp instead of fading in from black. An earlier version cleared the history; the final stage 13 review
switched to the copy ("copy-based TRAA reset").

**Where.** `ResettableTRAANode` in `postProcessing.ts`; `cameraCut` in `src/app/game.ts`.

### Ambient occlusion: GTAO on Medium, SSGI on High

**Decision.** Medium uses three's GTAO node at half resolution with temporal filtering and a denoise pass into an 8-bit
single-channel target. High replaces it with SSGI, which provides both an occlusion term and bounced light. Tunables
(`GTAO_*`, `SSGI_*` constants) are exposed in the Render debug folder.

**What they are.** *Ambient occlusion* darkens creases and contact areas (under cars, wall bases, corners) where
ambient light cannot reach. *GTAO* ("ground-truth" AO) estimates it from the depth and normal buffers. *SSGI*
(screen-space global illumination) marches the same buffers to gather light from nearby lit pixels: a sunlit pastel
wall tints the sidewalk next to it.

**Why.** The design's table: AO for contact shadows on Medium, SSGI's bounce light on the top preset. This split is
the plan's; when the presets were lightened after the owner reported stutter (2026-11-27), what went was SSR on Medium
and full-resolution SSR on High. Half resolution and few SSGI slices and steps keep both effects within the stage's GPU
budget (see [04](04-performance.md)).

**Alternatives considered.** No AO on Medium (rejected: contact shadows are the biggest realism win per millisecond);
SSGI on Medium (too heavy for the owner's GPU).

**Trade-offs.** Screen-space AO and GI are noisy and need temporal accumulation and denoising, which can lag on fast
camera moves. See the compositing decision below for how the terms are applied.

**Where.** `createIndirect` in `postProcessing.ts`; `ao` in `quality.ts`.

### Compositing occlusion and bounce without dimming emissive light

**Decision.** The MRT pass writes a `surface` term: `rgb` is the diffuse albedo (albedo × (1 − metalness)) that can
receive bounced light, and `a` is the share of the pixel's light that is emissive. Occlusion multiplies the lit colour
but is scaled by `1 − a`, so emissive light passes through untouched; bounce adds `albedo × GI`. Unlit materials
(`MeshBasicNodeMaterial`, or any material with lights off) write `a = 1` and are never occluded.

**Why.** A hard rule of stage 13: "night look: emissives, lamp pools, neon and headlights keep their strength. AO and
GI never darken emissive light." Neon, lit windows and lamp heads are the night's identity. The unlit check had to be
by type because `MeshBasicNodeMaterial` sets `lights = true` while ignoring lights; a follow-up fix
(`fix: keep basic materials unlit for occlusion and reflections`) caught that.

**Alternatives considered.** The plan suggested writing emissive to its own MRT target and adding it back after AO.
Storing the emissive *share* in the alpha of a target that was needed anyway costs no extra attachment.

**Trade-offs.** The occlusion multiplies the whole non-emissive lit colour, so it darkens direct sunlight in contact
areas too, not only ambient light. That is physically loose but reads well, and it was accepted.

**Where.** `surface`, `isUnlit` and `compose` in `postProcessing.ts`.

### Screen-space reflections on High, steered by fresnel and roughness

**Decision.** High enables three's SSR node at a reduced resolution scale (`ssr` in the preset). Which pixels reflect,
and how blurred, comes from the MRT `reflectivity` pair: `r` is a fresnel-and-gloss weight (zero for unlit materials
and for any material that opts out), `g` is the roughness (the clearcoat roughness for clearcoated paint). SSR is fed
the square root of roughness. Off screen the material's own environment lighting remains.

**What fresnel is.** Every surface reflects more at grazing angles than head on. Schlick's approximation turns the
angle between the normal and the view direction into that rise; the code uses it with the dielectric base
reflectance `DIELECTRIC_F0`, and mixes towards full reflection for metals.

**Why.** The design wanted three looks: "lights on asphalt" at night, car paint, and building glass. A weight of
fresnel × gloss, where gloss falls steeply from `GLOSSY_ROUGHNESS` to `MATTE_ROUGHNESS`, makes paint and glass
reflect clearly and leaves rough surfaces almost alone. The square root is because SSR picks its blur from roughness
squared, which is too sharp for night asphalt; the root keeps lamp streaks soft (comment in `createIndirect`). The
owner's standing rule is that asphalt must never look like a mirror.

**Alternatives considered.** SSR on Medium at half resolution, as first planned; dropped when the presets were
lightened. Water through SSR; rejected, see the water section.

**Trade-offs.** SSR only reflects what is on screen, so reflections cut off at frame edges and behind objects. Only
High pays for it. Blended (transparent) surfaces never reach SSR, since they are not in the MRT pass.

**Where.** `reflectivity` and `createIndirect` in `postProcessing.ts`; the opt-out flag in
`src/shared/render/screenSpaceReflections.ts`.

### Bloom and a colour grade blended by sun elevation

**Decision.** After the composite, bloom (`BLOOM_RADIUS`, `BLOOM_THRESHOLD`) is added with a strength from the
lighting keyframes, zero in full daylight. Then a grade blends three looks by weights computed from the sun's
elevation: *neutral* (identity), *cinematic* (warm tint, more saturation, shadows lifted toward the palette's violet)
and *night* (dark tones pushed blue-violet while bright light stays warm, slightly desaturated). Tone mapping and
exposure come last.

**Why.** The art direction the owner picked from mockups: "real by day, cinematic at the edges". Midday as close to a
photo as possible; dawn and sunset warm and saturated; night deep blue-violet with warm lamps and neon. The spec says
the grade follows **sun elevation, not clock hour**, so dawn and dusk move with the real solar calculation across the
year. The grade is applied in linear HDR before tone mapping so it acts on light, not on display values. The bloom
keyframes reach zero by day since `fix(day): no daytime bloom and a lower noon exposure`; the plan's table had kept a
little bloom at noon.

**Alternatives considered.** A grade keyed to clock hours (rejected by the spec); LUT-based grading (not discussed).

**Trade-offs.** The grade and exposure interact: changing exposure keyframes changes how the grade reads. Bloom is
off on Low, which loses most of the night's glow there.

**Where.** `grade`, `withBloom` and `update` in `postProcessing.ts`; grade weights in `lightingAt`
(`src/modules/environment/lighting.ts`).

### Settings mark the graph dirty; it is rebuilt once per frame

**Decision.** Every setter (`setBloom`, `setAntialias`, `setOcclusion`…) only records the new value and marks what it
invalidates; `flush()` at the start of `render()` rebuilds the composite and output nodes once, resets TRAA history
if needed, and frees the abandoned chain's targets.

**Why.** A preset switch calls several setters in a row; rebuilding the node graph for each would recompile shaders
repeatedly and reset TRAA several times. Recorded in the comment above `flush`.

**Where.** `flush` and `setting` in `postProcessing.ts`.

---

## Sky, sun and the day-night cycle

All of it is in `src/modules/environment/`: `solar.ts` (sun position), `lighting.ts` (the keyframe table) and
`sky.ts` (everything that draws or lights from them).

### A real solar position for Miami

**Decision.** `sunPosition(dayOfYear, localHour)` implements NOAA's low-precision solar algorithm for Miami's
latitude and longitude, with US daylight saving time applied by day of year. It returns the elevation and a world
direction (+X east, −Z north, +Y up). The file imports nothing from three, so throwaway Node scripts can check it.

**Why.** The spec asked for "a real solar-position calculation for Miami's latitude and longitude on a configurable
date". Real sun paths make shadows fall the right way down real streets, and sunrise and sunset shift with the date.
The stage 4–5 plan checked the result against expected peaks at the solstices and sunrise and sunset times.

**Where.** `src/modules/environment/solar.ts`.

### One keyframe table drives the light

**Decision.** `lightingAt(sunElevationDeg)` linearly interpolates a table of keyframes keyed by sun elevation. Each
keyframe holds sun colour and intensity, moon intensity, hemisphere sky and ground colours and intensity, fog colour and
density, exposure, bloom strength, and the sky model's turbidity and rayleigh. The grade weights and `nightFactor` are
smoothsteps over elevation, outside the table.

**Why.** Everything that changes with the time of day changes together and from one place, so it cannot drift out of
step. Elevation rather than hour is the art-direction rule. Colours live in the palette (`src/shared/theme/palette.ts`),
never as literals.

**Trade-offs.** Linear interpolation between keyframes can show "kinks" where a slope changes; the plan checked
continuity with a throwaway script.

**Where.** `KEYFRAMES` and `lightingAt` in `lighting.ts`.

### One directional light for sun and moon

**Decision.** A single `DirectionalLight` is the sun while the sun's intensity is above zero and the moon otherwise:
it then points from roughly opposite the sun, with its elevation clamped to a minimum (`MOON_MIN_ELEVATION_RAD`), in
`palette.moonlight`. The keyframes give both intensities zero between just below and at the horizon, so the swap is
invisible.

**Why.** The spec allowed a "simpler" moon. One light means one set of shadow cascades. The elevation clamp keeps
moon shadows from stretching across the whole city.

**Where.** `moonDirection` and `update` in `sky.ts`.

### Preetham sky dome with a night overlay and stars

**Decision.** The sky is three's `SkyMesh` (the Preetham analytic sky), scaled to sit inside the camera's far plane and
moved with the camera. Its colour node is wrapped: a night gradient from horizon to zenith, plus a sparse star field
from a hash of the view direction, is added in proportion to how far the sun is below the horizon.

**Why.** The Preetham model renders nearly black once the sun sets, and the art direction wants midnight "deep
blue-violet, never pure black". The overlay is analytic, so it costs no texture.

**Where.** `createSkyDome` and `nightOverlayAmount` in `sky.ts`.

### A small, throttled environment map

**Decision.** A private second scene holds another sky dome (no sun disc, no stars). A cube camera captures it into a
small cube target and `PMREMGenerator.fromCubemap` filters it into a hand-allocated target of size `ENV_SIZE`, which
is `scene.environment`. It is re-baked only when the sun has moved more than `ENV_REBAKE_DEGREES` *and* at least
`ENV_REBAKE_MS` have passed, and not at all while it is fully night. `scene.environmentIntensity` is low
(`ENVIRONMENT_INTENSITY`).

**What an environment map is.** A cube image of the surroundings that physically based materials use for reflections
and ambient light. *PMREM* pre-filters it into blur levels so rough surfaces can sample a blurred reflection.

**Why.** The spec: "environment lighting regenerated from the sky at intervals, not every frame". The final stage 13
review made the bake cheaper: `PMREMGenerator`'s own targets never go below 256 px, which cost several milliseconds of
GPU per bake, and the environment is faint, so a tiny cube is enough (comment above `ENV_SIZE`). Keeping the target
object fixed keeps the texture's identity, so materials are not rebuilt per bake. The low intensity is because the raw
Preetham sky is HDR: at full strength its irradiance stacks on the hemisphere light and washes daytime out.

**Trade-offs.** A dim global environment makes glass and water look dull, so those materials put some of it back
themselves (see facades and water). The bake still costs a spike when it runs, which `?bench` sees as worst-frame
time.

**Where.** `createEnvironmentTarget`, `rebakeEnvironment` and `update` in `sky.ts`.

### Hemisphere ambient and exponential fog

**Decision.** A `HemisphereLight` gives the sky-and-ground ambient, and `scene.fogNode` is a density fog
(`densityFogFactor`) whose colour and density come from the keyframes.

**Why.** The spec's "height fog / haze whose color and density follow time of day". Fog also hides the edge of the
world and the far ocean plane, and warms the sunset (the fog keyframes go coral and blush at low sun).

**Where.** `createSky` in `sky.ts`.

---

## Shadows

### Cascaded shadow maps that follow the camera

**Decision.** The directional light uses three's `CSMShadowNode` with three cascades over a bounded distance
(`maxFar`), the "practical" split, a light margin, and fading between cascades. The light and its target follow the
camera. The shadow map size comes from the quality preset (`setShadowMapSize`). Bias is a small constant plus a
per-cascade normal bias of one texel's world size, recomputed every frame.

**What cascades are.** A single shadow map stretched over a whole city is blurry up close. Cascades split the view
distance into ranges, each with its own map: a sharp one near the camera, coarser ones further out.

**Why.** The spec chose "one directional light with cascaded shadow maps"; the counts and distances were left to the
builder and are the stage 4–5 plan's values. The normal bias scales with texel size because a fixed bias is either too
small for the far cascade (acne) or too large for the near one (peter-panning); it was added in a facades fix
(`shadow bias`).

**Where.** `createShadowNode`, `update`, `setShadowMapSize` in `sky.ts`.

### Shadow cascades updated once per frame, manually

**Decision.** Each cascade's `autoUpdate` is turned off and `needsUpdate` set once per frame in `sky.update`.

**Why.** Shadow nodes cache per camera, so the water's planar reflector, which renders the scene from a mirrored
virtual camera, would otherwise re-render every cascade a second time each frame (comment in `update`; commit
`fix(ocean): single shadow pass`).

**Where.** `update` in `sky.ts`.

### Turning shadows off and on rebuilds the node

**Decision.** `setShadows(true)` creates a fresh `CSMShadowNode`.

**Why.** Disabling shadows disposes the CSM node inside the light's shadow pipeline, so re-enabling needs a new one
(comment in `setShadows`). This was a review-focus item in stage 4–5: runtime toggles must not throw or leave stale
targets.

**Where.** `setShadows` in `sky.ts`.

### Who casts and who does not

**Decision.** Buildings, cars, lamp posts, palms, building details, props and pedestrians cast shadows; ground layers,
markings and the seabed only receive. Balcony railings never cast. Only the sun/moon light has shadows: street lights,
headlight beams and fire lights cast none. Car levels of detail are never chosen by a shadow camera.

**Why.** Shadow passes redraw every caster per cascade, so each caster is a real cost; the presets turn palm, detail
and prop shadows off on Low (see [04](04-performance.md)). Railings are drawn with a procedural mask (below), which
would cast a solid slab, so they were made non-casting (`fix: masked non-shadow balcony railings`). For car LODs,
shadow cameras sit far back along the light, so letting them choose a level would cast the far level's shadow onto
the near one (comment in `vehicleView.ts`). Point and spot light shadows are expensive (six faces per point light) and
were never in scope.

**Where.** `castShadow` flags in `src/modules/city/city.ts`, the `features/*View.ts` files,
`src/modules/vehicle/model/vehicleView.ts`.

---

## Night lighting

### Fake light pools, a few real lights

**Decision.** Light on the ground from street lamps is painted, not lit: a city-wide 8-bit texture (`POOL_TEXEL_METERS`
per texel, falloff over `POOL_RADIUS`) holds every lamp's pool, and the ground and marking materials add it as
emissive light scaled by `nightFactor`. Only the `LIGHT_COUNT` lamps nearest the viewer, re-chosen every
`RESELECT_MS`, get a real `PointLight`, to light cars, people and walls.

**Why.** The spec: "thousands of real lights are not affordable. Streetlamp heads are emissive instances; their light
on the ground is faked with light pools in the ground and road shader. Only the car's headlights, tail lights, and a
small pool of the nearest streetlights (about 8–16) are real lights." Forward-lit materials pay per light per pixel,
so the count must stay small.

**Trade-offs.** The baked pools light only the ground; a car parked under a far lamp is not lit by it. The pools are
the same everywhere regardless of what stands under them.

**Where.** `src/modules/city/model/lampPool.ts`, `lampPoolLight` in
`src/modules/city/features/surfaces/groundMaterial.ts`, `src/modules/city/features/streetLights/streetLights.ts`.

### Broken lamp posts go dark, and their pool with them

**Decision.** The pool texture keeps an unclamped 16-bit sum per texel beside the clamped 8-bit data, so a broken lamp
can subtract its contribution exactly where pools overlap. A broken post also drops out of the real-light selection
(`standing`), and its head is hidden.

**Why.** Breakable lamp posts arrived in the stage 10b feel pass; a pool that stayed lit under a fallen post would
look wrong at night. Recorded in the comment in `lampPool.ts`.

**Where.** `createLampPool` (`setLit`) in `lampPool.ts`; `createLampPosts` in
`src/modules/city/features/breakLampPosts/lampPosts.ts`.

### Emissive lamp heads, neon, windows and car lamps

**Decision.** Lamp heads are a lit material with an emissive term of `palette.lampLight` that rises with
`nightFactor` from a faint daytime glow. Ocean Drive's neon strips use an unlit `MeshBasicNodeMaterial` (vertex colour
× a day-to-night gain). Car head and tail lamps are small emissive boxes whose strength follows `nightFactor` and the
brake input; only the player's car also has two `SpotLight` beams. Traffic cars have lamps but no beams.

**Why.** The night should read through emissive surfaces and bloom, not through many real lights. Neon is unlit
because it is a light source and should not be shaded or occluded. Beams on traffic would multiply real lights by the
traffic count. All the emissive strengths were tuned by eye far below the plan's numbers, because night exposure is
high and bloom is on.

**Where.** `createLitHeadMaterial` in `lampPosts.ts`, `createNeonMaterial` in `city.ts`,
`src/modules/vehicle/features/lights/vehicleLights.ts`.

---

## Surfaces: ground, roads, markings

### World-space projection, because the city has no UVs

**Decision.** Every city surface texture is projected from world position: horizontal faces sample by `xz`, walls by
"distance along the wall" and height. Normal maps are decoded and turned into a world-space normal, then converted to
view space for `normalNode`; they apply only to faces that are nearly flat (`FLAT_NORMAL_START`–`FLAT_NORMAL_END`), so
kerb sides keep their geometric normal.

**Why.** The city geometry is generated from OpenStreetMap and has no UV coordinates (see
[02](02-city-data-pipeline.md)). The real-scenery spec fixed the approach: "Textures are projected in world space:
planar for ground, and box or triplanar projection for facades."

**Trade-offs.** Projection stretches on sloped faces (rare in flat South Beach) and needs anti-tiling, because a
world-space texture repeats on a perfect grid.

**Where.** `planar`, `upNormal`, `createGroundMaterial` in `groundMaterial.ts`.

### Scanned CC0 textures with anti-tiling

**Decision.** Concrete, grass and sand use scanned CC0 sets (albedo, normal, and an `orm` map packing ambient occlusion
in R and roughness in G), loaded as 1K WebP with mipmaps. To hide repetition, most surfaces blend a second sample of
the same texture, scaled, rotated and offset, by a world-space noise mask; all surfaces add low-frequency tone and
roughness noise. Sidewalk concrete is laid as slabs: each `jointMeters` cell gets a random texture offset and tone,
and dark joint lines that fade out at distance.

**Why.** The stage 14 spec's anti-goal: "visible tiling: obvious repeating patterns on roads, walls or sand at driving
height". It required at least one of: low-frequency noise, a second scale, rotated sampling. Packing roughness with AO
saves a texture per set (spec: "pack roughness with other single-channel maps"). The slab sampling uses explicit
gradients (`grad`) from the continuous UV so the per-cell offsets do not create mip seams at joints; the joint lines
fade with `fwidth` because thin lines alias into moiré at distance (inference from the code).

**Alternatives considered.** Stochastic (hex-tiling) sampling, allowed by the spec; the cheaper two-sample blend was
enough. KTX2 compressed textures were allowed only if they added no new toolchain dependency; WebP was chosen.

**Trade-offs.** Two samples per map doubles texture fetches for those surfaces. 1K maps are soft up close.

**Where.** `antiTiledSample`, `panelSample`, `SURFACES` in `groundMaterial.ts`; `sceneryAssets.ts`;
`public/assets/ASSETS.md`.

### Smooth near-black asphalt that never turns into a mirror

**Decision.** Roads have no albedo texture: a constant dark `ASPHALT_ALBEDO` and roughness, plus only a scanned
fine-aggregate normal map. That normal map is *high-passed*: a second, heavily mip-biased sample is subtracted, leaving
only the grain. At night roughness is scaled by `ASPHALT_NIGHT_ROUGHNESS_SCALE`, and everything is clamped above
`MIN_ROUGHNESS`.

**Why.** Stage 14 first shipped a scanned asphalt set (albedo, normal, ORM) plus a patch texture; within the same stage
they were removed in favour of "smooth black asphalt", keeping only the normal map. Why the scanned albedo was dropped
is not recorded beyond that commit title. The high-pass is because the map's faint tile-scale tilt read as metre-sized dunes under grazing headlights (comment on
`highPassed`; commit `fix: end-of-stage tuning — high-passed asphalt normal`). The night gloss gives the "lights on
asphalt" look the spec asked for without rain, but the owner set a hard limit: asphalt must never look like a mirror.
The clamp, the modest night scale and SSR's steep gloss curve all enforce it.

**Trade-offs.** Without albedo variation, roads rely on markings, wheel tracks and patches for interest.

**Where.** `asphaltNormal`, `highPassed` and the asphalt branch of `createGroundMaterial` in `groundMaterial.ts`.

### One material per surface class, chosen by vertex colour

**Decision.** The build colours ground triangles by land class. At load, each triangle is assigned to the nearest
palette surface (`groundSurfaceOf`), the index buffer is reordered into one geometry group per surface, and the tile
mesh gets an array of materials. Roads get a separate asphalt material that also reads a per-vertex `wheelTracks`
attribute.

**Why.** It reuses the vertex colours the pipeline already wrote instead of adding a new attribute, and gives each
surface its own simple shader instead of one shader branching on every pixel. Wheel tracks: the build writes each
road vertex's lateral position, lane width and a presence weight, and the material darkens and smooths two tyre bands
per lane plus an oil streak in the middle, with noise breaking it up.

**Trade-offs.** One draw call per surface group per tile.

**Where.** `toGroundGeometry`, `toRoadGeometry` in `city.ts`; `wheelTrackMask` in `groundMaterial.ts`.

### Beach sand along the shore field

**Decision.** The sand material reads the shore distance field (metres to the coastline, see
[02](02-city-data-pipeline.md)) and blends dry sand, foot-trodden sand and wet sand toward the waterline, flattens the
normal and lowers roughness in the wettest band, and draws a seaweed wrack line from layered noise just above the wet
band. The line wobbles with noise so it never follows the field's grid.

**Why.** The stage 14 brief from the owner asked for a photographic beach: "scanned dry sand, smooth wet sand near the
waterline, and a dark wet band that follows the swash. A wrack line of seaweed and debris along the high-tide mark…
foot-trodden patches." Driving everything from the same field the water uses keeps sand and sea in agreement.

**Where.** `beachSample` in `groundMaterial.ts`; `src/modules/city/features/surfaces/shoreField.ts`.

### Worn road markings as decal geometry

**Decision.** Markings are their own thin geometry from the city build, drawn with `createMarkingMaterial`: paint
colour from vertex colour, worn through by layered noise (alpha-tested, so bare patches show asphalt), slightly less
rough than asphalt, the asphalt's own relief normal at reduced strength, and polygon offset to sit on the road
without z-fighting. They receive lamp-pool light, boosted where paint covers.

**Why.** The real-scenery spec: worn painted lines "slightly less rough than asphalt, but never glossy", bound with a
depth bias "so they never z-fight", that "never glow". Sharing the asphalt normal makes paint read as painted *on* the
road. The pool boost is because pale paint reflects more of the lamp light than black asphalt (`POOL_PAINT_GAIN`;
`fix: final review — lamp-pool light on worn paint`).

**Alternatives considered.** A per-tile marking mask sampled by the road shader (the spec allowed it); geometry keeps
lines sharp at any distance and costs one draw call per tile.

**Where.** `src/modules/city/features/surfaces/markingMaterial.ts`.

---

## Facades and building details

### One procedural facade shader on generated buildings

**Decision.** Every building in a tile is one merged mesh with one material, `createFacadeMaterial`. Per-vertex data
from the build (`facade`: seed, style, distance along the wall, wall length; `facadeTop`: roof height) lets the shader
centre a window grid on each wall and paint frames, sills, shutters, deco eyebrows, speed lines, fins, plinths, tower
mullions and spandrels, parapet caps and ground grime, all as antialiased masks. Walls and roofs are textured with
scanned plaster, concrete or gravel, tinted by the building's palette colour.

**Why.** Buildings stay generated from OSM footprints, because downloaded building models cannot match real footprints
(owner decision). The spec chose "one TSL material for buildings, procedurally drawing floors, windows, frames and
materials from world position and the building seed". Per-wall data was added in stage 7 so windows fit each wall
instead of a world grid (no slivers on short walls, no rows cut by the roofline). Textures arrived in stage 14 to
replace flat vertex colour. Every mask edge uses `fwidth`-based smoothstep, and fine details (frames, sills) fade out
where a window cell gets smaller than a few pixels (`distant`), which avoids shimmering at distance.

**Trade-offs.** It is the heaviest shader in the scene; stage 7 constrained it to "no texture fetches and no loops",
a rule stage 14 relaxed for the surface textures. Zero-thickness parapets and painted ledges are flat up close,
which is what the mesh details below address.

**Where.** `src/modules/city/features/surfaces/facadeMaterial.ts`.

### A lived-in window schedule

**Decision.** Each window hashes `(seed, floor, column)` into four numbers that decide whether it can light, when it
turns on in the evening and off after midnight, whether it also lights early in the morning, and its colour (warm, or
cool on some tower windows). Deco shopfronts have their own evening schedule. Schedules that pass midnight are tested
against both `gameHour` and `gameHour + 24`. Glass glows a little by day (`DAYTIME_GLOW`).

**Why.** The spec: "each window turns on and off at a randomized time so the city looks lived-in". Hash-based
schedules cost no data and are stable from frame to frame. The midnight wrap was a stage 4–5 review item (no flash at
00:00).

**Where.** `litBetween`, the `evening`/`morning`/`glow` nodes in `facadeMaterial.ts`.

### Window glass that reflects by day

**Decision.** Glass pixels get low roughness and a metalness that is higher by day than at night, and the facade
material overrides `setupEnvironment` to multiply the scene's environment by `WINDOW_ENVIRONMENT_GAIN` on glass.

**Why.** The spec: "windows are reflective by day and emissive at night". The global environment is dimmed so matte
walls do not wash out; glass needs it back to read as reflective (comment on `FacadeMaterial`). Metalness is a cheap way
to make the environment reflection dominate the albedo. On High, SSR adds on-screen reflections too.

**Where.** `FacadeMaterial`, `GLASS_*` constants in `facadeMaterial.ts`.

### Building details as instanced meshes, in step with the shader

**Decision.** The build places awnings, balconies, deco eyebrows and parapet fins on street-facing walls (see
[02](02-city-data-pipeline.md)). At runtime, placements are batched per tile, kind and width (rounded to
`widthStep`); each batch is one `InstancedMesh` of a code-built template, stretched along X to the exact width. A
flag in the facade attribute (`MESH_DETAILS_FLAG`) tells the shader that this wall has mesh details, so it stops
painting its own eyebrows, balconies and fins there. Balcony railings are flat panels whose rails and posts are cut by
a procedural `maskNode`, sharing the balcony's instance matrices.

**Why.** Painted ledges are flat; real geometry casts real shadows and reads as depth from the chase camera. The
owner approved code-modelled details in stage 14. Batching by rounded width means few templates and few draw calls.
Railings as masked panels avoid modelling and drawing many thin cylinders.

**Trade-offs.** Width rounding plus stretching distorts the template slightly (bevels and stripe counts). The
masked railings cannot cast shadows correctly, so they do not cast.

**Where.** `src/modules/city/features/details/` (`detailView.ts`, `detailGeometry.ts`, `config.ts`).

---

## Palms and props

### Downloaded palms, instanced, swaying in a vertex shader

**Decision.** Palms are coconut palms from a Sketchfab pack, re-cut in headless Blender into one model per palm with a
decimated copy (see [09](09-asset-pipeline.md)). Each placement picks a model, yaw, slight tilt and scale from a hash
of its position. They are instanced per model and per level (near, far), with trunk and leaves sharing instance
matrices. Wind is a `positionNode` offset: a per-vertex `palmWind` attribute (bend weight growing with height squared,
flutter weight growing with reach from the trunk, a per-frond phase) times layered sines of time, phased per instance
along the wind direction so gusts travel across the city. Leaves are alpha-tested and double-sided; a small per-instance
tint varies the green.

**Why.** Stage 14 first built palms in code (coconut and royal shapes) as the spec asked; the later Sketchfab
scenery stage replaced them with scanned-look models, under the owner's realism-first priority (the commit records the
swap, not a critique of the coded palms). A royal palm model
was considered and dropped because its leaflets were modelled geometry with an unaffordable triangle count (recorded
in conversation). Alpha test rather than blending keeps leaves in the opaque MRT pass, where they get TRAA, AO and
shadows (spec: "fronds use alpha test, not blending").

**Trade-offs.** Alpha-tested leaves alias at distance without TRAA, which is one reason Low looks rougher.

**Where.** `src/modules/city/features/palms/` (`palmView.ts`, `palmMaterial.ts`, `config.ts`).

### Replaying the wind at the previous frame's time for TRAA

**Decision.** `SwayingMaterial` overrides `setupPosition`: when the renderer is building the velocity output, it adds
the wind offset evaluated at `time − deltaTime` to `positionPrevious`.

**Why.** This is the key TRAA trick in the codebase. The velocity MRT compares each vertex's current position with
`positionPrevious`, which three only moves by the previous instance matrix (or bone matrices for skinned meshes).
Anything a material adds in `positionNode` is invisible to it, so TRAA would see a swaying frond as standing still,
reject its history as a mismatch or smear it. Replaying the same offset at the previous frame's time gives the correct
motion vector (comment above `SwayingMaterial`). The stage 14 anti-goal was "TRAA trails on swaying palms".

The same pattern recurs: the water material replays its waves at `time − deltaTime`; the seabed sets
`positionPrevious` to its current position because its vertices slide over a static surface; and the crowd material
skins `positionPrevious` with the previous frame's bone texture ([08](08-pedestrians.md)).

**Where.** `SwayingMaterial` in `palmMaterial.ts`; `WaterMaterial` in `waterMaterial.ts`; `StaticSurfaceMaterial`
in `seabed.ts`; `CrowdMaterial` in `src/modules/pedestrians/features/view/crowdMaterial.ts`.

### Hydrants, benches and trash cans

**Decision.** Props are Sketchfab models (one mesh per material) placed by the city build; the runtime makes one
`InstancedMesh` per tile, kind and material, sharing instance matrices across a model's parts. Trash cans are derived
at load: a hash of each bench's position decides whether one stands just past its end.

**Why.** The real-scenery spec planned Poly Haven or code-modelled props; the Sketchfab scenery stage swapped them for
better models once CC-BY downloads were allowed. Deriving trash cans from benches avoided a new placement pass in the
build. Props keep their downloaded standard materials, so they take the MRT path untouched.

**Where.** `src/modules/city/features/props/propsView.ts`, `config.ts`; `src/modules/city/model/sceneryModels.ts`.

---

## Water and seabed

### A custom TSL ocean instead of three's water object

**Decision.** The sea is a `MeshStandardNodeMaterial` subclass (`WaterMaterial`) built entirely in TSL from the shore
distance field and the clock. Its colour comes from depth and optics: the water's depth over the beach profile, a
refracted path length, Beer–Lambert extinction (`EXTINCTION` per channel) toward a depth-tinted in-scatter colour, and,
in the shallows, the wet-sand seabed with caustics seen *through* the water. Fresnel blends a planar reflection,
distorted by the surface normal. Near the shore, foam forms from a breaking-wave bore and a swash edge, broken up by
noise.

**Why.** Stage 6 rejected three's `WaterMesh` because it needs a normal-map asset the repo did not have; a custom
material could also read the shore field for shallows and foam (inference). Stage 14's owner brief asked for photographic water: turquoise shallows over a
visible seabed with caustics, waves that break with foam lines, a swash running up the sand, sun glitter, glow on
crests. Doing it in one material keeps every effect consistent with the field and the clock.

**Trade-offs.** It is a large shader. The expensive branches (shore foam, seabed visibility) are wrapped in TSL `If`
blocks so open water skips them.

**Where.** `src/modules/city/features/surfaces/waterMaterial.ts`.

### Displaced waves on a mesh that follows the camera

**Decision.** The water mesh is a grid centred on the camera, snapped to the grid step (`followOrigin`), with vertices
packed densely near the centre and sparsely toward the edge (a cubic spacing), plus four far corners that extend a flat
plane to the ocean margin. Gerstner swell, a shoaling surf wave and the swash are displaced in `positionNode`. Swell
bands fade out with camera distance by wavelength; everything fades at the grid's edge. The seabed uses the same
following grid. The grid resolution is a preset value (`waterCells`, `seabedCells`).

**What Gerstner waves are.** Sine waves that also move vertices *horizontally* toward crests, which sharpens crests and
flattens troughs like real water.

**Why.** Detail is only needed near the viewer. Snapping the grid origin to its own step keeps vertices from sliding
across the waves as the camera moves, which would make the surface shimmer (inference). The spec kept the visual
amplitude small because buoyancy and swimming use a flat `WATER_LEVEL` ([05](05-vehicle.md), [06](06-player.md)).

**Trade-offs.** The mesh is never frustum-culled (it always surrounds the camera). Physics and visuals disagree by the
small wave amplitude.

**Where.** `createSurface`, `createGeometry`, `swell`, `surf`, `swash` in `waterMaterial.ts`; `followGrid`,
`followOrigin`, `beachHeight`, `caustics` in `seabed.ts`.

### A planar reflector, excluded from SSR

**Decision.** The water reflects through three's `reflector()` (a second render of the scene from a mirrored camera)
at a preset resolution scale, added as emissive light weighted by fresnel, capped and dimmed by day. With reflections
off (Low), the material instead boosts its environment lighting (`SKY_DAY_GAIN`, `SKY_NIGHT_GAIN`) so the sea still
shows the sky. The material is flagged out of SSR.

**Why.** The spec wanted the ocean "reflecting the sky and city", and at night lit windows and lamps reflecting in the
bay. A planar reflector is exact for a flat surface and sees off-screen objects, which SSR cannot. Stage 13 kept it and
excluded the water from SSR ("water keeps its own planar reflection") so the two never double up. The environment boost
came from `fix(ocean): … sky-lit water without reflections`.

**Trade-offs.** The reflector renders the scene a second time: the single biggest optional cost, which is why its
resolution is a preset setting and Low turns it off. It is also why shadow cascades are updated manually.

**Where.** `createWater`, `applyReflections` in `waterMaterial.ts`; `excludeFromScreenSpaceReflections` in
`src/shared/render/screenSpaceReflections.ts`.

---

## Car materials

### Clearcoat paint and dark glass come from the asset pipeline

**Decision.** The car's look is set when the downloaded model is re-cut in Blender: the body is merged onto one
material named `paint` with metallic, roughness and a full-strength clearcoat with very low coat roughness; it exports
through glTF's `KHR_materials_clearcoat` extension, so three loads it as a physical material. Traffic cars clone that
material and change only its colour. Lower levels of detail swap to a handful of flat merged materials, including a
dark, low-roughness `glass_lod`. A wrecked car swaps paint for a rough, dark, double-sided material.

**Why.** Stage 13 asked for "car paint gets a clearcoat" (a second, glossy specular layer over the base, like real
lacquer) and "car windows: dark glass, low roughness". When the Sketchfab cars replaced the box car, those properties
moved into `tools/cars/prepare_car.py` so every model gets the same paint. The SSR weight uses the *clearcoat*
roughness for coated materials (`isCoated`), so paint reflects as glossy even though its base layer is not.

**Trade-offs.** The cars' glass materials are authored as alpha-blended; under TRAA they are dithered into the scene
pass so they get SSR (see above), and on Low they blend and get none.

**Where.** `tools/cars/prepare_car.py` (the `paint` setup and `lod_material`); `createVehicleView` in
`src/modules/vehicle/model/vehicleView.ts`; [09 · Asset pipeline](09-asset-pipeline.md).
