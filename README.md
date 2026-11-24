# Miami Drive

A browser driving game built with three.js (WebGPU) and Rapier physics.

`npm install`, then `npm run dev` to play and `npm run check` for typecheck and build.

The game drives through South Beach, Miami, built from an OpenStreetMap snapshot (© OpenStreetMap contributors).
`npm run city:build` turns the committed snapshot into `public/city/` (it runs before `dev` and `build`), and
`npm run city:fetch` refreshes the snapshot from Overpass. Add `?pista` to the URL for the test track.

## Controls

Keyboard and mouse:

- W or ↑: throttle
- S or ↓: brake; hold at a stop to reverse
- A/D or ←/→: steer
- Space: handbrake
- R: reset the car upright (in the city, onto the nearest road)
- Mouse drag: orbit the camera
- ` (backquote): debug panel

Gamepad:

- RT: throttle
- LT: brake
- Left stick: steer
- Right stick: orbit the camera
- B: handbrake
- Y: reset

## Performance

The Render folder's `Qualidade` select switches between three presets, Baixa, Média (the default) and
Alta. Each sets the pixel-ratio cap, the shadow map size, bloom, and the water reflections with their
resolution; the presets live in `src/render/quality.ts`. Baixa turns bloom and reflections off for weaker
GPUs, and Alta raises everything for machines with headroom. It applies at once and is remembered in
`localStorage` across reloads. The individual Shadows, Shadow map, Bloom and Water reflections toggles
still work on top of the active preset.

The debug panel's Render folder shows `GPU time`: the GPU span of one frame, measured with WebGPU
timestamp queries from just before the frame's first GPU work (sky and environment bakes) to the end of
post-processing. It reads `-` when the browser or adapter lacks the `timestamp-query` feature. Input and
physics run before the span opens, but CPU time spent encoding the passes inside it still counts, so it is
an upper bound on GPU work rather than an exact figure.

Add `?bench` to the URL for the benchmark drive. It fixes the clock at 21:00, waits 3 s for shaders and
environment bakes, then moves the car at 54 km/h along a loop up Ocean Drive and back down Collins Avenue,
without stepping physics and ignoring player input. The run lasts the loop's length at that speed, capped
at 180 s, so in practice it covers Ocean Drive and the first stretch of Collins. At the end an overlay and a
`console.table` give the average, 95th-percentile and worst frame time in ms for the CPU (the interval
between frames) and the GPU (one reading per resolved frame), plus the frame count and the quality settings
in use. Compare runs at the same window size and display refresh rate. A CPU average pinned at the refresh
interval means the frame is vsync-bound; a GPU span close to it means the frame budget is nearly spent, and
one well below it leaves room for heavier settings. The benchmark needs the city, so `?bench` with `?pista`
only shows a notice.
