# Pedestrians — Short Design

Approved by the owner on 2026-11-26. This is stage 11. It follows the standing order: all the physics and interactions come before the visuals.

## Intent

South Beach should feel inhabited, and the street should react to the player. People walk the sidewalks and cross at corners. They run from danger, and a car can knock them down. When the player takes a traffic car, its driver gets out and runs instead of vanishing.

## Goals

- **Walking:** pedestrians walk the sidewalks and footpaths at a stroll, and pick a random way at each corner.
- **Crossing:** they cross streets only at corners.
  - At a signalled junction they wait for their phase.
  - At an unsignalled one they wait until no car is coming.
- **Fleeing:** a fast car heading at them, or the player's car on the sidewalk, makes everyone nearby run away.
- **Knockdown:** any car (the player's or traffic) can hit a pedestrian. The pedestrian is thrown, lies down for about 3 s, gets up and runs. The owner chose "fall and get up" over a ragdoll or staying down.
- **Carjack:** taking a traffic car makes its driver step out of the door and flee.
- **Traffic:** AI cars brake for pedestrians in their path, as they already do for the player.

## Non-goals

These are out of scope for this stage:
- ragdolls;
- blood or death;
- police or a wanted level;
- figure animation;
- pedestrians getting into cars;
- day/night density.

## Anti-goals

The stage fails if either of these happens:
- the frame rate drops;
- pedestrians walk into the street outside a crossing.

## Approaches

1. **A walkway graph built offline, with simple kinematic pedestrians (chosen).**
   - The city build writes a sidewalk, crosswalk and footpath graph, as it already does for the lane graph.
   - Pedestrians move along it with no physics while walking.
   - Each pedestrian has a light kinematic capsule so the player can't walk through it.
   - Knocked-down pedestrians follow a short ballistic arc.

   This is cheap, predictable, and keeps them off the road by construction.
2. **Free-roaming character controllers.** Rejected: they would cost a KCC per pedestrian, need a navmesh to stay off the road, and would add frame-time risk.
3. **Rapier ragdolls on hit.** Rejected by the owner for now; it is a candidate for the visual stage.

## Decided

**Architecture:**
- Pedestrians are a new module, `modules/pedestrians/`. Each behaviour is a slice.
- Dependencies point downward: pedestrians may import traffic (car list, signal state), vehicle and city.
- Traffic learns about pedestrians only through obstacles that `app` feeds it.
- The carjack driver is requested through a callback that `app` wires, so `player` doesn't import `pedestrians`.

**Shared code:**
- The car-touches-person test is reused by the player's knockback and the pedestrians, not copied.

**Spawning and drawing:**
- Pedestrians spawn and despawn in a ring around the player, out of view. The count follows the quality preset.
- They are drawn as instanced meshes, so their draw cost doesn't grow with their number.

**Modes:**
- `?bench` and `?pista` have no pedestrians.

## Left to the builder

- Exact graph-building heuristics (corner joins, path snapping) and the tuning values. These live in config, editable in the debug panel.
