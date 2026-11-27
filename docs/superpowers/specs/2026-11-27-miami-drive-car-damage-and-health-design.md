# Car Damage and Health — Design

This is stage 12. It follows the standing order: all the physics and interactions come before the visuals.

## Intent

Today a car can hit a wall at any speed and drive off as if nothing happened. Crashes should cost something. A damaged car gets worse to drive, smokes, misfires and loses its lights. A car driven to the end of its life catches fire and explodes, and the blast throws everything around it. This works for every car, the player's and traffic, because they all share one vehicle model. Because the stage is already large, the owner asked to add health in the same stage, for the player and for pedestrians. Being hit, blown up or crashing hard now hurts, and enough of it kills.

## Goals

- **Damage from crashes:** hits against walls, posts, other cars and hard landings damage the car in proportion to their violence.
- **Where it was hit matters:**
  - A front hit hurts the engine and can break a headlight.
  - A rear hit can break a taillight.
  - A hit near a front wheel bends the steering, so the car pulls to one side.
- **A worn engine:**
  - loses power as the damage grows;
  - starts to smoke;
  - then misfires, cutting power for short moments.
- **Fire and explosion:** when the damage reaches the limit, the engine dies and the car burns for a few seconds, then explodes.
  - The blast throws nearby cars, pedestrians and the player on foot.
  - The blast also damages nearby cars, so a chain of explosions is possible.
  - The car left behind is a burnt wreck that cannot be driven.
- **Health:** the player and every pedestrian have health.
  - **Player:**
    - Being hit by a car, caught in a blast, or a hard crash while driving takes health.
    - A health bar in the HUD shows it.
    - At zero the player dies: the screen fades and they come back on the nearest street, as R does, with full health.
  - **Pedestrians:**
    - A car hit or a blast takes health, in proportion to its violence.
    - A light hit still means fall, get up and run.
    - A hit that empties their health leaves them lying where they fell, and they despawn once out of sight.
- **Traffic reacts:**
  - A damaged AI car keeps driving with what it has.
  - If its engine dies, the driver gets out and runs.
  - A burning car makes nearby pedestrians run.

## Non-goals

These are out of scope for this stage:
- blood, gore, ragdolls and death animations (a dead pedestrian simply stays lying down);
- police or a wanted level for killing pedestrians;
- health pickups and hospitals;
- weapons and fighting;
- dents, body deformation and parts falling off (visual stage);
- a damage HUD;
- repairs;
- tyre bursts;
- engine and crash sounds.

## Anti-goals

The stage fails if any of these happens:
- ordinary driving damages the car, such as kerbs, speed bumps, a jump off a small kerb, a scrape along a wall, a parking nudge or a pedestrian hit;
- ordinary walking hurts the player, such as jumping down a ledge, a slow bump from a car, or swimming;
- AI traffic kills pedestrians on its own in normal sim runs;
- AI traffic wrecks itself on its own during normal sim runs;
- the frame rate drops;
- the player's knockback or traffic behaviour regresses.

## Approaches

1. **Velocity jump only.** Each step, compare the car's velocity with the previous step. A crash changes it far more than the car's own forces can, so the size of the jump measures the crash and its direction gives the side that was hit. This is simple and stable, but it knows only the side, never the exact point.
2. **Rapier contact-force events only.** The physics engine reports which two colliders pushed on each other and how hard. This is precise about the partner and the point. However, the force spikes step to step, depends on each body's mass, and needs the event queue wired into the main step. It is hard to calibrate so that light touches do no damage.
3. **Both (chosen by the owner).** The velocity jump measures how bad the crash was. The contact event says what was hit and where on the car, which chooses the zone: which light, which wheel. Landings and other contacts with no usable event fall back to the jump's direction.

## Decided

**Detection:**
- Severity comes from the change in the car's velocity across one physics step, beyond what its own drive, brake and tyre forces could produce.
- Small jumps do nothing. Above a threshold, damage grows faster than linearly with the jump.
- The point of contact comes from Rapier contact-force events on the car colliders:
  - the event queue is passed to `world.step`;
  - the contact point is read from the contact pair's solver contacts.
- Vertical jumps from landings count, at a reduced weight.

**Damage model (per car):**
- An engine condition from full to zero.
- Per-lamp state: two headlights and two taillights, each intact or broken.
- A steering offset per front wheel.
- Car-on-car hits damage both cars, each from its own velocity jump.
- A lamp post the car breaks through counts as a small front hit.
- Pedestrian hits do no damage.

**Effects:**
- Power scales down with the engine condition.
- Smoke appears below one condition threshold and misfires below a lower one.
- A broken lamp goes dark, and a broken headlight also loses its beam.
- A steering offset adds a constant toe angle to that wheel.
- At zero condition: the engine stops, the car burns for a few seconds, then explodes.

**Explosion:**
- A radial impulse with falloff hits dynamic bodies (cars) in range and damages cars in range.
- Pedestrians in range get the existing knockdown, thrown away from the centre.
- The player on foot gets the existing knockback, thrown away from the centre.
- If the player is still inside the car when it explodes, they are ejected and thrown, and take blast damage like anyone else.
- Blast damage to people falls off with distance.
  - Close to a car that explodes is deadly.
  - At the edge of the blast it only knocks people down.

**Wrecks:**
- A wreck stays as a physical obstacle. Its body turns dark, its lights stay off and it cannot be entered.
- A traffic wreck is recycled out of sight, like any parked traffic car.
- If the player's own car is wrecked, a fresh one appears at the original Ocean Drive kerb once the wreck is out of sight.
- R (reset car) never repairs: it only puts the car upright on the road.
- **While burning (my call):** a player who stays in a car with a dead engine keeps the seat but has no power. Fire itself does no damage; only the blast hurts.

**Health:**
- **Pedestrian values (my call):** pedestrians have their own config values, defaulting to the same curve as the player.
- **Scale:** health runs from full to zero. The same model applies to the player and to pedestrians, with their own config values.
- **What hurts:**
  - A car hit hurts in proportion to the car's closing speed, read where the knockback and knockdown already read it.
  - A blast hurts by distance.
  - A crash while driving hurts in proportion to the car's velocity jump, with a higher threshold than car damage, so a car can smoke well before its driver is hurt.
- **What does not hurt:** falls on foot, for now.
- **Regeneration (my call):** after some seconds without damage, the player's health slowly refills. Pedestrians don't heal.
  - **Why:** with no pickups or hospitals, the player would otherwise stay one hit from death for the rest of the session.
- **Player death:**
  - Control stops and the screen fades out.
  - The player comes back on foot on the nearest street (the R respawn path) with full health, then the screen fades in.
  - A car the player was driving stays where it was.
- **HUD:** the health bar is the only new HUD element. It is simple and pt-BR, with no text beyond a label if any.
- **Dead pedestrians:**
  - They lie still and are no longer traffic obstacles once off the lanes, like stranded ones are today.
  - Nearby pedestrians flee from them.
  - They are recycled once out of sight.
- **Debug:** the debug panel shows the player's health and has buttons to hurt the player and to refill health.

**Traffic:**
- An AI car with a dead engine is handed to `park`.
- Its driver leaves through the existing flee spawn.
- A burning car is a threat that makes pedestrians flee.
- Wrecks and stalled cars stay in the car list, so AI perception brakes for them as for any parked car.

**Architecture:**
- Damage is a slice of the vehicle module (`vehicle/features/damage`), applied through the vehicle's own step. It works for player and traffic cars alike.
- Fire and explosion are their own slice.
- The health rule (damage in, regeneration, dead or alive) is one small model in `shared/`, used by both modules.
- The player's health and death flow are slices of `player`.
- Pedestrian health lives in `pedestrians`.
- The health bar is a HUD element fed by `app`.
- The blast reaches pedestrians and the player through callbacks that `app` wires, keeping the dependency direction (vehicle never imports player or pedestrians).
- Placeholder visuals (smoke puffs, fire glow, a short expanding flash) are cheap and pooled. At most one light is used for a fire.

**Debug and modes:**
- The debug panel shows the current car's condition, lamps and steering offsets.
- It also has buttons to add damage and to set the car on fire.
- `?bench` has no damage. `?pista` has damage.

## Tuning targets (builder calibrates)

- A head-on hit into a wall at about 120 km/h sets the car on fire.
- About three head-on hits at about 50 km/h do the same.
- A hit at about 30 km/h smokes no more than a little.
- Below roughly 15 km/h nothing happens.
- Fire lasts a few seconds, long enough to get out and run.
- Being hit on foot at about 30 km/h takes a large share of the player's health, but not all of it.
- Being hit at about 60 km/h kills.
- Standing next to a car as it explodes kills, but a few car lengths away it only knocks people down.
- A head-on crash at about 120 km/h hurts the driver badly but doesn't kill.
- The blast reaches a few car lengths.

## Left to the builder

- Exact thresholds, curves, blast radius, impulse, timings, and the regeneration delay and rate. These go in config, editable in the debug panel.
- How the own-force estimate is computed for the velocity jump.
- The look of the placeholder smoke, fire and flash.
