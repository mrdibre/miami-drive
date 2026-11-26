# Architecture

Miami Drive is a modular monolith. Modules are the macro structure: each one owns a capability of the game
(the car, the person on foot, the city, the traffic, the HUD…). Vertical slices are the micro structure: inside a
module, each slice owns one behaviour end to end. The module list itself is whatever `src/modules/` holds.

## Layout

```
src/
├── main.ts          entry point
├── app/             composition root: loading, module creation, the frame loop, control routing
├── shared/          game-agnostic kernel: code any game could reuse, knowing nothing about modules
└── modules/<name>/
    ├── index.ts     the module's public API, the only file other code may import
    ├── config.ts    the module's tunables, when it has them
    ├── <name>.ts    optional module-root composer that wires slices together
    ├── model/       the core model the slices share
    └── features/<slice>/   one behaviour each
```

Small modules stay flat: their few files sit at the module root, with no `model/` or `features/`. A module grows
the full anatomy when it has more than one behaviour worth naming. A slice may own its own `config.ts` when it alone
uses those values, such as a breakable-props slice; the module-level `config.ts` holds what several slices share.

`index.ts` re-exports, by name, only what something outside the module uses. `export *` is not used, and an export
that loses its last outside user is deleted, so the index always reads as the module's real surface.

## The rules

1. Outside a module, only its `index.ts` may be imported.
2. Inside a module, `features/<a>` never imports `features/<b>`.
3. `model/` never imports `features/`.
4. Modules never import `app/`.
5. `shared/` imports nothing from `modules/` or `app/`.
6. There are no circular dependencies anywhere in `src/`.
7. A slice never imports its module's root composer (`<name>.ts`); `config.ts` and `index.ts` are the only root files it
   may reach.

`npm run lint:deps` enforces them with dependency-cruiser (`.dependency-cruiser.cjs`), and `npm run check` runs it
alongside the typecheck and the build. A violation fails the gate; the fix is to move code, not to loosen the rule.

## Dependency direction

Dependencies point one way: a higher module may import a lower one through its index, and a lower module never
imports a higher one. Rule 6 makes this binding, since a back-edge would close a cycle. When a lower module needs to
act on something a higher module owns, it takes a structural type or a callback instead of importing it. The
breakable lamp posts in `city` take "bodies that can hit" rather than traffic's car type, and a module's debug
controls take callbacks for anything owned above it.

`app/` sits on top and may import every module; nothing imports `app/`. `shared/` sits at the bottom and knows
nothing about the game.

## Placing new code

- **A new capability** (a thing the game has, with its own state and tunables) becomes a new module. Start flat;
  split into `model/` and `features/` when a second behaviour appears.
- **A new behaviour of an existing capability** becomes a slice in that module's `features/`.
- **An interaction that crosses modules** lives in the module that owns the decision, and reaches the others
  through their `index.ts`. Getting into a car is the player's action, so it lives in `player/` and uses `vehicle/`
  and `traffic/`; the car reset is the car's, so it lives in `vehicle/` and uses `city/` to find a road.
- **A piece two slices need** moves down into `model/`. When the slices themselves must be wired together, a
  module-root composer (`<name>.ts`) does it, and the slices stay unaware of each other.
- **Debug controls** belong to the module that owns the values. Each such module exports `addDebugControls(gui, …)`
  and `app/` adds them to the panel in order; the `debug` module keeps only the panel shell and what no single module
  owns. Because they live next to the values they edit, a module may export more than one debug-controls function
  when its panel folders are not adjacent.
- **Call order** lives in `app/game.ts`, for both the per-step and the per-frame updates, and it is load-bearing: a
  new module's per-step update gets a call there, in the right place.

## Why slices live inside modules

Slices grouped at the top level would mix every capability's behaviours into one flat list and push each slice to
reach across the codebase for its model. Inside a module, a slice sits next to the model it changes, the module's
name already says what kind of behaviour it is, and the module's index decides what of it the rest of the game sees.
Deleting or reworking a behaviour then touches one folder, and the module boundary keeps that change from leaking.
