# 06 — Player

This chapter covers the person on foot: how they move, swim and climb, how cars hurt them, how they die and come
back, how they get into and out of cars, and how the scanned, Mixamo-animated character follows all of it. Everything
lives in `src/modules/player/`, and `src/app/game.ts` decides each step whether the player or a car takes the input.

How the character model is built (the Renderpeople scan, the Mixamo rig, the retargeting) belongs to
[09 — Asset pipeline](09-asset-pipeline.md); this chapter only says what the game expects of it. The car the player
gets into is [05 — Vehicle](05-vehicle.md), the traffic cars they can take are [07 — Traffic](07-traffic.md), and
the fixed timestep and interpolation the player shares with everything else are in
[01 — Foundations](01-foundations.md).

## How the player works

The player is two things kept strictly apart:

- **The physics body** (`model/player.ts`): a Rapier capsule on a *kinematic* rigid body, moved each fixed 60 Hz
  step by Rapier's `KinematicCharacterController`. Our code integrates gravity, jumping, swimming and knockback
  ourselves and asks the controller only "if I try to move by this much, how far can I actually go?".
- **The view** (`model/playerView.ts`, `model/playerAnimator.ts`, `model/playerModel.ts`): a skinned glTF character
  that interpolates between physics snapshots and picks animation clips from what the body is doing. The view never
  feeds back into physics.

Around that core sit the slices in `features/`:

| Slice | Owns |
|---|---|
| `enterExitCar/` | finding a door, walking to it, the animated boarding, exiting, ejecting, taking traffic cars |
| `carHitsPerson/` | detecting a car touching the player, knockback, pushing the player out of a slow car |
| `blastKnockback/` | throwing the player away from an exploding car |
| `health/` | the player's health config and the damage sources (car hit, blast, crash while driving) |
| `death/` | the collapse, fade-out, respawn, refill and fade-in sequence |
| `respawn/` | putting the player on the nearest open street (R, death, falling off the world) |
| `debug/` | the `Player` folder of the debug panel |

The player module never decides by itself whether it is on foot or in a car. That state belongs to `app/game.ts`,
which hands the slices a `Control` object (defined in `model/control.ts`) to read and change it.

```mermaid
flowchart LR
  input[InputFrame] --> game[app/game.ts<br/>mode routing]
  game -->|foot| step[player.step<br/>KCC capsule]
  game -->|car| vehicle[vehicle.step]
  game --> eec[enterExitCar.update / step]
  eec -->|Control| game
  step --> snap[playerSnapshot]
  snap --> view[playerView.sync<br/>interpolate + animate]
  eec -->|boarding pose| view
```

---

## The character controller

### A kinematic capsule driven by Rapier's character controller

**Decision.** The player is a capsule collider on a `kinematicPositionBased` rigid body. Each step, `player.step`
computes a desired displacement from its own velocity, passes it to `controller.computeColliderMovement`, reads the
corrected displacement back with `computedMovement`, and moves the body with `setNextKinematicTranslation`. Facing is
a separate yaw that turns toward the movement direction at `turnRate`, applied with `setNextKinematicRotation`.

A *kinematic* body is one the physics engine never moves on its own: no gravity, no forces, no being pushed. You tell
it where to be next step and it goes there, and dynamic bodies it touches are pushed out of its way. The character
controller is a helper that sweeps the shape along the desired motion, slides it along walls, climbs small steps,
snaps it down onto the ground, and reports whether it ended up grounded.

**Why.** The stage 9 plan (`docs/superpowers/plans/2026-11-24-miami-drive-stage9-on-foot.md`) chose it so that
gravity, jumping, swimming and knockback are "integrated in our own code at the fixed 60 Hz step". A character that is
predictable, never tips over and never bounces is much easier to get from a kinematic controller than from a dynamic
body. The owner asked for all the physics and interactions first, with a placeholder capsule for visuals, so the
controller was the whole of stage 9.

**Alternatives considered.** None are recorded in the plan. The usual alternative in Rapier-based games is a dynamic
capsule with locked rotations, moved by setting its velocity; it gets collisions and pushing for free but tends to
slide on slopes, bounce off kerbs and get flung by contacts, which is the opposite of what a third-person character
wants (general background, not a recorded rejection).

**Trade-offs / costs.**
- The controller does not keep a velocity. Everything a physics body would do for free (stopping against walls, not
  sticking to ceilings, not sliding on steep slopes) has to be written by hand; see the decisions below.
- Cars never feel the player through the solver (see *Collision groups*), so every car-person interaction is code in
  `carHitsPerson/`.

**Where.** `src/modules/player/model/player.ts`, `src/modules/player/config.ts` (`capsule`, `controller`, `speed`,
`acceleration`, `jump`, `turnRate`).

### Camera-relative movement, jog by default, sprint on a key

**Decision.** The stick or WASD input is rotated by the chase camera's yaw (`chaseCamera.yaw()`), so "forward" is
always away from the camera. The target speed is `speed.jog` by default and `speed.sprint` while Shift / LB is held.
Input longer than 1 is normalised but shorter input is kept, so a half-pushed gamepad stick asks for a slower speed;
that is the only way the character walks. The current velocity moves toward the target at `acceleration.ground` on
the ground and in the water, and at `acceleration.air` in the air, so steering mid-jump is possible but weak.

**Why.** Stage 9 started with walk and run (1.6 and 5.5 m/s). After the playtest of 2026-11-25 the owner said the
character "não anda rápido o suficiente" (does not walk fast enough). The feel-pass plan
(`docs/superpowers/plans/2026-11-25-miami-drive-stage10b-feel-pass.md`) made a jog the default and Shift a sprint, and
raised ground acceleration so jog speed is reached in about a quarter of a second. Coordinates follow the project
convention: +X east, +Z south, yaw 0 faces −Z, hence `Math.atan2(-dirX, -dirZ)` for the facing.

**Alternatives considered.** Keeping walk as the default with a run key (the stage 9 design) was replaced by the
playtest.

**Trade-offs / costs.** The acceleration is applied per axis (`moveToward` on x and z separately), not as one vector
step. Changing direction diagonally therefore bends the path slightly while it accelerates; it is not noticeable at
this acceleration.

**Where.** `player.ts` (`step`), `src/shared/input/input.ts` (`FootInput`).

### Jumping with coyote time and a jump buffer

**Decision.** A jump fires when the jump press is at most `jump.buffer` seconds old *and* the player was grounded at
most `jump.coyoteTime` seconds ago. Only the rising edge of the button counts. Both timers are reset when a jump
fires, so one press gives one jump. While stunned, jump input is ignored.

**Why.** Both are standard platformer forgiveness: *coyote time* lets the player jump a moment after running off a
kerb, and a *jump buffer* remembers a press made a moment before landing. They are in the stage 9 plan from the start.

**Trade-offs / costs.** Two more timers in the step. The jump speed is chosen for a jump of about half a metre (stage
9 plan), enough to get onto a low wall but not a car roof.

**Where.** `player.ts` (`sinceJumpPressed`, `sinceGrounded`), `config.ts` (`jump`).

### Ground snapping, steps and slopes come from the controller

**Decision.** The controller is configured with autostep (steps up to `controller.autostepMaxHeight`, which covers
kerbs), snap-to-ground (`snapToGround`, which keeps the capsule glued to the ground going down kerbs and slopes
instead of launching off them), a maximum climbable slope and a minimum sliding slope. The configuration is applied
again at the start of every step (`applyControllerConfig`).

**Why.** Kerbs in the city are real geometry; without autostep the player would be blocked by every sidewalk.
Re-applying the configuration every step is cheap and is what lets the debug panel edit these values live (the
module's debug folder is built from `defaultPlayerConfig` and edits the same object). This is an inference from the
code; it is not written down.

**Trade-offs / costs.** The capsule's own size is the one thing that cannot be edited live: the collider is built
once, so the debug panel lists `capsule` as source-only.

**Where.** `player.ts` (`applyControllerConfig`), `features/debug/debugControls.ts`.

### Steep slopes are "air", decided by our own ray

**Decision.** `grounded` is the controller's `computedGrounded()` *and not* standing on a slope steeper than
`controller.minSlopeSlideDeg`, which a downward ray from the new position checks (`isOnSlidingSlope`).

**Why.** Rapier reports grounded whenever the capsule rests on something, steep or not. Treating a too-steep surface
as air means gravity keeps accumulating and jumping is refused, so the player slides down instead of standing or
hopping up a 55° ramp. The stage 9 headless check required exactly that: climb a 40° ramp, slide down a 55° one.

**Trade-offs / costs.** One extra ray per step.

**Where.** `player.ts` (`isOnSlidingSlope`).

### Cancelling velocity into walls by hand

**Decision.** After each move, `cancelBlockedVelocity` walks the controller's computed collisions and removes the part
of the velocity that points into a wall the controller actually pushed back from. Hitting a ceiling while rising zeroes
the vertical speed, and landing zeroes downward speed. Contacts low enough to be stepped over (below the feet plus
`autostepMaxHeight`, while grounded) are skipped.

**Why.** The controller corrects the *displacement* but knows nothing about our *velocity*. Without this, running into
a wall would keep a full-speed velocity aimed at it: the player would accelerate along it oddly and shoot off when
the wall ended, and a jump under a ledge would stick to the ceiling until gravity won. Skipping the step-height
contacts matters for kerbs: the controller does report them as collisions, and cancelling them would kill the
player's speed at every sidewalk. The stage 9 plan asked for "when the computed movement was blocked, the matching
velocity component is zeroed"; this is that rule made precise.

**Trade-offs / costs.** The test only cancels when the controller moved the player back by more than
`BLOCK_EPSILON` and the velocity points into the surface, so a grazing contact costs nothing.

**Where.** `player.ts` (`cancelBlockedVelocity`).

### Pushing parked cars, gently

**Decision.** The controller may apply impulses to dynamic bodies it walks into (`setApplyImpulsesToDynamicBodies`),
with a character mass of `controller.characterMass`. Two switches limit it: `carHitsPerson` turns pushing off whenever
any nearby car moves faster than `controller.pushMaxBodySpeed`, and pushing is off on any step that follows a step in
which the player was already pressing a dynamic body.

**Why.** Stage 9: "A walking player barely nudges a 1400 kg car with the handbrake on, which is realistic." The stage
10 plan added the rule that pushing is allowed only while every nearby car is near-stationary. Its reason is not
written down; the likely one is the stage 9 rule that the car must feel nothing from the player, so the character's
impulses must not disturb a car that is driving. The "already pressing" switch has no recorded reason either. Its
effect is that only the first step of a contact applies an impulse, so holding a direction into a car does not
shove it continuously.

**Trade-offs / costs.** Walking into a parked car feels like a solid object with a tiny give, not something you can
push down the street.

**Where.** `player.ts` (`pressingDynamic`, `setPushesBodies`), `features/carHitsPerson/carImpact.ts`.

### Collision groups: the car ignores the person, the person respects the car

**Decision.** The player collider's filter (`PLAYER_COLLISION_GROUPS`) touches world, cars and pedestrians. The car
chassis (`CAR_COLLISION_GROUPS`) filters out the player, and the car's wheel rays exclude it too. The player's own
queries use different groups for different jobs:

| Query | Groups | Why |
|---|---|---|
| Controller movement | world, car, pedestrian | walk around cars and people |
| Movement while stunned | world only | a thrown player flies clear of the car that hit them and of the crowd |
| Ground, swim and ledge probes, `isFree` | world, car | pedestrians are not ground or walls |

**Why.** The stage 9 plan: "the car can never stop dead against a person: a fast car knocks the player back instead",
and the suspension "must never drive over the capsule as if it were ground". The car's physics stay exactly as they
are with or without a player nearby.

**Trade-offs / costs.** Since the solver never separates a car from the capsule, a car can drive *into* the player.
Every overlap has to be resolved by code: see *Car hits person* below.

**Where.** `src/shared/physics/collisionGroups.ts`, `player.ts` (`OBSTACLE_GROUPS`, `MOVEMENT_GROUPS`,
`STUNNED_OBSTACLE_GROUPS`).

### Placing the player is a teleport that resets everything

**Decision.** `placeAt(x, z, yaw, groundY?)` casts a ray down from well above the player to find the ground (or uses
the given ground height), sets the body there immediately with `setTranslation` *and* as the next kinematic target,
calls `world.propagateModifiedBodyPositionsToColliders()`, and clears velocity, climbing, swimming, stun and the jump
timers. At game start the player is placed with `placeAfterWorldStep`, which runs one `world.step()` first.

**Why.** The comment on `placeAfterWorldStep` gives the reason: scene queries only see colliders after a world step,
and placing the player probes for the ground. Propagating the positions means any query later in the same step
already sees the player at the new spot. Resetting every state means a respawn, an exit or a push-out never carries a
fall, a stun or a half-finished climb with it.

**Where.** `player.ts` (`placeAt`, `probeGroundY`), `model/spawn.ts`.

---

## Swimming and climbing out

### Swimming is a spring to the surface, with hysteresis

**Decision.** The player swims when there is no ground under the capsule and its centre is below the water level by
more than `SWIM_ENTER_DEPTH`; once swimming, they keep swimming until the centre rises above the water level itself.
While swimming, gravity is replaced by a damped spring that holds the centre `swim.surfaceDepth` below the water
level, horizontal speed is `swim.speed`, and jumping is disabled. Without water (the `?pista` test track has none) the
player never swims.

**Why.** The stage 9 plan specified the spring. The two thresholds (*hysteresis*) stop the player flickering
between swimming and falling at the surface, where the spring bobs the centre around the water line. The default
`springStiffness` and `springDamping` happen to make the spring critically damped (damping = 2·√stiffness), so it
settles without bobbing; whether that was deliberate is not recorded.

**Alternatives considered.** Buoyancy as a force on a dynamic body was not an option with a kinematic controller.

**Trade-offs / costs.** The water is a single flat level (`WATER_LEVEL` from the city module): no waves, no depth
variation in the physics.

**Where.** `player.ts` (`updateSwimming`, the swim branch of `step`), `config.ts` (`swim`).

### Ledge climb: probe, check the fit, then a scripted arc

**Decision.** While swimming and pushing in a direction, after each move `tryLedgeClimb` casts a ray down just ahead
of the capsule from slightly above `water level + swim.ledgeClimbMax`. It climbs only if the ray hits a surface below
the top of the probe (so the ledge is not too high), that surface is flat enough, and a capsule fits standing on it.
The climb is then scripted over `swim.climbSeconds`: the body rises along one smoothstep over the first part of the
climb and slides forward along another over the last part, with the two overlapping. The controller is bypassed while
climbing.

**Why.** The stage 9 plan asked for climbing out "where the ledge is low", with the plan's headless check climbing a
0.3 m ledge. Rising first and moving forward later makes the path arc up and over the lip instead of pushing into the
wall (an inference from the curve constants `LEDGE_RISE_END` and `LEDGE_SLIDE_START`). Skipping the controller during
the arc is safe because the target was checked free before the climb began. `climbSeconds` was lengthened when the
Mixamo climb clip arrived, so the arc lasts as long as the animation's useful middle (the animator scales the clip to
`climbSeconds`).

**Trade-offs / costs.** The climb ignores anything that moves into the path during it. Ledges higher than the limit
cannot be climbed at all; the player swims along to a lower spot, or presses R.

**Where.** `player.ts` (`tryLedgeClimb`, `advanceClimb`, `isFree`).

---

## Control modes and routing in `game.ts`

### Four modes, owned by the app, behind an interface the player module defines

**Decision.** `PlayerMode` is `'foot' | 'entering' | 'car' | 'exiting'`. `app/game.ts` holds `mode` and `current`
(the car the player drives or last left) and implements the `Control` interface from `model/control.ts`:
`beginEntering(car)`, `enterCar()`, `beginExiting()`, `exitCar()`, `releaseCar()`. Each method also does the app's
side of the switch: show or hide the character, and set the chase camera to `'car'` or `'foot'`.

```mermaid
stateDiagram-v2
  [*] --> foot
  foot --> entering: F near a free door
  entering --> car: walk-in done (rear door) or enter clip done (side door)
  car --> exiting: F, slow enough, exit clip has room
  exiting --> foot: exit clip done
  car --> foot: rear door, no line of sight for the clip, adrift in the sea, or eject
  entering --> foot: eject (death or blast)
  exiting --> foot: eject
```

`entering` covers both the short walk to the door and the enter clip; `exiting` is only the exit clip.

**Why.** The architecture rules (`docs/architecture.md`) say modules never import `app/`, and getting into a car is
the player's action, so it lives in `player/`. The mode, though, steers things the player module does not own: the
camera, which body takes input, what the HUD shows. Defining the interface in the player module and implementing it in
the app keeps the dependency pointing one way. Stage 9 started with two modes; `entering` came with the 0.6 s walk to
the door, and `exiting` with the animated exit.

**Where.** `src/modules/player/model/control.ts`, `src/app/game.ts` (`control`).

### What each step does in each mode

**Decision.** In each fixed step of `advanceFrame`, in this order:

1. `playerHealth.step` (regeneration) always runs.
2. If `current` is the player's car (`role === 'player'`), it steps with the driver input when driving, or with the
   parked input otherwise.
3. On foot: capture the player snapshot, run `carImpact(cars)`, then `player.step` with the foot input and the camera
   yaw. While entering or exiting: only capture the snapshot, because `enterExitCar` moves the body.
4. `enterExitCar.step` advances the door swing, the walk to the door or the boarding clip.
5. Traffic steps. Unless the player is in a car, the player is passed as an obstacle (`footObstacle`) so AI drivers
   brake for them. Pedestrians then step, told whether the player is driving.
6. Then the world step and the car damage/fire steps.

After the steps: a player on foot who fell below the world respawns, and while driving, the player body is teleported
onto the car (`player.body.setTranslation(vehicle.body.translation())`). Per frame, the player view is synced unless
the player is in a car, and the camera, the city's streaming centre, the traffic and pedestrian rings and the street
lights all follow whichever root is visible: the car's or the character's.

Death is updated first in the frame, and while it runs, or while the benchmark drives, the frame's input is
`NEUTRAL_INPUT`.

**Why.** Call order is load-bearing and lives in `game.ts` by the architecture rules. `carImpact` must run before
`player.step` so a knockback or push-out takes effect in the same step. Snapshots are captured before the body moves so
the view can interpolate between the previous and the current pose (see [01](01-foundations.md)). Keeping the player
body on the car while driving means anything that reads the player's position (the respawn after a death in the car,
for instance) gets a sensible answer; this is an inference, since the reason is not written down.

**Trade-offs / costs.** In car mode the player collider is disabled (`setActive(false)`), so the teleported body
touches nothing.

**Where.** `src/app/game.ts` (`advanceFrame`).

---

## Getting into and out of cars

### Three door points in the car's frame

**Decision.** Every car has three entry/exit points, computed in the car's local frame and rotated into the world with
the car's full quaternion (`doorPoint`): the driver's door on the left (−X) and the passenger's door on the right
(+X), both `car.doorGap` outside the chassis and `car.doorOffsetZ` along it, and the rear point `car.rearGap` behind
the car.

**Why.** Stage 9 began with only the driver's door. The same day, `98ba414` ("enter from any free door, respect
walls") made all three usable for entering, because a car parked against a wall would otherwise be impossible to get
into or out of. Using the full rotation keeps the points right for a car that sits tilted or on its side.

**Where.** `features/enterExitCar/carDoor.ts` (`doorPoint`, `carToWorld`).

### Which car and door F reaches

**Decision.** On foot and not stunned, each update `enterableDoor` looks at every car that is not wrecked, is within
`car.enterRange` plus a car length, and moves slower than `car.enterMaxSpeed`. It picks the nearest door within
`enterRange` that the player can see: a ray from the player to the door point, excluding the player and that car, must
hit nothing. When one exists, the HUD shows `F — entrar no carro`.

**Why.** The line-of-sight test came from the "respect walls" fix: without it you could enter a car through a building.
Refusing while stunned came from `c7611e3` ("no F while stunned"), so a knocked-down player cannot escape into a car
mid-flight. Wrecks cannot be entered by the stage 12 design.

**Trade-offs / costs.** One ray per door per nearby car per update. It is cheap; nearby cars are few.

**Where.** `enterExitCar.ts` (`enterableDoor`, `hint`), `carDoor.ts` (`createLineOfSight`).

### Walking to the door

**Decision.** Pressing F disables the player's collider, switches to `entering`, and over `car.enterSeconds` lerps the
body from where it stood to a target, turning the shortest way to the target's yaw. For a side door the target is where
the enter clip's hips start, in the car's frame (next section). For the rear door the target is the rear point, facing
it. The target is recomputed every step, so it follows the car if the car moves. Height stays at the starting height.

**Why.** Stage 9: "Over 0.6 s the player moves to the door point (kinematic lerp, input ignored)." The short walk hides
the jump from wherever the player pressed F to where the animation begins. The rear door has no clip; getting in
through the back is a plain walk-in (`e566304`: "The rear door stays a plain walk-in").

**Trade-offs / costs.** With the collider off, the walk does not collide with anything. It is short and line of sight
was checked, so in practice nothing is in the way. The fixed height can leave the feet slightly off the ground if the
door is on a different level from where the player stood (for example, the player on the sidewalk and the car in the
street).

**Where.** `enterExitCar.ts` (`startEntering`, `walkToDoor`).

### The animated boarding, anchored to the car

**Decision.** The side doors play Mixamo's "enter car" and "exit car" clips, with mirrored versions for the right side
(`enterLeft`, `enterRight`, `exitLeft`, `exitRight`). These four clips keep the hips' travel, which the build tool
strips from every other clip, and the game anchors that travel to the car:

1. **The clip's frame.** In the Mixamo clip the character walks toward +Z with the car's nose to its left (to its right
   in the mirrored clips). `clipFrameYaw` turns that frame by ±90° so the nose lines up with the car's −Z. The world
   frame of the clip is therefore `car heading + clipFrameYaw(clip)`.
2. **The clip's origin.** `clipOrigin` places the clip in the car's frame so that the hips land on the seat at the
   seated moment: the end of an enter clip or the start of an exit clip. The seat is (`±car.seatX`, `car.seatZ`) in
   the car's frame.
3. **Each step.** `clipPoint` samples the hips at the current clip time, rotates them into the car's frame, adds the
   origin, rotates by the car's heading and adds the car's position. The player's physics body goes there, with its
   yaw held at the clip frame's yaw.
4. **The view.** While boarding, `playerView` shifts the character model back by the sampled hips offset
   (`body.position = −hips.x, …, −hips.z`). The clip's own root motion then puts the hips back exactly under the
   physics body, instead of counting the motion twice.
5. **The end.** Finishing an enter clip calls `control.enterCar()`. Finishing an exit clip places the player at the
   last hips point, facing the way the hips face (`hips.facing`), and calls `exitTo`.

**Why.** The commit (`e566304`) says the clips are "anchored to the car: the player's body follows the clip's hips,
the door swings open and shut in step, and the model sinks to a sports car's seat height". Moving the physics body with
the hips, rather than leaving it at the door and letting the mesh wander, means the camera follows the character
smoothly, the render interpolation works as for any other motion, and at the end of an exit the body is already
standing where the character is (an inference from the code). Anchoring every step to the car's *current* pose, not to
where it was when boarding began, keeps the character glued to the car even if it is nudged.

**Alternatives considered.** Before this commit, entering was the walk to the door and then a cut into the car, and
exiting was a teleport. The rear door keeps that behaviour. Baking the travel out and moving the root by hand would
have needed a hand-authored path per door; reading the clip's own hips path reuses the motion capture.

**Trade-offs / costs.**
- The yaw of the body is fixed during boarding, so the root's facing does not follow the hips. The model's own
  animated rotation provides the turn visually, which is why the facing is only read at the end of an exit.
- The clips were captured against a generic saloon, so the door and seat line up only approximately with each car
  model. The seat parameters are tuned for the player's car.

**Where.** `src/modules/player/model/boarding.ts`, `enterExitCar.ts` (`clipOrigin`, `clipPoint`, `advanceBoarding`),
`model/playerView.ts` (the `boarding` branch of `sync`).

### Sampling the hips path from the clip's tracks

**Decision.** At load, `playerModel.ts` builds a `HipsPath` per boarding clip from the clip's `mixamorigHips.position`
and `.quaternion` tracks, using three.js interpolants (`LinearInterpolant`, `QuaternionLinearInterpolant`). The path
applies the armature's matrix, so positions come out in the model's frame in metres. Facing is the hips' forward
direction relative to their rest orientation: the track's rotation, premultiplied by the armature's rotation and
multiplied by the inverse of the rest pose.

**Why.** The game needs to know where the hips will be at any clip time *without* playing the animation: the origin
uses the seated moment, the exit check uses the final moment, and the walk to the door targets the first moment.
Evaluating the keyframe tracks directly answers that in a few multiplications. The Mixamo armature carries a scale and
rotation from its centimetre FBX, so the raw track values are not in the model's frame until the armature matrix is
applied.

**Trade-offs / costs.** The path relies on the bone names Mixamo produces (`mixamorigHips`). Loading throws if the
bone or a track is missing, so a broken export fails loudly at load and not halfway through a boarding.

**Where.** `model/playerModel.ts` (`hipsPath`).

### Clip timelines: trimmed, sped up, and driven by game time

**Decision.** `boarding.ts` holds a timeline per clip in clip frames: where the useful part starts and ends, and the
frame ranges over which the door opens and closes. The clips run at `BOARDING_RATE` times their authored speed. The
animator does not play them: `animator.board(clip, time)` sets the action's time directly with a time scale of zero,
and the mixer only evaluates that pose.

**Why.** Like the climb and get-up clips (`FRAME_RANGES` in `playerModel.ts`, whose comment says the game "only has
room for the middle"), the raw car clips include idle time before and after. The speed-up is a gameplay choice; the
reason is not recorded, but a 1:1 Mixamo boarding takes several seconds, long for a game where you hop in and out
constantly. Driving the pose from the same `seconds` that drives `clipPoint` keeps the mesh and the anchored body in
exact step; a mixer playing on its own clock could drift from the game's fixed steps.

**Trade-offs / costs.** The frame numbers are tied to these specific Mixamo clips. A different clip means new
timelines. `CLIP_FPS` lives in `boarding.ts`, and `playerModel.ts` imports it for its frame ranges.

**Where.** `model/boarding.ts`, `model/playerAnimator.ts` (`board`).

### Doors on hinges, in step with the clip

**Decision.** `doorOpening(clip, seconds)` returns 0–1 from two smoothstep ramps over the timeline's door-open and
door-close frames, and `car.view.setDoor(left, opening)` swings the door part around its hinge. The swing is tracked
separately from the boarding (`swing`), because the door finishes closing after the enter clip has already ended and
the player is seated. Starting a new swing first closes the previous one.

**Why.** The car models are cut into named parts with doors on true hinge pivots ([09](09-asset-pipeline.md),
[05](05-vehicle.md)). Keying the door to clip frames makes the hand meet the handle without any IK.

**Where.** `boarding.ts` (`doorOpening`, `doorSeconds`), `enterExitCar.ts` (`startSwing`, `advanceSwing`),
`src/modules/vehicle/model/vehicleView.ts` (`setDoor`).

### Seat sink for a lower car

**Decision.** At view creation, `playerView` samples each boarding clip's hips height (`SEAT_SAMPLES` samples) and
keeps the standing (highest) and seated (lowest) values. During boarding, the fraction "how seated" is
`(stand − hipsY) / (stand − sit)`, and the model is lowered by that fraction times the gap between the clip's seated
hips height and `car.seatHipsHeight`.

**Why.** The comment says it: "Mixamo's car seat is a saloon's; a sports car sits lower, so the model sinks as its hips
do, down to the configured seat height." Scaling the sink by how far the hips have gone down means the character is not
lowered while still standing beside the car, only as they sit.

**Trade-offs / costs.** One seat height for every car. A tall car would need its own value.

**Where.** `model/playerView.ts` (`seatRange`), `config.ts` (`car.seatHipsHeight`).

### Exiting: speed gate, exit spot search, line-of-sight fallback

**Decision.** In a car, F does the following:

1. If the car is at or above `car.exitMaxSpeed`, show `Pare o carro para sair` for a couple of seconds.
2. Otherwise `findExitSpot` tries the driver's door, the passenger's door, then the rear. A spot counts when the car's
   centre can see it, the ground under it is found within a short probe and is flat enough (or, over water, the water
   surface), and a standing capsule fits there.
3. For a side door, `startExiting` computes where the exit clip *ends* and checks the car's centre can see that point.
   If it can, the exit clip plays (`exiting`). If not, or for the rear door, the player is placed at the spot facing
   away from the car with no animation.
4. If no spot is free and the car is *adrift* (no ground within a few metres below it, meaning it floats in the sea),
   the player is placed on the nearest open street and the camera snaps.
5. Otherwise show `Sem espaço para sair`.

**Why.** Stage 9's first review focus was "entering or leaving at the wrong moment": F while rolling, upside down or in
the water "must resolve to one clear outcome: refuse with a hint, or exit to a safe spot", and must "never leave the
player inside geometry or below the ground". The exit clip walks the character a metre or more from the door, so a free
door spot does not guarantee a free path; checking the clip's end point and falling back to the plain exit keeps the
animation from walking through a wall.

**Alternatives considered.** Refusing the exit when the clip would not fit was possible but would trap the player
in cars parked tight against walls; the fallback keeps the old instant exit for those cases.

**Trade-offs / costs.** The clip's path between start and end is not checked, only its end point.

**Where.** `enterExitCar.ts` (`tryExit`, `startExiting`, `exitTo`), `carDoor.ts` (`findExitSpot`, `isAdrift`).

### Eject: the always-succeeds exit

**Decision.** `eject()` drops any boarding and puts the player on foot immediately: at the exit spot if one is found,
otherwise on top of the car. It is used by death and by blasts.

**Why.** The stage 12 plan's review focus 3: dying or being blasted "while entering a car, while stunned in the air, or
in the same step their car explodes" must end with the player on foot with one fade, one respawn and one refill. An
exit that can refuse (the speed gate, "no room") cannot serve that, so eject never refuses. The blast rule in `game.ts`
ejects a player who is entering or exiting within the blast radius, or sitting in the car that exploded. The radius
check for entering came from the final review fix (`8a3a9da`, "blast eject range"); before it, any blast anywhere
ejected a player who was entering.

**Where.** `enterExitCar.ts` (`eject`), `src/app/game.ts` (`carFire.onBlast`).

### Taking traffic cars

**Decision.** Entering any car calls `traffic.release(car)` (its AI stops and its role becomes `'player'`) and
`traffic.lock(car)` (the spawning ring never recycles it). If the car had an AI driver, `placeDriverDoor` picks the
door on the opposite side from the player (or the rear, or the opposite door anyway if neither is open) and
`onCarjack` spawns a fleeing pedestrian there, running away from the player. On exit the car is handed to
`traffic.park`. `releaseLockWhenFar` keeps the lock until the player, on foot, is farther than traffic's hidden
despawn distance; then the lock is dropped and `control.releaseCar()` makes the player's own car `current` again.

**Why.** Stage 10 (`docs/superpowers/plans/2026-11-25-miami-drive-stage10-traffic.md`): "The pool must never recycle
the car the player is in, or the one they are entering", and the lock "stays on until the player is far away". The
carjacked driver running was added with pedestrians (`71eb53e`, "carjacked drivers run"); see
[08](08-pedestrians.md). Using the far door means the driver gets out on the side away from the player instead of
through them.

**Trade-offs / costs.** The driver does not animate out of the car: they simply appear at the far door as a fleeing
pedestrian when the player starts entering. `placeDriverDoor` relies on `isDoorOpen` having written the tested door's
point into the shared `door` scratch vector, so the early returns leave the right point behind. It works but is subtle
to read.

**Where.** `enterExitCar.ts` (`startEntering`, `placeDriverDoor`, `releaseLockWhenFar`), `src/app/game.ts`
(`onCarjack`), [07 — Traffic](07-traffic.md).

---

## Car hits person and blast knockback

### Exact chassis-capsule contact, checked by hand each step

**Decision.** On foot, before `player.step`, `carImpact(cars)` runs. For each car within `IMPACT_RANGE`, it reads the
car's velocity at the player's position and tests the car's chassis box against the player's capsule with
`createPersonContact` (a shape-shape intersection from the vehicle module). Pedestrians use the same test.

**Why.** Cars and the player do not collide in the solver (see *Collision groups*), so contact has to be found by a
query. The stage 10 plan made it every car within range, not only the player's car, so traffic hurts too.

**Where.** `features/carHitsPerson/carImpact.ts`, `src/modules/vehicle/features/personContact/personContact.ts`.

### Knockback by closing speed, latched per car

**Decision.** A touching car knocks the player down when its *closing speed* exceeds `knockback.minRelativeSpeed`.
Closing speed is the car's velocity toward the player minus the player's own speed away from it, if they are running
away. The knock sets the player's velocity to the car's velocity times `knockback.carVelocityScale`, plus
`knockback.sideSpeed` away from the car's centre line and `knockback.liftSpeed` upward, and stuns them for
`knockback.stunSeconds`. Each car body can knock the player once per contact: the latch clears when the car stops
touching or leaves the range. The hit reports the closing speed to health.

While stunned, the player has no input, keeps flying with air drag (`knockback.airDrag`) instead of air control, and
collides only with the world.

**Why.** Stage 9 specified the shape of the knock (car velocity, a sideways push, a lift, a stun) and that the car
feels nothing. `c7611e3` ("closing-speed knocks, never stand inside the car") changed the test from the car's speed to
the closing speed, so running ahead of a slow car is not a hit. The same commit raised `carVelocityScale` above 1.
The commit body is empty, but the reason the subject suggests is that a player thrown slower than the car would stay
in front of the bumper and end up inside it. The latch stops one long contact from re-launching the player every step.
Colliding only with the world while stunned lets the thrown player fly clear of the car that hit them.

**Alternatives considered.** A ragdoll was out of scope (the stage 12 design lists ragdolls as a non-goal), and the
fall-and-get-up approach matches what pedestrians do ([08](08-pedestrians.md)).

**Where.** `carImpact.ts` (`knockBack`), `player.ts` (`knockBack`, the stunned branches of `step`), `config.ts`
(`knockback`).

### Slow cars push the player out or carry them

**Decision.** When a car touches the player but does not knock them down:
- If the car is slow (at or below `controller.pushMaxBodySpeed`) or already knocked the player during this contact,
  `pushOut` moves the player to the nearest free spot just outside the chassis box. It tries the four sides, nearest
  first, in the car's frame.
- Otherwise the car's velocity is added to the player's motion for that step (`player.carry`), so a car creeping into
  the player shoves them along.
- A stunned player is left alone.

**Why.** `c7611e3`: "never stand inside the car". Since the car ignores the capsule, without this a car could roll
over the player's position and leave them standing inside the bodywork, and the character controller cannot get out of
an overlap it did not cause.

**Trade-offs / costs.** `pushOut` is a teleport, so it is visible when it happens. It is meant for slow overlaps,
where the distance is small.

**Where.** `carImpact.ts` (`pushOut`, the returned function).

### Blast knockback

**Decision.** `knockBackFromBlast` throws a player on foot who is inside the blast radius away from the centre. The
horizontal speed falls linearly from the blast's speed at the centre to zero at the edge, the lift is
`knockback.liftSpeed`, and the player is stunned like a car hit. It reuses `player.knockBack`.

**Why.** The stage 12 design: "The player on foot gets the existing knockback, thrown away from the centre." The fire
slice reports blasts through a callback that `app` wires, so the vehicle module never imports the player
([05](05-vehicle.md)).

**Where.** `features/blastKnockback/blastKnockback.ts`, `src/app/game.ts` (`carFire.onBlast`).

---

## Health, death and respawn

### A shared health model with regeneration

**Decision.** Health is the game-agnostic model in `src/shared/health/health.ts`: a value from `max` to 0, `hurt`,
`refill`, and regeneration at `regenRate` per second once `regenDelay` seconds have passed since the last hurt. Two
curves turn violence into damage: `impactDamage` (nothing below `minSpeed`, all of it at `lethalSpeed`, a power curve
between) and `blastDamage` (all of it inside the lethal radius, nothing beyond the harm radius, linear between). The
player's slice wires three sources, each with its own curve in `features/health/config.ts`:

- **Hit by a car on foot:** the closing speed from `carImpact`, on the `carHit` curve.
- **Caught in a blast on foot:** distance to the blast, `blast` radii.
- **A crash while driving:** the car's velocity jump reported by `carDamage.onCrash`, on the `crash` curve, which has a
  higher threshold than car damage.

The HUD shows the value as a bar.

**Why.** The stage 12 design (`docs/superpowers/specs/2026-11-27-miami-drive-car-damage-and-health-design.md`) put one
model in `shared/` for the player and pedestrians, with their own configs. Regeneration was the builder's call,
recorded with its reason: "with no pickups or hospitals, the player would otherwise stay one hit from death for the
rest of the session." The crash threshold is set so "a car can smoke well before its driver is hurt". Falls do not
hurt, for now, and neither does swimming or a slow bump: the design lists these as anti-goals.

**Alternatives considered.** Pickups and hospitals were non-goals for the stage.

**Trade-offs / costs.** Tuning is by curves, not by events: the design's targets (about 30 km/h takes a large share,
about 60 km/h kills, standing next to an explosion kills) are reached by `minSpeed`, `lethalSpeed` and `exponent`. The
final review lowered `carHit.lethalSpeed` slightly (`8a3a9da`, "lethal speed"). The likely reason is that the planned
value sat just above 60 km/h (16.67 m/s), so a 60 km/h hit left a sliver of health instead of killing.

**Where.** `src/shared/health/health.ts`, `features/health/playerHealth.ts`, `features/health/config.ts`,
`src/app/game.ts` (`carDamage.onCrash`, `carFire.onBlast`).

### Death: collapse, fade, respawn, refill, fade in

**Decision.** `death.update` runs at the start of each frame. When health reaches zero it calls `enterExitCar.eject()`
and walks a small state machine: `collapsing` → `fadingOut` → `holding` → `fadingIn` → `idle`, with durations from
`config.ts` (`death`). The respawn and the refill happen during `holding`, while the overlay (a full-screen `div` in
`palette.glass`) is opaque. While `death.active`, the frame input is neutral and the player is immune to damage
(`createPlayerHealth`'s `isImmune`). A death that starts while one is running is ignored by construction: the state
machine only leaves `idle` from `idle`.

**Why.** The stage 12 design: control stops, the screen fades, and the player comes back on the nearest street "as R
does" with full health, while a car they were driving stays where it was. Doing the teleport behind an opaque overlay
hides the cut. The `collapsing` phase was added with the animated character (`a64fb5c`, "the same fall on death before
the fade") so the death animation is seen before the screen goes dark.

**Alternatives considered.** Death animations were a non-goal in stage 12, when the player was still a capsule; the
realistic player added one by reusing the knock-down clip.

**Trade-offs / costs.** The overlay is a DOM element owned by the player slice, not part of the HUD module. It needs no
HUD state, but it is one more place that touches the page.

**Where.** `features/death/death.ts`, `src/app/game.ts` (`createDeath`, the `NEUTRAL_INPUT` rule).

### Respawn on the nearest open street

**Decision.** `respawn()` asks the city's road index for the nearest road point that is clear of the current car (a
radius from the chassis size and the capsule) and passes `isOpenStreet`. It places the player there facing whichever
direction along the road is closer to their current facing (`closerHeading`), captures the snapshot and snaps the
camera. On the test track (no road index) it places the player where they stand. `hasFallen()` is true below
`FALL_LIMIT_Y` in the city. R on foot, death, and falling off the world all use it.

**Why.** The stage 9 plan reused the car reset's logic for the player. Keeping clear of the current car avoids
respawning into the car you just left. The camera snap goes through `cameraCut`, which also resets the post-processing
history, so temporal anti-aliasing does not smear the jump ([03](03-rendering.md)).

**Where.** `features/respawn/respawn.ts`, `src/app/game.ts` (`cameraCut`).

---

## The player model and animation

### A scanned character, rigged and animated with Mixamo

**Decision.** The capsule placeholder was replaced (`a64fb5c`) by a Renderpeople scan from Sketchfab, rigged with
Mixamo's auto-rigger and carrying Mixamo clips: idle, walk, jog, sprint, jump, fall, land, tread, swim, climb, fallBack,
getUp and the four boarding clips. `tools/player/build_player.py` assembles it in headless Blender. It copies the
scan's material back (Mixamo drops textures), scales the centimetre FBX to metres, and retargets each clip. The clips
rest in Mixamo's T-pose while the character rests in its scan's A-pose, so each clip is retargeted by baking
world-space bone rotations. The hips keep only their height, except in the boarding clips. The right-side boarding
clips were downloaded from Mixamo with its mirror option; the tool does not mirror anything.

**Why.** The owner's reprioritisation of 2026-11-27 put realism first. Stage 9 had deliberately done "physics and
interactions first, visuals later", so the controller was already complete when the visuals came. Stripping the hips'
travel matters because the game moves the character: as the tool's docstring says, "any travel baked into a clip would
drag the mesh off its collider". Full details and the licences are in [09 — Asset pipeline](09-asset-pipeline.md) and
`public/assets/ASSETS.md`.

**Where.** `tools/player/build_player.py`, `public/assets/player/`, `model/playerModel.ts` (`loadPlayerModel`).

### Loading: validate every clip, trim two

**Decision.** `loadPlayerModel` loads the glTF with Draco, finds every clip in `PLAYER_CLIPS` by name and throws if one
is missing. It cuts `climb` and `getUp` to the frame ranges in `FRAME_RANGES` with `AnimationUtils.subclip`, and builds
the boarding hips paths. The game loads it in parallel with the city and cars, behind the loading overlay.

**Why.** The comment on `FRAME_RANGES`: "Mixamo's ledge climb starts from a long hang and its get-up ends in a long
idle; the game only has room for the middle." Failing at load with a named clip is better than a missing animation
discovered mid-game.

**Where.** `model/playerModel.ts`, `src/app/game.ts` (`playerModelLoad`).

### The view: interpolate the body, offset the model

**Decision.** `playerView` has a root `Group` that lerps/slerps between the previous and current physics snapshots
by the frame's `alpha`. The character model is a child, lowered to the capsule's feet (`footY`) and turned by π because
the Mixamo character faces +Z while the player's forward is −Z. The model casts and receives shadows. While boarding,
the model's offset follows the hips instead (see *The animated boarding*).

**Why.** Interpolation is the standard fix for a 60 Hz simulation rendered at any frame rate ([01](01-foundations.md)).
Keeping the facing correction and foot offset on a child keeps the root equal to the physics pose.

**Where.** `model/playerView.ts`, `model/playerSnapshot.ts`.

### Clip choice from state, with speed measured from what the viewer sees

**Decision.** Each frame, `playerView` measures the root's horizontal speed from its interpolated displacement,
smooths it exponentially (`SPEED_SMOOTHING`) and caps it at `MAX_TRACKED_SPEED`. It passes the speed with the body's
`motion` (`ground`, `air`, `swim`, `climb`), `stunned`, `dead` and "rising" to the animator, whose `pick` chooses in
priority order:

| Condition | Clip |
|---|---|
| dead or stunned | `fallBack` |
| climbing | `climb` |
| swimming | `swim` above a small speed, else `tread` |
| in the air and rising | `jump` |
| in the air longer than the fall delay, not rising | `fall` |
| just recovered from a knock-down, settled | `getUp` (once) |
| landed after a long enough airtime, settled | `land` |
| still in `getUp` or `land` and settled | keep it until it finishes |
| otherwise | `idle` / `walk` / `jog` / `sprint` by speed thresholds |

**Why.** Measuring the displayed motion, not the controller's velocity, means the animation shows what the character
really does: running into a wall shows idle, not a jog on the spot (an inference). The cap exists because, as the
comment says, "teleports (respawn, leaving a car) would otherwise read as a sprint for a few frames". Locomotion is
picked by speed bands, so the walk clip appears naturally while accelerating, decelerating or with a half-pushed stick,
even though the keyboard has no walk key.

**Where.** `model/playerView.ts` (`sync`), `model/playerAnimator.ts` (`pick`, `groundClip`, `locomotion`).

### Fall delay

**Decision.** The air clips wait `FALL_DELAY_SECONDS` of airtime before `fall` plays (a jump plays `jump` at once
because it is rising). `land` plays only after more than `LANDING_MIN_AIR_SECONDS` in the air, and only when the
player has stopped.

**Why.** The comment: "Stepping off a kerb or running down the beach leaves the ground for a few frames; only a longer
drop is a fall." Snap-to-ground does not catch every frame. Without the delay the character would flash a fall pose at
every kerb. Requiring the player to be settled for `land` keeps a running landing flowing into the run.

**Where.** `model/playerAnimator.ts`.

### Crossfades and one-shots

**Decision.** `play(name)` fades the current action out and the new one in over `FADE_SECONDS`, or the shorter
`QUICK_FADE_SECONDS` for jump and land transitions and for entering a boarding clip. Clips in `ONE_SHOTS` (jump, land,
climb, fallBack, getUp and the boarding clips) are `LoopOnce` with `clampWhenFinished`, so they hold their last pose
instead of snapping back. `finished()` tells `groundClip` when a held `land` or `getUp` may give way to locomotion.

**Why.** Crossfading through three.js's `AnimationMixer` blends the outgoing and incoming poses, so state changes do
not pop. The jump needs a short fade or the take-off reads late. Clamping is what lets `fallBack` lie still through a
stun or a death.

**Trade-offs / costs.** A state machine in code, not a blend tree. There is no blending between jog and sprint by
speed, only a switch at a threshold with a fade.

**Where.** `model/playerAnimator.ts` (`play`, `ONE_SHOTS`).

### Playback rates fitted to the simulation

**Decision.** After choosing a clip, the animator sets its time scale:
- **Locomotion and swim cycles:** speed divided by the clip's `NATURAL_SPEED` (the m/s each in-place Mixamo cycle
  covers at its authored rate), clamped to `MIN_CYCLE_RATE`–`MAX_CYCLE_RATE`.
- **`climb`:** stretched to last exactly `swim.climbSeconds`, the scripted arc's duration.
- **`fallBack`:** stretched over `knockback.stunSeconds` when knocked, so the player is down for the whole stun; its
  natural rate when dead.
- **`getUp`:** a fixed speed-up (`GET_UP_RATE`).

**Why.** Matching the cycle rate to the ground speed keeps the feet from sliding. The clamp stops the cycle from
turning into slow motion or a blur at the edges of a band. Fitting the one-shots to the simulation's timers keeps the
pose and the physics in agreement: the character gets up when control returns, and reaches the top of the ledge when
the body does.

**Where.** `model/playerAnimator.ts` (`update`).

### Get up after a knock-down, not after a death

**Decision.** When `fallBack` ends because the stun ended, the animator marks the player as "was down" and plays
`getUp` once they are settled. If `fallBack` ends because a death ended (health refilled at respawn), it does not.

**Why.** The comment: "A respawn after dying starts on its feet; only a knock-down gets up." The respawn happens behind
the overlay, so the character should appear standing when the screen fades back in.

**Where.** `model/playerAnimator.ts` (`wasDown`, `wasDead`).

### Lifting the swim stroke to the surface

**Decision.** While the `swim` clip plays, the model is raised by `SWIM_LIFT`, eased in and out at `LIFT_RATE`.

**Why.** The comment: "The swim stroke lies flat at hip height, which floats lower than a treading head; lift it to
the surface." The physics spring holds the capsule at one depth for both treading and swimming. The offset is visual
only, so it lives in the view.

**Where.** `model/playerView.ts`.

---

## Debugging the player

### Live config, a health folder, and a car launcher

**Decision.** `addDebugControls` adds a `Player` folder built from `defaultPlayerConfig` (editable live except
`capsule`), a `Vida` subfolder with read-only health, `Ferir 25` and `Curar` buttons and the health config, and a
`Lançar carro no jogador` button.

**Why.** The stage 9 plan required every tuning value to be editable in the panel. The launch button exists because,
in the plan's words, "the player is inactive while driving, so the only way to see a hit in the browser is to send the
empty car at the player". It now launches the nearest car (stage 10). The health buttons are the stage 12 plan's debug
requirement.

**Where.** `features/debug/debugControls.ts`, `src/modules/debug/features/launchCar/launchCar.ts`.
