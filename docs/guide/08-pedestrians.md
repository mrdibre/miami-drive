# 08 — Pedestrians

The people on South Beach's sidewalks. This chapter covers how they walk the walkway graph, cross streets, react to
danger, get knocked down and get back up, take damage and die, appear and disappear around the player, and how a crowd
of skinned, animated people is drawn for a handful of draw calls. How the walkway graph is *built* (sidewalk offsets,
corner joins, crosswalks, footpaths) is in [02 — City data pipeline](02-city-data-pipeline.md); how the avatars and
clips are prepared in Blender is in [09 — Asset pipeline](09-asset-pipeline.md). Pedestrians interact closely with
traffic, so [07 — Traffic](07-traffic.md) is useful context.

## How pedestrians work

Everything lives in `src/modules/pedestrians/`:

```
pedestrians.ts (composer: the state machine, alarm spread, blocking, the public API)
├── model/
│   ├── walkwayGraph.ts   edges, node incidence, sampling, nearest point, 50 m grid
│   ├── pedestrian.ts     the pooled state, the kinematic capsule, snapshots
│   ├── surroundings.ts   a per-step snapshot of every car (position, velocity, facing)
│   └── groundProbe.ts    a short downward ray for the ground height
└── features/
    ├── walking/          moving along edges, choosing at nodes, turning, following the ground
    ├── crossing/         when a crosswalk may be started
    ├── fleeing/          threat detection and running away along sidewalks
    ├── knockdown/        car contact, the ballistic arc, landing, blasts, damage
    ├── rejoining/        getting up, walking back to the graph, bolting
    ├── spawning/         the ring around the player, recycling, claiming a body for a carjacked driver
    ├── view/             the crowd renderer (models, poser, material, animator, view)
    └── debug/            the Pedestrians folder
```

The simulation runs in the fixed step, right after traffic, before `world.step()`. `app/game.ts` hands it a
`PedestrianWorld`: the active car list, the signal query from traffic, the player's position and whether they are
driving, and the list of *threats* (burning cars). Pedestrians may import traffic, vehicle and city; traffic never
imports pedestrians. It only sees them as circles that `game.ts` copies into its obstacle list (see
[07](07-traffic.md#people-are-obstacles-fed-in-by-the-app)).

Each pedestrian is in one state:

```mermaid
stateDiagram-v2
  [*] --> walking: spawned
  walking --> fleeing: threat, alarm, corpse
  fleeing --> walking: flee time over
  walking --> airborne: hit by car / blast
  fleeing --> airborne: hit by car / blast
  walking --> returning: pushed off the path by a slow car
  airborne --> lying: lands, health > 0
  airborne --> dead: lands, health = 0
  airborne --> stranded: too long in the air / in water
  lying --> returning: walkway point in reach
  lying --> bolting: no point, but a clear direction
  lying --> stranded: nowhere to go
  returning --> fleeing: reached the walkway (rejoins graph)
  bolting --> stranded: ran its time / hit a wall
  stranded --> [*]: recycled when hidden
  dead --> [*]: recycled when hidden
```

`walking` and `fleeing` are *on the path*: the pedestrian's position is always a point on a walkway edge. Every other
state moves freely in the world.

---

## Walking the graph

### Pedestrians live on an offline walkway graph, not a navmesh

**Decision.** Walking pedestrians are not physics objects. Each one sits on an edge of the walkway graph at a distance
along it, with a direction (`forward`) and a speed. Moving is advancing that distance; at a node it picks another edge.
The world position is sampled from the edge each step.

**Why.** The pedestrians spec chose this approach ("A walkway graph built offline, with simple kinematic pedestrians")
because it is "cheap, predictable, and keeps them off the road by construction". The spec's anti-goal was explicit:
the stage fails if "pedestrians walk into the street outside a crossing". A pedestrian that can only be on a sidewalk,
crosswalk or footpath edge cannot wander into traffic.

**Alternatives considered.** The spec recorded two. **Free-roaming character controllers** were rejected: "they would
cost a KCC per pedestrian, need a navmesh to stay off the road, and would add frame-time risk." **Rapier ragdolls on
hit** were rejected by the owner, who chose "fall and get up" over a ragdoll or staying down; a ragdoll remained "a
candidate for the visual stage" and was not picked up when the visuals were done (the fall and get-up clips were used
instead, see below).

**Trade-offs.** Pedestrians walk sidewalk centrelines in single file; there is no lateral spreading, overtaking or
grouping. Anything that throws them off the graph needs its own free-movement code (knockdown, rejoining, below).

**Where.** `src/modules/pedestrians/features/walking/walking.ts`, `model/walkwayGraph.ts`.

### A routing callback decides at each node, and can say "wait"

**Decision.** `walking.step(p, dt, speed, route)` advances the pedestrian by `speed·dt`, crossing up to
`MAX_NODES_PER_STEP` nodes. At each node it asks a `Route` callback which edge to enter next. A normal walker's route
(`walkRoute`) picks a random edge other than the one it came from (unless the node is a dead end); a fleeing walker's
route (`fleeRoute`) picks the sidewalk edge leading furthest from the threat. A route may return `-1`, meaning "wait at
the end of this edge", which is how pedestrians wait at the kerb.

**Why.** One movement routine serves every behaviour, and the behaviours (crossing rules, fleeing) stay in their own
slices. Random choices at corners were the spec's walking goal ("pick a random way at each corner"). The node incidence
list (`indexIncidence`, a compressed adjacency array built at load) makes "edges at this node" a slice of an array.

**Where.** `walking.ts` (`step`, `randomEdge`, `enter`), `pedestrians.ts` (`walkRoute`, `fleeRoute`, `enterOrWait`).

### Heights come from the edges, refined by a sparse ground probe

**Decision.** Each walkway edge carries a `y` (kerb height for sidewalks, street level for crosswalks). The actual
ground height comes from `createGroundProbe`, a downward ray from just above the expected height, with short reach,
against static world colliders only. It is cast only after the pedestrian has travelled `ground.probeSpacing`, and
the pedestrian's height eases toward the result at `ground.climbRate` instead of snapping.

**Why.** Pedestrians must stand on the real ground: on kerbs, on sloped paths, on the beach. Casting a ray every step for
every pedestrian is wasteful when the ground rarely changes within a stride. Easing turns the kerb step at a crosswalk
end into a short climb instead of a pop. The ray excludes dynamic bodies so pedestrians don't climb onto cars or fallen
lamp posts.

**Trade-offs.** Between probes, height can lag the true ground by a few centimetres. The probe's short reach means a
missing hit falls back to the edge's `y`.

**Where.** `model/groundProbe.ts`, `walking.ts` (`step`, `join`).

### Each pedestrian has a kinematic capsule that only the player collides with

**Decision.** Every pooled pedestrian owns a kinematic position-based Rapier body with a capsule collider in the group
`GROUP_PEDESTRIAN`, which interacts with the player only (`PEDESTRIAN_COLLISION_GROUPS`). Walking moves it with
`setNextKinematicTranslation`. Cars do not collide with it physically; car contact is computed by hand (knockdown).

**Why.** The spec: "Each pedestrian has a light kinematic capsule so the player can't walk through it." A kinematic body
is moved by code, not by forces, so it pushes the player's character controller but is never pushed itself. Letting cars
collide physically would make Rapier resolve car-against-capsule contacts, and a kinematic capsule is an immovable wall
to a car. Handling car contact by hand lets the game decide what happens (push aside, or launch).

**Trade-offs.** Two collision models live side by side: Rapier for the player, a custom chassis-vs-capsule test for
cars. That test is shared with the player's own knockback (`createPersonContact` in the vehicle module) so it is not
duplicated, as the spec required.

**Where.** `model/pedestrian.ts`, `src/shared/physics/collisionGroups.ts`, `src/modules/vehicle/` (`createPersonContact`).

---

## Crossing streets

### Cross on red, or when no car is coming

**Decision.** When a walker's next edge is a crosswalk, `enterOrWait` makes it wait at the kerb until
`crossing.mayStart` agrees:

- never while a car overlaps the crosswalk (each crosswalk piece is clipped against every car's box, `carAcross`);
- at a signalled crosswalk, only when the *crossed road's* signal group is `red`;
- at an unsignalled one, only when no car is within `crossing.nearRadius` of its middle, and no car within
  `crossing.clearRadius` is approaching the middle faster than `crossing.approachSpeed`.

Once started, a crossing is always finished. After waiting `crossing.maxWait`, the pedestrian gives up and takes a
sidewalk edge instead.

**Why.** The spec's crossing goals, made concrete in the stage 11 plan. Crossing on the crossed road's red (rather than
on a pedestrian "walk" phase) uses the same `signalState` traffic uses, so cars and people can never both have
priority. Finishing a started crossing avoids people freezing in the middle of the road. The patience limit keeps a
pedestrian from waiting forever at an unsignalled crossing on a busy road. The traffic sim in stage 11 counted crossings
started on a non-red signal and car–pedestrian contacts, both required to be zero.

**Trade-offs.** A crossing started just before the light changes may still be in progress on green; traffic brakes for
people in its path, so this is safe but can hold a car briefly. Ambiguous crosswalks were made unsignalled at build time
(commit `ff23c4d`), so they use the gap rule.

**Where.** `features/crossing/crossing.ts`, `pedestrians.ts` (`enterOrWait`, `walkRoute`), `model/surroundings.ts`
(`carAcross`).

### A per-step snapshot of the cars

**Decision.** At the start of each pedestrian step, `surroundings.read(world)` copies every car's position, velocity and
facing into typed arrays, and notes which car is the player's when they drive. Box tests (`carAt` for a point,
`carAcross` for a segment, using slab clipping in the car's local frame) read those arrays.

**Why.** Many pedestrians ask questions about the same cars every step; reading Rapier's body state (which crosses into
WASM) once per car per step, instead of per question, is cheaper. The arrays grow only when the car list grows, so no
allocation per step.

**Where.** `src/modules/pedestrians/model/surroundings.ts`.

### Blocked pedestrians stop, then turn back

**Decision.** A walker stops when the player on foot is just ahead of it, or when a car's box is just ahead
(`isBlocked`). If it stays blocked longer than `blocked.turnBackSeconds`, it reverses direction on its edge.

**Why.** Pedestrians share sidewalks with the player and with cars that drive onto them. Stopping prevents walking
through the player (the capsule would push them) and into cars; turning back means a parked car across the sidewalk
doesn't trap a pedestrian forever. Reason for the exact rule not recorded beyond the code.

**Where.** `pedestrians.ts` (`isPlayerAhead`, `isCarAhead`, `move`).

---

## Fleeing

### Flee only from cars on a collision line, from the player on the sidewalk, from fire and from corpses

**Decision.** A pedestrian on the path starts fleeing when:

- a car within `flee.threatRange` is moving faster than `flee.closingSpeed`, closing on it at least that fast, and its
  line of travel passes within the car's half-width plus the pedestrian's radius plus `flee.lineMargin`;
- the player's car is on a sidewalk (within `flee.sidewalkMargin` of a sidewalk edge, found by `fleeing.scan`) and
  within `flee.sidewalkRange`;
- a threat (a burning car) or a dead pedestrian is within `flee.threatRadius`.

Fleeing lasts `flee.seconds` at `flee.speed`, renewed while the threat persists. The pedestrian faces away from the
threat on its current edge, and at each node takes the sidewalk edge whose far end is furthest from the threat; it never
takes a crosswalk while fleeing.

**Why.** The spec: "a fast car heading at them, or the player's car on the sidewalk, makes everyone nearby run away."
The first version fled from any fast nearby car, and people ran from ordinary traffic passing on the road; commit
`1245dda` ("pedestrians flee only from cars on a collision line") added the line test. Never crossing while fleeing keeps
panicking people out of the road. Burning cars and corpses were added in stage 12: the damage spec says "A burning car
makes nearby pedestrians run" and "Nearby pedestrians flee from [dead pedestrians]".

**Trade-offs.** Fleeing is constrained to the graph, so people run along sidewalks rather than straight away. A fleeing
pedestrian whose threat moves more than `THREAT_SHIFT` re-evaluates which way to face; smaller moves don't make it
turn back and forth.

**Where.** `features/fleeing/fleeing.ts`, `pedestrians.ts` (`startFleeing`, `step`).

### Alarm spreads one hop per step

**Decision.** Each step, pedestrians who found a threat themselves are marked `alarmed`; then each alarmed pedestrian
makes every on-path pedestrian within `flee.spread` flee from the same threat point.

**Why.** "Everyone nearby runs away" (spec). Spreading only from directly alarmed people, not from people who were
themselves alarmed by spreading, keeps the panic local, rather than a chain reaction across the whole ring in one step.
Since a fleeing pedestrian keeps its threat but is not re-marked as `alarmed` the next step unless it sees the threat
itself, the panic does not cascade over later steps either.

**Where.** `pedestrians.ts` (`spreadAlarm`, `step`).

---

## Knockdown

### Contact by hand: push aside when slow, launch when fast, latched per car

**Decision.** After movement, `knockdown.pushedAside` checks every car within reach with the shared chassis-vs-capsule
test. For a touching car it computes the *closing speed*: the car's velocity at the pedestrian toward them, minus the
pedestrian's own speed away. Above `knockdown.minRelativeSpeed` the pedestrian is launched. Below it, they are pushed
to the nearest face of the car's box, plus a margin. The car that knocked a pedestrian is remembered (`knockedBy`) and
does not launch them again while still touching. It only pushes, sideways. A walking or fleeing pedestrian that gets
pushed has left its edge, so it goes through the same recovery as after a fall (`headAwayFromThreat`: return to the
walkway, bolt, or stand; see below).

**Why.** The stage 11 plan spelt out these rules. The latch is the review focus "Hit while already down or in the air:
A knocked pedestrian is not re-launched every step while a car rests on it. Use a per-car latch like `carImpact`'s."
Subtracting the pedestrian's own retreat speed means someone walking away from a slowly rolling car isn't launched.
Pushing to the nearest face is the cheapest way to keep a pedestrian from ending inside a car.

**Where.** `features/knockdown/knockdown.ts` (`pushedAside`, `closingSpeed`, `pushOut`, `launch`), `pedestrians.ts`
(`collide`).

### A ballistic arc ray-cast against the world, not a physics body

**Decision.** A launched pedestrian gets the car's velocity times `knockdown.carVelocityScale`, plus `sideSpeed` away
from the car's centreline, plus `liftSpeed` upward, and becomes `airborne` with its Rapier body disabled. Each step it
integrates gravity and casts a ray along the step's motion (from slightly above, `RAY_LIFT`) against static world
colliders:

- hitting ground (normal mostly up) lands it: `lying` if alive, `dead` if not;
- hitting a wall stops horizontal motion and backs off by the capsule radius, unless a second ray shows it is cornered,
  in which case it stops just short of the wall;
- more than `MAX_AIR_SECONDS` in the air, or falling below the water level, ends the flight as `stranded` (or `dead`).

**Why.** The spec: "Knocked-down pedestrians follow a short ballistic arc." A short arc is easy to make safe: the review
focus required it to land "on the ground, never inside a building or below the street. Ray-cast the arc against the
world." The wall handling came from commits `d85c806` ("knocked pedestrians land safely and find their way back") and
`248c168` ("wall-safe landings, water, stranded off the lanes"), after pedestrians thrown at walls ended up inside
buildings. The air-time limit catches arcs that never find ground (thrown off the map, into the sea).

**Alternatives considered.** A dynamic Rapier body for the flight, or a full ragdoll; the owner rejected ragdolls (see
above), and a dynamic body would need tuning to avoid tunnelling through thin walls at launch speeds.

**Trade-offs.** The arc ignores other cars and dynamic objects: a thrown pedestrian passes through cars. The body is
disabled while airborne and lying, so the player can walk through a person on the ground.

**Where.** `knockdown.ts` (`throwFrom`, `fly`, `land`, `fall`).

### Fall, lie, get up, then rejoin the walkway or bolt

**Decision.** A `lying` pedestrian waits `knockdown.downSeconds`, then `headAwayFromThreat` decides where to go:

1. **Returning.** `rejoining.aim` searches for the nearest walkway point within `knockdown.returnRadius` that has a clear
   line of sight (a horizontal ray at chest height). It prefers sidewalks over crosswalks, and points away from the
   threat, falling back progressively: away and sidewalk, any direction and sidewalk, away and any edge, any. The
   pedestrian rises (`riseSeconds` counts up to `knockdown.riseSeconds`), walks straight to the point at flee speed,
   rejoins the graph, and flees.
2. **Bolting.** If no point is reachable, `rejoining.bolt` tries five directions around "away" (straight, ±45°, ±90°) and
   runs straight in the first one clear for a couple of metres, for `flee.seconds` or until it meets a wall.
3. **Stranded.** If nothing works, or after bolting, the pedestrian stands where it is.

**Why.** The owner chose "fall and get up" (spec), and the spec's knockdown goal ends with "gets up and runs". The plan's
first version allowed returning only to a point within 3 m. In practice people were thrown further, so the radius grew
and line of sight was added so nobody walks through a wall to reach a sidewalk (commit `d85c806`). Bolting and stranded
exist for pedestrians thrown somewhere with no reachable walkway (a parking lot, behind a building). They cannot rejoin
the graph, so they act plausibly and wait to be recycled out of view.

**Trade-offs.** Stranded pedestrians stand still until hidden; they don't obstruct traffic (`obstructsTraffic` is false
for them), so a car will not wait behind one but may hit it again (they are still subject to `pushedAside`).

**Where.** `features/rejoining/rejoining.ts`, `pedestrians.ts` (`advance`, `headBack`, `stand`, `rejoin`).

### The carjacked driver uses the same path

**Decision.** `spawnFleeing(x, z, awayX, awayZ)` claims a pedestrian body, places it at the given door, sets its threat
just behind it (opposite the away direction) and runs `headBack` with `carjack.returnRadius`: return to the nearest
walkway and flee, or bolt, or stand. `spawning.claim` takes an idle body if the ring is under target; otherwise it reuses
the hidden walker farthest from the door, and only if none exists does it exceed the target.

**Why.** From the spec: "taking a traffic car makes its driver step out of the door and flee." Reusing the knockdown
recovery path means a carjacked driver behaves like someone who just got up. Reusing a hidden walker keeps the count at
target, as the plan asked ("If the pool is full, it reuses the hidden walking pedestrian furthest from the player").
Stage 12 reused this for drivers leaving stalled or burning cars.

**Where.** `pedestrians.ts` (`spawnFleeing`), `features/spawning/spawning.ts` (`claim`), `src/app/game.ts` (wiring
`onCarjack` and traffic's `onDriverOut`).

### Which pedestrians block traffic

**Decision.** After each step, `obstructsTraffic` is set to false for `stranded` pedestrians, and for `dead` ones lying
within `flee.sidewalkMargin` of a sidewalk. Everyone else, including lying, airborne, returning and bolting pedestrians,
blocks traffic. `game.ts` passes only blocking pedestrians to traffic perception.

**Why.** The stage 11 review focus: "A pedestrian standing in a lane must not freeze traffic for good." Pedestrians only
stand still on sidewalks or at crossing ends, except stranded and dead ones, which may be anywhere. A stranded one is off
the lanes by definition (it could not find the graph). For the dead, the damage spec said they "are no longer traffic
obstacles once off the lanes, like stranded ones are today". A body lying in the road still stops cars until it is
recycled out of view.

**Where.** `pedestrians.ts` (`step`), `src/app/game.ts`.

---

## Health and blasts

### Pedestrian health uses the shared damage curves, without regeneration

**Decision.** Each pedestrian has a `health` number, reset to `health.max` on spawn. A car launch subtracts
`impactDamage(closingSpeed, health.curve, max)`, a curve from zero damage at `minSpeed` to full at `lethalSpeed`, shaped
by an exponent. A blast subtracts `blastDamage(distance, lethalRadius, harmRadius, max)`: full inside the lethal radius,
falling linearly to zero at the harm radius. Pedestrians never heal. A pedestrian whose health reaches zero lands as
`dead` and stays lying, and is recycled once hidden.

**Why.** From the stage 12 damage spec: "A car hit or a blast takes health, in proportion to its violence", "Pedestrians
don't heal", and "a dead pedestrian simply stays lying down" (no blood, gore or death animations, a spec non-goal).
"Pedestrians have their own config values, defaulting to the same curve as the player", so the curve functions live in
`shared/health` and both modules use them.

**Trade-offs.** The player uses the shared `createHealth` model (with regeneration); pedestrians keep a bare number,
since without regeneration the model would add nothing. So "one health model for both" (the spec's wording) is true for
the damage curves but not for the state object.

**Where.** `src/shared/health/health.ts`, `knockdown.ts` (`throwFrom`, `blast`), `config.ts` (`health`).

### Blasts reuse the knockdown launch

**Decision.** `pedestrians.blast(x, z, radius, speed)` launches every active pedestrian within `radius` straight away
from the centre at `speed · (1 − d/radius)`, with the usual lift, through the same `throwFrom` as a car hit.

**Why.** The stage 12 plan: "a pedestrian within `radius` is knocked down with the existing knockdown launch". One
airborne path means blasts get the same safe landing, wall handling, getting up and death rules for free. The blast is
reported by the vehicle's fire slice through a callback `app` wires, so vehicle never imports pedestrians.

**Where.** `knockdown.ts` (`blast`), `pedestrians.ts` (`blast`), `src/app/game.ts`.

---

## The spawning ring

### A fixed pool, spawned out of view by sidewalk length

**Decision.** `createPedestrians` creates `MAX_PEDESTRIANS` pedestrians up front, each with its disabled body. Each frame
`updateRing` recycles what it may and, if under target, `trySpawn` tries a few random points: candidate sidewalk edges
within `ring.spawnMax` are laid end to end by cumulative length, a random distance along that total picks the point
(binary search), and the point is accepted if it is beyond `ring.spawnMin` and outside the camera frustum. The target
comes from the quality preset (`pedestrians` in `rendering/quality.ts`). The pool size equals the highest preset's count.

**Why.** Same reasons as the traffic pool ([07](07-traffic.md#a-fixed-pool-created-at-start)): no creation cost while
playing, and disabled bodies cost nothing. Sampling by length spreads people evenly per metre of sidewalk. Only
sidewalks are spawn candidates, so nobody appears on a crosswalk.

**Where.** `features/spawning/spawning.ts`, `config.ts` (`MAX_PEDESTRIANS`, `ring`).

### Recycle only what is hidden, and only when it is safe

**Decision.** A pedestrian is recycled when it falls below the water level (always), or, when hidden: if stranded or
dead, if beyond `ring.despawnAlways`, or, for walkers only, if beyond `ring.despawnHidden` or surplus to the target.
Fleeing, airborne, lying, returning and bolting pedestrians are kept unless hidden and beyond `despawnAlways`.

**Why.** The stage 11 review focus: "A fleeing, knocked-down or carjacked pedestrian in view is never recycled." Keeping
mid-event pedestrians even when hidden nearby means the player can turn around and still see the person they knocked
down. Water is the exception, since a pedestrian in the sea has no way back (commit `248c168`).

**Where.** `spawning.ts` (`isRecyclable`, `updateRing`).

---

## Drawing the crowd

The pedestrians started as instanced capsules with a chest marker, in palette colours (stage 11's "all physics and
interactions before visuals" order). Commit `5a3042f` replaced them with realistic people: Microsoft Rocketbox avatars
(MIT), walking with Rocketbox clips and falling and getting up with the player's Mixamo clips. This section explains how
that crowd is drawn. No plan or spec was written for this change; the reasons below come from the commit, the README,
the code comments and the build script's docstring, and inferences are labelled.

```mermaid
flowchart LR
  subgraph cpu [CPU, every frame]
    A[crowdAnimator<br/>clip + time + blend<br/>per pedestrian] --> B[crowdPose.pose<br/>blend bone rotations]
    B --> C[crowdPose.write<br/>forward kinematics →<br/>skinning matrices]
    C --> D[(current bone texture<br/>one row per pedestrian)]
    D -. copied at the start of<br/>the next frame .-> E[(previous bone texture)]
  end
  subgraph gpu [GPU]
    D --> F[CrowdMaterial vertex stage<br/>row = crowdSlot attribute]
    E --> F
    F --> G[one instanced draw<br/>per avatar on screen]
  end
```

### Instanced skinning from a CPU-posed bone texture

**Decision.** Each avatar is one `Mesh` whose geometry is an `InstancedBufferGeometry` sharing the avatar's vertex
attributes, plus one per-instance attribute, `crowdSlot`. Every frame, the CPU computes, for every active pedestrian,
the final skinning matrix of every bone (the bone's world matrix times its bind inverse, times the pedestrian's own
world transform), and writes the top three rows of each (an affine 3×4 matrix, three RGBA float texels,
`BONE_TEXELS`) into one row of a float `DataTexture`. The row index is the pedestrian's pool index. For each avatar,
the view lists which pool rows wear it this frame in `crowdSlot` and sets `instanceCount`. The vertex shader
(`CrowdMaterial`) fetches the four bones a vertex is weighted to from its instance's row with `texture.load` (an exact
texel fetch, no filtering) and blends the four transformed positions. The meshes stay at the origin with no instance
matrices: the world transform is already inside the skinning matrices.

**Why.** The README states the goal: "the crowd costs a draw call per avatar on screen rather than one per person". The
pedestrians spec required that pedestrians are "drawn as instanced meshes, so their draw cost doesn't grow with their
number", and the stage 11 plan's performance constraint was that "Pedestrians add a constant number of draw calls
whatever their count". Rendering realistic skinned people had to keep that property. Putting the instance transform
into the matrices means the shader does exactly what ordinary skinning does, four matrix-vector products and a weighted
sum, and nothing more.

**Alternatives considered.** None are recorded for this change. The ones a reader should know about:

- **One `SkinnedMesh` per pedestrian** (how three.js normally does it, and how the player is drawn, with an
  `AnimationMixer`; see [06](06-player.md)). See the next decision.
- **Vertex animation textures** (baking every clip's vertex positions into textures and sampling them on the GPU). These
  need no CPU posing, but take memory per avatar per clip, cannot blend two clips or scrub a clip to match simulation
  time cheaply, and can't rescale a pelvis per avatar (inference).
- **Posing on the GPU** in a compute pass. This removes the CPU cost, but would move clip sampling, blending and forward
  kinematics into WGSL compute code (inference: more machinery than the crowd size needs).

**Trade-offs.**

- **CPU cost.** Every active pedestrian is posed every frame: a quaternion blend per bone, then a forward-kinematics
  matrix chain per bone. This is why the build folds the face bones into the head. Its docstring: "nothing animates
  them, which keeps the skeleton small enough for the game to pose every pedestrian on the CPU."
- **Upload cost.** Both bone textures are re-uploaded every frame (current, plus the previous-frame copy).
- **No per-person culling.** Each avatar mesh has `frustumCulled = false`, because "every instance is placed by its
  skinning rows, so the mesh's own bounds say nothing about where it is drawn" (code comment). Every active pedestrian is
  posed and its vertices processed even when off screen. The ring keeps them near the player, which bounds the waste.
- **Draw calls per avatar.** The count is per avatar *in view* (`mesh.visible = count > 0`), and every pass that draws
  the meshes (shadow maps included, since they cast shadows) repeats it.

**Where.** `src/modules/pedestrians/features/view/pedestrianView.ts` (`boneTexture`, `instanced`, `sync`),
`crowdMaterial.ts`, `crowdPose.ts` (`write`).

### Why not a `SkinnedMesh` per person

**Decision.** The crowd uses no `SkinnedMesh`, `Skeleton` or `AnimationMixer` at run time. The loader reads the
glTF skinned meshes only to extract geometry, bind matrices and rest bones, and then discards three's skinning objects.

**Why.** The commit and README give the main reason: one draw call per avatar rather than one per person. A
`SkinnedMesh` is a separate object with its own draw call (and its own shadow draw), and three.js cannot instance a
skinned mesh with a different pose per instance. Beyond draw calls, the costs below are inferences from how three.js
works rather than recorded measurements. Each `SkinnedMesh` keeps its own `Skeleton`, with bone `Object3D`s whose
matrices three updates in the scene graph traversal, and its own bone texture upload. Each `AnimationMixer` resolves
property bindings and blends tracks through a general, object-oriented path. A flat, preallocated pose loop over
typed arrays does the same work with no per-object overhead or garbage, which matters for a game that allocates
nothing per frame in hot paths.

**Trade-offs.** The crowd cannot use three's animation tooling (mixers, actions, crossfades); the small animator below
replaces exactly what it needs. Debugging a pose means reading matrices, not inspecting a scene graph.

**Where.** `crowdModels.ts` (`avatarOf`), `pedestrianView.ts`.

### Previous-frame rows feed TRAA's velocity buffer

**Decision.** Two bone textures exist: `current` and `previous`. At the start of each `sync`, the whole current texture
is copied into the previous one, then current rows are rewritten. `CrowdMaterial.setupPosition` skins the regular
position and normal from `current` and, when the renderer is building the velocity pass (`needsPreviousData()`), also
skins `positionPrevious` from `previous`. When a pool slot gets a new person (`restyled`), its previous row is
overwritten with the current one.

**Why.** On the Média and Alta presets, anti-aliasing is TRAA (temporal reprojection anti-aliasing; see
[03 — Rendering](03-rendering.md)). It blends each pixel with where that surface was last frame, using a *velocity
buffer*: per pixel, the screen-space motion from the previous frame. three computes velocity from each vertex's current
and previous position, and for ordinary objects it knows the previous model matrix. Here the motion lives inside the
bone texture, so three cannot know it; without the previous rows, a walking person's limbs would report zero velocity
and TRAA would smear them into ghost trails. The stage 13 plan listed this explicitly: "instanced pedestrians, traffic
cars and the player all need correct motion vectors, or TRAA smears them." Copying the current row into the previous
one on restyle stops a recycled slot (a person spawned far away in a row that held someone else) from reporting a huge
false motion for one frame.

**Trade-offs.** Double texture memory and upload. The copy-then-rewrite order means the previous texture is always the
last *rendered* pose, which is what velocity needs, even when several fixed steps ran in between.

**Where.** `crowdMaterial.ts` (`setupPosition`), `pedestrianView.ts` (`sync`), `src/modules/rendering/postProcessing.ts`
(the velocity MRT and TRAA).

### One shared Biped skeleton, with a pelvis rescale per avatar

**Decision.** All clips live on one bare rig in `pedestrian-clips.glb`. At load, `skeletonOf` takes the bone list from
that rig in depth-first order from the pelvis, so every parent comes before its children. Each avatar's `skinIndex` is
remapped from its own joint order to that canonical order (GLTFLoader suffixes duplicate node names, which the loader
strips with `UNIQUE_SUFFIX`). When posing, every bone takes its *rotation* from the clip but keeps the avatar's own rest
*offset* from its parent. Only the pelvis takes a translation from the clip, scaled by `pelvisScale` (the avatar's
pelvis height divided by the clip rig's).

**Why.** The build script's docstring: "every Rocketbox avatar shares the Biped skeleton, so a clip's bone rotations fit
them all and only the pelvis height is rescaled." Rotations are proportion-independent; translations are not. A short
avatar playing a tall rig's pelvis height would float or sink, and scaling just the pelvis track fixes that while
bone lengths stay the avatar's own. One skeleton means one clip set for every avatar and one bone texture layout.
Parent-first ordering lets forward kinematics run in a single pass over the bones. The Mixamo fall and get-up clips are
retargeted onto the Biped at build time (see [09](09-asset-pipeline.md)), so at run time every clip is a Biped clip.

**Trade-offs.** Clips are not adapted to an avatar's proportions beyond the pelvis. Feet may slide slightly or hands
clip clothing on avatars far from the reference. Every avatar must share the skeleton exactly; the loader throws if one
does not.

**Where.** `crowdModels.ts` (`skeletonOf`, `avatarOf`), `crowdPose.ts` (`write`), `tools/pedestrians/build_pedestrians.py`.

### Clips resampled into flat arrays at a fixed rate

**Decision.** At load, each clip is sampled at `CLIP_FPS` into one `Float32Array` of quaternions (frame × bone × 4) and
one of pelvis positions. Bones without a track get their rest rotation. A clip loops if the build recorded a speed for
it in the rig's `clipSpeeds` extra. Looping clips wrap from the last frame to the first, because the build drops each
loop's closing frame (which repeats the first).

**Why.** Posing then becomes index arithmetic: two frames, one interpolation factor, contiguous memory. The `clipSpeeds`
extra carries each locomotion clip's ground speed in metres per second, measured at build time from the clip's root
motion. The animator needs it to match feet to ground speed (next decision).

**Where.** `crowdModels.ts` (`sampledClip`, `loadCrowdModels`), `crowdPose.ts` (`frameAt`).

### A look per pedestrian: avatar, walk style, size, all from one random number

**Decision.** Each pedestrian gets a random `look` on spawn. The animator derives everything visual from it with a
salted hash: which avatar, which walk style, which idle, a slight height scale (`SCALE_RANGE`), and the walk clip's
starting phase. When `look` changes (the pool slot got a new person), the slot is *restyled*.

**Why.** Variety without storing visual state in the simulation. The simulation knows one number; the view derives
the rest deterministically, so a pedestrian looks the same every frame. Random start phases stop a group from walking in
lockstep. The README: "Each pedestrian draws an avatar, a walk style that fits its pace, and a slight height difference
when it spawns."

**Where.** `crowdAnimator.ts` (`restyle`, `hash`), `model/pedestrian.ts` (`resetBehaviour`).

### Gait chosen by pace, played at the measured speed

**Decision.** At restyle, the walk style is picked only among the avatar's walks (by sex, `f_`/`m_` clips) whose own
speed is within a factor of `GAIT_FIT` of the pedestrian's walking pace; if none fits, any walk. Each frame the animator
measures the pedestrian's actual rendered speed (interpolated displacement over `dt`, smoothed with `SPEED_RESPONSE`)
and picks:

- the fall clip for `airborne`, `lying` and `dead`;
- the get-up clip while `riseSeconds` is below `knockdown.riseSeconds`, *scrubbed* to the simulation's rise progress
  rather than played;
- the idle below `IDLE_BELOW`;
- the run above `RUN_ABOVE`;
- otherwise the chosen walk.

Walk and run play at `rate = measuredSpeed / clipSpeed`.

**Why.** Playing a clip at the rate that makes its stride cover exactly the ground the body moves keeps feet from
sliding. Pre-filtering walks by pace keeps that rate near 1, since a stroll clip played at double speed looks frantic and
a brisk walk played at half speed looks like slow motion. The comment on `GAIT_FIT`: "A walk style fits a pedestrian
when playing it at their pace stays within this factor of its own speed." Measuring the rendered speed instead of using
the target speed means the animation reacts to what actually happens: waiting at a kerb gives the idle, blocked gives
the idle, fleeing at `flee.speed` gives the run. Scrubbing the get-up clip by `riseSeconds` keeps the visible rise in
step with when the simulation lets the pedestrian move again. The knockdown code replaced its old "pitch the capsule
90°" state with `riseSeconds` in the same commit for exactly this purpose.

**Trade-offs.** The thresholds are view constants, not config, so they are not in the debug panel. Speed is measured
from interpolated positions, so a teleport would read as a burst of speed; restyling on a new `look` sidesteps that for
spawns.

**Where.** `crowdAnimator.ts` (`restyle`, `target`, `update`), `pedestrianView.ts` (`sync`, measured speed).

### Crossfades between two clips

**Decision.** When the target clip changes, the animator keeps the old one as `previous` (still advancing at its own
rate) and fades the blend weight from 0 to 1 over `FADE_SECONDS`, or over the shorter `FALL_FADE_SECONDS` when the new
clip is the fall. The poser blends the two poses bone by bone: each clip's two frames are interpolated linearly with a
hemisphere check, the two results are summed by weight with a sign check against the first, and the sum is normalised
when written (normalised linear blending of quaternions). The pelvis translation blends linearly.

**Why.** Snapping between walk, idle and run pops visibly; a short crossfade hides it. The fall needs a faster fade
because a person hit by a car should react at once. Normalised linear interpolation is used instead of slerp because for
nearby rotations (adjacent frames, a short crossfade) it is visually indistinguishable and much cheaper, with no
trigonometry. The hemisphere sign checks keep it from taking the long way round (inference: the standard reasons; not
recorded).

**Trade-offs.** At most two clips blend at once; a third change mid-fade restarts from the current clip, dropping the
oldest.

**Where.** `crowdAnimator.ts` (`update`), `crowdPose.ts` (`pose`, `accumulate`).

### Facing and placement

**Decision.** The pedestrian's world transform is its interpolated feet position (`prev*` to current by `alpha`), its
interpolated yaw plus `FACING_OFFSET`, and its look's scale.

**Why.** The comment: "The avatars face +Z; a pedestrian's yaw turns −Z toward its heading." The game's convention is
yaw 0 facing −Z (see [01](01-foundations.md)). Interpolating between the last two fixed-step snapshots is the same render
interpolation every moving thing uses. The avatars' origin is at the feet, so unlike the old capsule, no lift by the
capsule's centre height is added.

**Where.** `pedestrianView.ts` (`sync`).

### Building the models, briefly

The two GLBs come from `tools/pedestrians/build_pedestrians.py`, run in headless Blender. It normalises each chosen
Rocketbox avatar, folds the face bones into the head, packs each avatar's materials into one texture atlas (so one
avatar is one material), bakes the Rocketbox clips onto the reference Biped (measuring their speed), retargets the
Mixamo fall and get-up from the Mixamo T-pose onto the Biped's A-pose, trims loops and the get-up's idle tail, and writes
`pedestrians.glb` and `pedestrian-clips.glb`. The licences are in `public/assets/ASSETS.md`. The details are in
[09 — Asset pipeline](09-asset-pipeline.md).

---

## Modes and debugging

**Decision.** Pedestrians exist only when traffic, the walkway graph and the crowd models all loaded (so not in `?bench`
or `?pista`). The `Pedestrians` debug folder shows the active and dead counts and every config field; the capsule size is
marked source-only, because changing it live would not rebuild the colliders.

**Why.** The spec: "`?bench` and `?pista` have no pedestrians", for the same comparability reason as traffic. The
source-only note avoids a slider that seems to work but doesn't.

**Where.** `src/app/game.ts`, `features/debug/debugControls.ts`, `src/shared/debug/configFields.ts`.

## How it was verified

As for traffic, there are no automated tests by the owner's choice. Stage 11 used throwaway headless sims on the real
city: pedestrians off the graph (required zero), pedestrians stuck while walking, time per step against a budget, and
combined runs with traffic reporting car–pedestrian contacts and crossings started on non-red (both zero) alongside the
traffic metrics. Knockdown had its own scripted checks: launch distance and landing height at 30 km/h, a push without a
launch at walking pace, the player's own knockback unchanged. Each stage closed in the browser: hit someone and watch
them fall and get up, take a car and see the driver run, drive onto a sidewalk and see people scatter.
