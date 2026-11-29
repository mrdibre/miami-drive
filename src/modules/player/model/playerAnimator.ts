import { type AnimationAction, AnimationMixer, LoopOnce, type Object3D } from 'three/webgpu';
import type { PlayerConfig } from '../config';
import { BOARDING_CLIPS, type BoardingClip } from './boarding';
import type { PlayerMotion } from './player';
import type { PlayerClip, PlayerModel } from './playerModel';

export interface PoseState {
  motion: PlayerMotion;
  stunned: boolean;
  dead: boolean;
  rising: boolean;
  speed: number;
}

const ONE_SHOTS: readonly PlayerClip[] = ['jump', 'land', 'climb', 'fallBack', 'getUp', ...BOARDING_CLIPS];
const FADE_SECONDS = 0.2;
const QUICK_FADE_SECONDS = 0.1;
// Speeds the in-place Mixamo cycles cover at their authored rate, in m/s.
const NATURAL_SPEED: Partial<Record<PlayerClip, number>> = { walk: 1.4, jog: 3.6, sprint: 6.6, swim: 1.2 };
const STAND_MAX_SPEED = 0.25;
const WALK_MAX_SPEED = 2.3;
const JOG_MAX_SPEED = 5.2;
const SWIM_MIN_SPEED = 0.3;
const MIN_CYCLE_RATE = 0.6;
const MAX_CYCLE_RATE = 1.6;
const LANDING_MIN_AIR_SECONDS = 0.45;
const GET_UP_RATE = 2.4;
// Stepping off a kerb or running down the beach leaves the ground for a few frames; only a longer drop is a fall.
const FALL_DELAY_SECONDS = 0.18;

export function createPlayerAnimator(
  root: Object3D,
  clips: PlayerModel['clips'],
  cfg: PlayerConfig,
): {
  update(state: PoseState, dt: number): PlayerClip;
  board(clip: BoardingClip, time: number, dt: number): void;
} {
  const mixer = new AnimationMixer(root);
  const actions = Object.fromEntries(
    (Object.keys(clips) as PlayerClip[]).map((name) => {
      const action = mixer.clipAction(clips[name]);
      if (ONE_SHOTS.includes(name)) {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      return [name, action];
    }),
  ) as Record<PlayerClip, AnimationAction>;

  let current: PlayerClip = 'idle';
  actions.idle.play();
  let airSeconds = 0;
  let wasDown = false;
  let wasDead = false;

  const finished = (name: PlayerClip) => !actions[name].isRunning() || actions[name].time >= actions[name].getClip().duration;

  function play(name: PlayerClip, fade = FADE_SECONDS): void {
    if (name === current) return;
    actions[current].fadeOut(fade);
    actions[name].reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(fade).play();
    current = name;
  }

  function locomotion(speed: number): PlayerClip {
    if (speed < STAND_MAX_SPEED) return 'idle';
    if (speed < WALK_MAX_SPEED) return 'walk';
    return speed < JOG_MAX_SPEED ? 'jog' : 'sprint';
  }

  function groundClip(state: PoseState): PlayerClip {
    const settled = state.speed < STAND_MAX_SPEED;
    if (wasDown) {
      wasDown = false;
      if (settled) return 'getUp';
    }
    if (airSeconds > LANDING_MIN_AIR_SECONDS && settled) return 'land';
    if ((current === 'getUp' || current === 'land') && settled && !finished(current)) return current;
    return locomotion(state.speed);
  }

  function pick(state: PoseState): PlayerClip {
    if (state.dead || state.stunned) return 'fallBack';
    if (state.motion === 'climb') return 'climb';
    if (state.motion === 'swim') return state.speed > SWIM_MIN_SPEED ? 'swim' : 'tread';
    if (state.motion === 'air' && (state.rising || airSeconds > FALL_DELAY_SECONDS)) return state.rising ? 'jump' : 'fall';
    return groundClip(state);
  }

  return {
    update(state, dt) {
      // A respawn after dying starts on its feet; only a knock-down gets up.
      if (current === 'fallBack' && !state.dead && !state.stunned) wasDown = !wasDead;
      wasDead = state.dead;
      const next = pick(state);
      airSeconds = state.motion === 'air' ? airSeconds + dt : 0;
      const quick = next === 'jump' || next === 'land' || current === 'jump';
      play(next, quick ? QUICK_FADE_SECONDS : FADE_SECONDS);
      const action = actions[current];
      const natural = NATURAL_SPEED[current];
      if (natural) action.setEffectiveTimeScale(Math.min(Math.max(state.speed / natural, MIN_CYCLE_RATE), MAX_CYCLE_RATE));
      else if (current === 'climb') action.setEffectiveTimeScale(action.getClip().duration / cfg.swim.climbSeconds);
      else if (current === 'fallBack') action.setEffectiveTimeScale(state.dead ? 1 : action.getClip().duration / cfg.knockback.stunSeconds);
      else if (current === 'getUp') action.setEffectiveTimeScale(GET_UP_RATE);
      mixer.update(dt);
      return current;
    },
    board(clip, time, dt) {
      play(clip, QUICK_FADE_SECONDS);
      actions[clip].setEffectiveTimeScale(0).time = time;
      mixer.update(dt);
    },
  };
}
