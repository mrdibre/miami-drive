import type { PedestrianConfig } from '../../config';
import type { Pedestrian } from '../../model/pedestrian';
import type { CrowdClip, CrowdModels } from './crowdModels';
import type { ClipPlayback } from './crowdPose';

const WALKS = ['walk_neutral_01', 'walk_neutral_02', 'walk_stroll_01', 'walk_cool_01', 'walk_fast_01'];
const IDLES = ['idle_neutral_01', 'idle_look_around_01'];
const RUN = 'run_fast_01';
const FALL = 'fallBack';
const GET_UP = 'getUp';
const FADE_SECONDS = 0.25;
const FALL_FADE_SECONDS = 0.1;
const IDLE_BELOW = 0.25;
const RUN_ABOVE = 2.6;
const SPEED_RESPONSE = 10;
// A walk style fits a pedestrian when playing it at their pace stays within this factor of its own speed.
const GAIT_FIT = 1.3;
const SCALE_RANGE = [0.95, 1.05] as const;

interface Moves {
  walks: CrowdClip[];
  idles: CrowdClip[];
  run: CrowdClip;
}

interface Slot {
  look: number;
  avatar: number;
  scale: number;
  walk: CrowdClip;
  idle: CrowdClip;
  current: ClipPlayback;
  currentRate: number;
  previous: ClipPlayback | null;
  previousRate: number;
  blend: number;
  fade: number;
  speed: number;
}

export interface Animated {
  avatar: number;
  scale: number;
  current: ClipPlayback;
  previous: ClipPlayback | null;
  blend: number;
  restyled: boolean;
}

const hash = (value: number, salt: number) => {
  const h = Math.sin(value * 12.9898 + salt * 78.233) * 43758.5453;
  return h - Math.floor(h);
};

function clip(models: CrowdModels, name: string): CrowdClip {
  const found = models.clips.get(name);
  if (!found) throw new Error(`Pedestrian clip ${name} is missing`);
  return found;
}

const clipSeconds = (c: CrowdClip) => (c.frames - 1) / c.fps;

export function createCrowdAnimator(models: CrowdModels, cfg: PedestrianConfig, count: number) {
  const moves = (prefix: string): Moves => ({
    walks: WALKS.map((name) => clip(models, `${prefix}_${name}`)),
    idles: IDLES.map((name) => clip(models, `${prefix}_${name}`)),
    run: clip(models, `${prefix}_${RUN}`),
  });
  const female = moves('f');
  const male = moves('m');
  const fall = clip(models, FALL);
  const getUp = clip(models, GET_UP);
  const slots: (Slot | null)[] = Array.from({ length: count }, () => null);
  const out: Animated = { avatar: 0, scale: 1, current: { clip: fall, time: 0 }, previous: null, blend: 1, restyled: false };

  function restyle(p: Pedestrian): Slot {
    const avatar = Math.floor(hash(p.look, 1) * models.avatars.length);
    const own = models.avatars[avatar]!.female ? female : male;
    const fitting = own.walks.filter((w) => p.speed / w.speed < GAIT_FIT && w.speed / p.speed < GAIT_FIT);
    const walks = fitting.length > 0 ? fitting : own.walks;
    const walk = walks[Math.floor(hash(p.look, 2) * walks.length)]!;
    return {
      look: p.look,
      avatar,
      scale: SCALE_RANGE[0] + hash(p.look, 3) * (SCALE_RANGE[1] - SCALE_RANGE[0]),
      walk,
      idle: own.idles[Math.floor(hash(p.look, 4) * own.idles.length)]!,
      current: { clip: walk, time: hash(p.look, 5) * clipSeconds(walk) },
      currentRate: 1,
      previous: null,
      previousRate: 0,
      blend: 1,
      fade: FADE_SECONDS,
      speed: p.speed,
    };
  }

  function target(p: Pedestrian, slot: Slot): { clip: CrowdClip; rate: number } {
    if (p.state === 'airborne' || p.state === 'lying' || p.state === 'dead') return { clip: fall, rate: 1 };
    if (p.riseSeconds < cfg.knockdown.riseSeconds) return { clip: getUp, rate: 0 };
    if (slot.speed < IDLE_BELOW) return { clip: slot.idle, rate: 1 };
    const moves = models.avatars[slot.avatar]!.female ? female : male;
    if (slot.speed > RUN_ABOVE) return { clip: moves.run, rate: slot.speed / moves.run.speed };
    return { clip: slot.walk, rate: slot.speed / slot.walk.speed };
  }

  return {
    update(p: Pedestrian, index: number, dt: number, measuredSpeed: number): Animated {
      let slot = slots[index];
      const restyled = !slot || slot.look !== p.look;
      if (!slot || restyled) {
        slot = restyle(p);
        slots[index] = slot;
      } else {
        slot.speed += (measuredSpeed - slot.speed) * Math.min(1, SPEED_RESPONSE * dt);
      }
      const { clip: next, rate } = target(p, slot);
      if (next !== slot.current.clip) {
        slot.previous = slot.current;
        slot.previousRate = slot.currentRate;
        slot.current = { clip: next, time: 0 };
        slot.blend = 0;
        slot.fade = next === fall ? FALL_FADE_SECONDS : FADE_SECONDS;
      }
      slot.currentRate = rate;
      if (next === getUp) slot.current.time = (p.riseSeconds / cfg.knockdown.riseSeconds) * clipSeconds(getUp);
      else slot.current.time += dt * rate;
      if (slot.previous) {
        slot.previous.time += dt * slot.previousRate;
        slot.blend = Math.min(1, slot.blend + dt / slot.fade);
        if (slot.blend >= 1) slot.previous = null;
      }
      out.avatar = slot.avatar;
      out.scale = slot.scale;
      out.current = slot.current;
      out.previous = slot.previous;
      out.blend = slot.blend;
      out.restyled = restyled;
      return out;
    },
  };
}
