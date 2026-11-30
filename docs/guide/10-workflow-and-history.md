# 10 · Workflow and history

How the project was built, the process rules that shaped the code, and the order in which the game came together.
The other chapters explain *what* each part does and *why*; this one explains the working method behind them and
gives a timeline you can use to find the design documents for any part of the game.

## How the work is organised

The game was built in **stages**. Each stage is one capability the game did not have before ("a drivable car on a
test track", "the South Beach city", "traffic"…), small enough to finish, check in the browser and merge in a day or
two, and big enough to change how the game feels.

```mermaid
flowchart LR
  A[Owner picks the next stage] --> B[Design spec]
  B --> C[Implementation plan]
  C --> D[Feature branch]
  D --> E[Tasks: implement, typecheck/build,<br/>per-task review]
  E --> F[End of stage: browser check,<br/>?bench, whole-branch review]
  F --> G[Report to the owner]
  G -->|"owner says yes"| H[Merge to main]
```

### Design spec before code

**Decision.** Larger stages start with a written design agreed with the owner before
any code is written.

**Why.** A game has many decisions nobody states up front: should a knocked-down pedestrian ragdoll, stay down, or get
up? Should a car in the sea float, sink, or simply be blocked? Writing the design forces those questions to be asked
and answered once, by the person who owns the game, instead of being guessed in code and argued about afterwards.
The specs also record the alternatives that were weighed, which is where much of this guide's "why" comes from.

**Alternatives considered.** Building straight from a one-line request. That was used for small, obvious changes
(the feel pass, the asset swaps in the later stages), where the design would only restate the request.

**Trade-offs.** A spec costs a round of conversation before anything visible happens. Specs also go stale: the code
moved on after several of them (the realistic cars, player and pedestrians replaced code-modelled ones). Read a spec
for the reasoning at the time; read the code for what exists now.

### Implementation plans

**Decision.** Each stage's spec is turned into a plan: ordered tasks, each naming the
files it touches, the interfaces it produces for later tasks, and how it is verified.

**Why.** Several stages were executed by fresh sub-agents, one per task, with a reviewer checking each task before the
next began. A sub-agent knows only its brief, so the plan has to carry every decision the spec made — exact names,
values and file locations. The plan is also the ledger that lets interrupted work resume without redoing finished
tasks.

**Trade-offs.** Plans are long and partly duplicate the code once it exists. Like specs, they are a historical record,
not a description of the current code, which is why both were taken out of the repository when it was published and
their reasoning moved into this guide.

### Feature branches, merged on the owner's word

**Decision.** Every stage lives on its own branch (`feat/…`, `refactor/…`, `docs/…`) and is merged to `main` only
after the owner has seen the end-of-stage report and said yes. Merges are fast-forward when the branch sits on top of
`main`.

**Why.** `main` always holds a game the owner has accepted. A stage that turns out wrong can be abandoned without
touching `main`, and stacked branches (the car-boarding and scenery branches, for instance) let two related stages be
reviewed together.

### Commit messages

Commits use conventional prefixes (`feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `tune:`), describe the behaviour
change rather than the edit, and often carry the reason in the body. `git log -- <path>` is therefore a good way to
learn why a file looks the way it does. Commits carry no AI or tool attribution, by the owner's rule.

## Quality rules that shaped the code

### No automated tests

**Decision.** The project has no unit or integration test suite. The quality gate is `npm run check`: the TypeScript
typecheck, the dependency rules, and a production build. Behaviour is checked by playing the game at the end of each
stage and, for performance, by the `?bench` benchmark drive ([04-performance.md](04-performance.md)).

**Why.** The owner's decision on the first day (commit "drop automated tests per owner decision"): they want the
repository to hold the game's source only. In a game most of what can go wrong is visual or about feel — a car that
slides, a shadow that flickers, a pedestrian that floats — and those are judged by looking, not asserted.

**Alternatives considered.** The first plan included tests for the tyre model and the fixed stepper; they were removed
with the decision above.

**Trade-offs.** Regressions in logic are caught later, by playing. The project compensates with a strict compiler
(see [01-foundations.md](01-foundations.md)), small focused modules, enforced dependency rules, and a review step at
the end of every stage. If you extend this project as a learning exercise, pure functions such as the tyre model, the
lane-graph builder or the crowd poser are the natural places to add tests of your own.

### Browser checks only at the end of a stage

**Decision.** During a stage, work is verified with the typecheck and build; the game is opened in the browser and
benchmarked only when the stage is complete.

**Why.** Opening the game is slow (the city loads tens of megabytes) and a half-built stage often cannot be judged
anyway. One careful check at the end, against the stage's goals, costs less than many partial ones.

### Enforced module boundaries

The modular-monolith rules in [docs/architecture.md](../architecture.md) are checked by dependency-cruiser in
`npm run check`, so a module reaching into another module's internals fails the gate. The reasoning is in
[01-foundations.md](01-foundations.md).

### No dead code, and docs that cannot drift

**Decision.** Code that nothing reaches is deleted in the same change that makes it unreachable, rather than left
with a TODO. Documentation describes shape and reasoning, and points at the source of truth (a config file, a
constant) instead of copying values or counts.

**Why.** Unreached code looks maintained, answers searches, and hides its own bugs. Copied numbers in docs are wrong
after the next tuning commit. You will notice this guide names constants (`defaultPedestrianConfig`,
`QUALITY_PRESETS`) rather than quoting their values for the same reason.

**Example.** When the realistic pedestrians replaced the capsule figures, the capsule geometry, its colour palette
entry and the pitch-based fall animation were removed in the same commit.

### Working material stays out of the repository

Screenshots, downloaded source assets, Blender scratch files and logs live in a scratch directory, never in the
repository. Only the processed assets the game loads are committed under `public/assets/`, and the scripts that
produce them under `tools/`, so every committed asset can be rebuilt from its documented source.

## Product decisions that run through the whole game

### Realism first

On 2026-11-27, once stage 12 had finished a stylised night-drive game, the owner reprioritised: realism became the
most important goal, and 30 FPS became acceptable on the top quality preset. That decision is behind everything from
stage 13 on — screen-space lighting effects, scanned textures, and the swap from code-modelled
cars, player, palms, props and pedestrians to downloaded models. The owner's hardware is modest, so the middle preset
is kept light; realism is spent mostly on the top preset ([04-performance.md](04-performance.md)).

### Original work, real place

The city is the real South Beach, built from OpenStreetMap ([02-city-data-pipeline.md](02-city-data-pipeline.md)).
The look, however, is the project's own: the owner once asked for the look of a specific commercial game and that
was declined. Taking inspiration from a genre is fine; recreating another game's identity is not.

### English throughout

The game's UI started in Brazilian Portuguese, the owner's language, while code and documentation were English. When
the repository was made public as a portfolio and study project, every player-facing string, the debug panel and the
quality preset names (now Low, Medium and High) moved to English too, so the whole project reads in one language.

### Downloaded assets with recorded licences

Models come from Sketchfab (mostly CC BY), Mixamo (the player's rig and clips), Microsoft Rocketbox (pedestrians, MIT)
and CC0 texture libraries. The game is a non-commercial study project, so licences that require only attribution are
acceptable; every asset is credited in `public/assets/ASSETS.md`. Buildings are the exception: they stay generated from OpenStreetMap
footprints, because no downloaded building can match the real blocks of South Beach
([09-asset-pipeline.md](09-asset-pipeline.md)).

## Timeline

Each entry names the stage, what it added, the decision most worth knowing about, and its design documents. The
specs and plans were removed from the repository when it went public, and remain readable in the git history.

| Date | Stage | What it added | Decision worth knowing | Documents |
|---|---|---|---|---|
| 2026-11-23 | 1–2 · Car on a test track | Project scaffold, fixed-step game loop, raycast car on Rapier with a Pacejka tyre model, drivetrain and assists, chase camera, HUD, tuning panel | Physics on a fixed step with interpolated rendering; a simulated car rather than an arcade one | v1 spec, `stage1-2` plan |
| 2026-11-23 | 3 · City pipeline | OpenStreetMap snapshot of South Beach turned into tiled meshes, colliders and placements at build time | Process the map offline in Node, ship ready-made tiles | `stage3` plan |
| 2026-11-24 | 4–5 · Day and night | Solar position, sky, sun/moon light with cascaded shadows, bloom, window schedule, streetlights, neon, car lights | Lighting driven by a time-of-day table rather than hand-placed scenes | `stage4-5` plan |
| 2026-11-24 | 6 / 6b · Ocean and beach, water physics | Shore distance field, TSL water, wet sand; cars float, sink and respawn | Owner overrode "visual-only water" so the sea has consequences | `stage6`, `stage6b` plans |
| 2026-11-24 | 7 · Facades | Per-wall facade data, windows, parapets, deco/residential/tower styles | Facade detail in the shader rather than in geometry | `stage7` plan |
| 2026-11-24 | 8 · Performance | GPU timer, `?bench` drive, Low/Medium/High presets, colliders built on the client | Measure with a repeatable drive before tuning | `stage8` plan |
| 2026-11-24 | 9 · On foot | Kinematic character controller, swimming, ledge climb, entering/exiting the car, car–person knockback | Kinematic body with Rapier's controller rather than a dynamic ragdoll body | `stage9` plan |
| 2026-11-25 | 10 / 10b · Traffic, feel pass | Lane graph from OSM, pure-pursuit + IDM AI drivers, signals, spawn ring, take any car; jog/sprint, grippier car, breakable lamp posts | AI drives the same simulated car as the player | `stage10`, `stage10b` plans |
| 2026-11-26 | Modular monolith | Restructure into modules with vertical slices, enforced by dependency-cruiser | Structure for a growing codebase without splitting packages | `modular-monolith` plan, `docs/architecture.md` |
| 2026-11-26 | 11 · Pedestrians | Walkway graph, walking, crossing on red, fleeing, knockdown with fall-and-get-up, carjacked drivers | Get up after a knock rather than ragdoll or stay down | pedestrians spec, `stage11` plan |
| 2026-11-27 | 12 · Car damage and health | Zone damage, burning and exploding wrecks, player and pedestrian health, death and respawn | Damage detected from velocity jumps plus contact events | car-damage spec, `stage12` plan |
| 2026-11-27 | 13 · Realistic rendering | MRT scene pass, TRAA, GTAO, SSGI, SSR, physical car/glass/asphalt materials | Realism first; effects scaled per preset | realistic-rendering spec, `stage13` plan |
| 2026-11-27 | 14 · Real scenery | Scanned CC0 textures, black asphalt, worn markings from one street layout, photographic ocean | Real textures over procedural colour | real-scenery spec, `stage14` plan |
| 2026-11-27 | 15a · Real cars | Sketchfab Ferraris re-cut into damage parts and levels of detail | Prepare downloaded models offline in headless Blender | commit log of `tools/cars` |
| 2026-11-29 | 15b · Realistic player | Scanned character rigged and animated with Mixamo | Retarget clips by world rotations to bridge T-pose and A-pose | commit log of `tools/player` |
| 2026-11-29 | Car boarding, Sketchfab scenery | Animated entering/exiting with doors on hinges; downloaded palms and street props | Body follows the clip's hips, anchored to the car | commit log |
| 2026-11-30 | Realistic pedestrians | Rocketbox avatars skinned per instance from a shared bone texture | One draw per avatar, not per person | commit log, [08-pedestrians.md](08-pedestrians.md) |

From stage 15 onward the work was smaller and conversational, so the reasoning lives in commit messages and this
guide rather than in separate spec and plan files.
