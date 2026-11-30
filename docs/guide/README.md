# Miami Drive — technical guide

This guide explains how the game works and, above all, **why it was built the way it was**. Miami Drive is a study
project, so every chapter records the decisions behind its part of the game: what was chosen, the reasoning, the
alternatives that were weighed and rejected, and what each choice costs.

## How to read it

Each chapter opens with a short tour of how its area works, then lists its decisions in the same shape:

- **Decision** — what the code does.
- **Why** — the reason, as recorded in the design documents, commits or conversations with the owner. Where no reason
  was recorded, the chapter says so or marks its explanation as an inference.
- **Alternatives considered** — what else was possible and why it lost.
- **Trade-offs** — what the choice costs or makes harder.
- **Where** — the files to read next.

The chapters describe the code as it is now. The design specs and plans in `docs/superpowers/` are the historical
record each stage was built from; they explain the thinking at the time, but parts of them were later replaced.
Values that are tuned often are not copied into the guide; it names the config or constant that holds them instead.

## Chapters

| # | Chapter | Read it to learn |
|---|---|---|
| 01 | [Foundations](01-foundations.md) | The stack, how the app is composed, the fixed-step game loop with interpolation, the shared kernel, input, HUD and the debug panel |
| 02 | [City data pipeline](02-city-data-pipeline.md) | How OpenStreetMap becomes South Beach: projection, tiles, buildings, coastline, lane and walkway graphs, markings, colliders |
| 03 | [Rendering](03-rendering.md) | WebGPU and TSL, the post-processing chain, sky and day-night lighting, shadows, materials, and the city's visual features |
| 04 | [Performance](04-performance.md) | Quality presets, measuring with the GPU timer and `?bench`, instancing and levels of detail, budgets for modest hardware |
| 05 | [Vehicle](05-vehicle.md) | The simulated car on Rapier: tyres, suspension, drivetrain, assists, damage and fire, water, lights and the chase camera |
| 06 | [Player](06-player.md) | The on-foot character controller, swimming and climbing, health and death, entering and leaving cars, the animation system |
| 07 | [Traffic](07-traffic.md) | AI drivers on the lane graph: steering, speed control, signals, perception, spawning, taking cars |
| 08 | [Pedestrians](08-pedestrians.md) | Walking, crossing, fleeing, knockdown and getting up, health, and drawing a crowd with instanced skinning |
| 09 | [Asset pipeline](09-asset-pipeline.md) | Preparing downloaded cars, the player, scenery and pedestrians in headless Blender; formats, retargeting and licences |
| 10 | [Workflow and history](10-workflow-and-history.md) | How the work was organised, the quality rules, the product decisions, and a timeline of the stages |

## Other documents

- [`README.md`](../../README.md) — running the game, controls, and a summary of each system.
- [`docs/architecture.md`](../architecture.md) — the module layout and the dependency rules `npm run check` enforces.
- [`public/assets/ASSETS.md`](../../public/assets/ASSETS.md) — every third-party asset with its source and licence.
- `docs/superpowers/specs/` and `docs/superpowers/plans/` — the design and plan each stage was built from.

## Suggested reading order

If you are new to game programming, read 01 first: the fixed timestep and interpolation it explains are assumed
everywhere else. Then 05 (the car is the oldest and most self-contained system), 02, and 03. Chapters 06–08 build on
the car and the city; 04 and 09 are best read once you know what is being drawn and loaded. Chapter 10 can be read at
any point.
