# Realistic Rendering — Short Design

This is stage 13 and the first visual stage. The owner's direction (2026-11-27): realism is now the top priority, "even with ray tracing or something like it". The owner handed the how to me, so every choice below is my call.

## Intent

The image should read as a photograph of South Beach at every hour. Today the lighting has no contact shadows, no bounced light, no reflections beyond the water, and edges shimmer. Fixing light and image quality improves every existing object at once, before any new model arrives.

## Goals

- **Temporal anti-aliasing (TRAA):** no shimmering edges or crawling thin geometry (lamp posts, palm trunks, window frames).
- **Ambient occlusion:** contact darkening under cars, at wall bases, in corners and between buildings.
- **Screen-space global illumination (SSGI):** light bouncing between surfaces, such as a sunlit pastel wall tinting the sidewalk, on the top preset.
- **Screen-space reflections (SSR):** ray-marched reflections on glossy surfaces:
  - the night "lights on asphalt" look;
  - car paint;
  - building glass.
- **Physical materials:**
  - car paint gets a clearcoat;
  - windows read as glass by day;
  - asphalt roughness varies, glossier at night as the art direction asks.

## Non-goals

These are out of scope for this stage:
- new models or downloaded textures (stage 14 and later, after the owner approves the downloads);
- weather;
- hardware ray tracing: no shipped browser exposes it, and WebGPU's ray-query proposals are still open;
- world-space ray tracing: the next stage is a software ray tracing spike in TSL compute (a city BVH traced for reflections first), built on this stage's MRT, TRAA and temporal denoise;
- path tracing;
- changes to the colour grade or exposure curve beyond what the new light needs.

## Anti-goals

The stage fails if any of these happens:
- ghosting or smearing on moving cars, people, smoke and fire;
- the frame rate drops below the budget;
- night loses its look.

## Approaches

1. **Screen-space ray tracing with three's TSL display nodes (chosen).**
   - The nodes are `TRAANode`, `GTAONode`, `SSGINode` and `SSRNode`, which ship with the three version in use.
   - They are fed by one multiple-render-target scene pass carrying colour, depth, normals, velocity and metalness/roughness.
   - This gives real per-pixel ray marching in the browser today.
2. **Path tracing** (three-gpu-pathtracer). Rejected:
   - it is WebGL and offline-oriented;
   - it needs many samples per frame;
   - it cannot run a dynamic city in real time.
3. **Baked lighting.** Rejected: the 24-hour day cycle and moving cars make baked light wrong most of the time.

## Decided

**Pipeline:** the post pipeline renders one MRT scene pass. TRAA replaces hardware MSAA on Média and Alta, and Baixa keeps MSAA with no screen-space effects.

**Effects by preset:**

| Preset | Ambient occlusion | Global illumination | Reflections |
|---|---|---|---|
| Baixa | none | none | none |
| Média | GTAO | none | none |
| Alta | from SSGI | SSGI | SSR at reduced resolution |

The presets were lightened after the owner reported stutter on their hardware (2026-11-27).

**Compositing:**
- AO and GI leave emissive surfaces alone (neon, lit windows, lamp heads), so they keep their punch.
- SSR blends by surface roughness and fresnel, and falls back to the environment map off-screen.

**Effects that escape TRAA:**
- Transparent effects (smoke, fire and the explosion flash) are drawn so TRAA cannot smear them.
- The water keeps its own planar reflection and is excluded from SSR.

**Controls:** every effect has a toggle and tunables in the Render debug folder on top of the preset, like bloom today.

**Budget, `?bench` GPU average on the owner's machine:**
- Média ≤ 14 ms (today 6.3 ms).
- Alta ≤ 33 ms: the owner accepts 30 FPS on the top preset (2026-11-27).
- Baixa unchanged.

## Left to the builder

- Effect parameters, resolution scales, denoising, and how each node's output feeds the next.
- These are tuned by eye at 06:30, 12:00, 19:00 and 00:00, and by `?bench`.
