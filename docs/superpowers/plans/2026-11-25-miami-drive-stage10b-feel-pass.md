# Feel Pass: Faster On Foot, Grippier Car, Breakable Lamp Posts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Act on the owner's playtest feedback of 2026-11-25. In their words: "o personagem não anda rápido o suficiente, o carro derrapa demais e não tem tanta fricção com o solo, o poste é indestrutível e faz o carro voltar muito pra trás". In English: the character doesn't walk fast enough, the car slides too much and doesn't have enough friction with the ground, and the lamp post is indestructible and throws the car a long way back.

**Architecture:** this is tuning in the existing config files, plus one new system.
- **Tuning:** `playerConfig.ts` and `carConfig.ts` get new values; no new mechanics.
- **New system:** lamp posts become breakable. Each post stays a static collider until a car hits it hard enough. Then that collider is swapped for a light dynamic pole that the car knocks over.
- **Rebound:** the "car bounces back" problem is measured first, then fixed at its cause.

**Tech Stack:** Rapier 0.21, three 0.187 WebGPU, TypeScript strict.

**Spec:**
- The v1 design's "realistic core, forgiving feel" car still holds. The owner's feedback moves it toward forgiving: more grip, less sliding.
- The stage 9 plan holds for on-foot behaviour.
- No separate design doc.

## Global Constraints

- **Where values live:** all values go in the existing config files and stay editable live in the debug panel: `src/player/playerConfig.ts`, `src/vehicle/carConfig.ts`, and a new `src/world/breakablesConfig.ts` (or a `lamps` block in an existing world config, if one fits better).
- **No hot-path allocation:** fixed 60 Hz physics, and no per-step allocation in hot paths.
- **Every car:** traffic cars use `defaultCarConfig` too, so the AI driver must still pass its Task 2 thresholds after the grip change. Re-run the traffic sim: 16 cars, seeds 11, 23 and 37, average speed ≥ 5 m/s, longest wait < 40 s, 0 contacts.
- **Code and docs:**
  - Code is English, with near-zero comments and no dead code.
  - Colours come from palette tokens only.
  - Docs describe shape, never counts.
  - Update the README Controls if a key's meaning changes.
- **No automated tests.** The gate is `npm run check`. Headless checks are throwaway scripts in the scratchpad (`/private/tmp/claude-501/-Users-cesar-WebstormProjects-shooter/d6c42a4a-db22-484b-b57f-9825d96168b9/scratchpad`). Never stop the dev server on port 5199.

## Review Focus

1. **The car feels planted:**
   - steady cornering doesn't break into a slide without the handbrake;
   - letting go of the throttle slows the car noticeably;
   - the handbrake still slides the rear.
2. **Hitting things:** a car never rebounds hard off a wall or a post. A post broken at speed falls over and doesn't launch the car.
3. **Traffic still works** with the new grip and the breakable posts. The AI must not get stuck on fallen poles forever: fallen poles are dynamic and light, so cars push them aside.

---

### Task 1: Feel pass

**Files:**
- Modify: `src/player/playerConfig.ts`, `src/player/player.ts` (only if the run/walk semantics change), `src/core/input.ts` (only if needed), `src/vehicle/carConfig.ts`, `src/world/cityColliders.ts`, `src/world/cityScene.ts`, `src/world/streetLights.ts`, `src/game.ts`, `src/debug/debugPanel.ts`, `README.md`
- Create: `src/world/lampPosts.ts` and the config file

**On foot:**
- The default movement becomes a jog at 4.0 m/s, and Shift (gamepad LB) sprints at 7.0 m/s.
- The current values are walk 1.6 and run 5.5. Rename the config fields `jog`/`sprint` if that reads better.
- Raise the ground acceleration so the player reaches jog speed in about 0.25 s.

**Car grip.** First measure today's baseline with a headless sim on a HalfSpace ground. Then tune `tire`, `assists` and `engine.engineBrakeNm` / `resistance` until all of these hold:
- **Skidpad:** at 15 m/s on a 40 m radius, the car holds the line with the body slip angle under 4°.
- **Corner exit:** full throttle out of a 90° corner at 40 km/h does not spin (yaw-rate overshoot under 30% of steady state). The default assists stay on.
- **Lift-off:** from 50 km/h with no input, deceleration averages 1.0–1.5 m/s² over the first 2 s.
- **Handbrake:** at 50 km/h with full steer, the handbrake still rotates the car more than 45° within 1.5 s.
- **Unchanged:** 0–100 km/h and 100–0 km/h stay within ±10% of today's 5.76 s and 37.3 m.

**Rebound:**
- Reproduce it headlessly: drive into a building wall and into a lamp post at 30 and 50 km/h, and log the car's speed after impact.
- Find the cause, then fix that cause. Candidate causes to examine:
  - chassis or world collider restitution and combine rules;
  - Rapier contact stiffness, softness or penetration recovery against the thin trimesh and cylinder;
  - the suspension ray hitting the wall.
- Target: rebound speed under 10% of impact speed, with no upward launch.

**Breakable lamp posts:**
- **Static until hit:** lamp posts stay static until a car hits one with a closing speed above 4 m/s (config). Below that, the post stops the car without a rebound.
- **On a hard hit:**
  - the post's static collider is removed;
  - a dynamic pole body takes over: 120 kg, a cylinder of the same size, pivoting from its base with the car's impulse;
  - the lamp's instance in the city scene hides and a pole mesh follows the body;
  - its street light (`streetLights`) turns off.
- **Speed cost:** the car loses at most 30% of its speed in that hit.
- **Restore:** broken posts are restored when they are beyond 300 m from the player and not visible.
- **Palms:** they stay solid.
- **Every car:** posts break for all cars, traffic included.
- **Detection:** use Rapier contact events or a cheap per-step query around each active car, without allocating per step.

- [ ] **Step 1:** Measure the baselines (on foot speeds, the four car numbers, rebound) in scratchpad sims. Write them into the report.
- [ ] **Step 2:** Do the tuning, the rebound fix and the breakable posts.
- [ ] **Step 3:** Re-run every target above, plus the traffic sim (Global Constraints). Run `npm run check` and expect it to pass.
- [ ] **Step 4:** Update the README Controls: jog by default, Shift/LB sprints.
