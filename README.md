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
