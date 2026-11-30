export const BOARDING_CLIPS = ['enterLeft', 'enterRight', 'exitLeft', 'exitRight'] as const;
export type BoardingClip = (typeof BOARDING_CLIPS)[number];

export interface HipsSample {
  x: number;
  y: number;
  z: number;
  facing: number;
}

export interface HipsPath {
  at(time: number, out: HipsSample): HipsSample;
}

interface Timeline {
  from: number;
  to: number;
  doorOpen: readonly [number, number];
  doorClose: readonly [number, number];
}

export const CLIP_FPS = 30;
const BOARDING_RATE = 1.5;
const ENTER: Timeline = { from: 20, to: 112, doorOpen: [26, 46], doorClose: [104, 124] };
const EXIT: Timeline = { from: 12, to: 150, doorOpen: [20, 40], doorClose: [128, 148] };
const TIMELINES: Record<BoardingClip, Timeline> = { enterLeft: ENTER, enterRight: ENTER, exitLeft: EXIT, exitRight: EXIT };

export const isEntering = (clip: BoardingClip) => clip === 'enterLeft' || clip === 'enterRight';
export const isLeft = (clip: BoardingClip) => clip === 'enterLeft' || clip === 'exitLeft';

// The Mixamo character walks toward +Z with the car's nose to its left (+X); the mirrored clips have the nose to its right.
// This turns the clip's frame so the nose points down the car's -Z.
export const clipFrameYaw = (clip: BoardingClip) => (isLeft(clip) ? Math.PI / 2 : -Math.PI / 2);

export const boardingSeconds = (clip: BoardingClip) => (TIMELINES[clip].to - TIMELINES[clip].from) / CLIP_FPS / BOARDING_RATE;

export const doorSeconds = (clip: BoardingClip) => (TIMELINES[clip].doorClose[1] - TIMELINES[clip].from) / CLIP_FPS / BOARDING_RATE;

export const clipTime = (clip: BoardingClip, seconds: number) => TIMELINES[clip].from / CLIP_FPS + seconds * BOARDING_RATE;

const ramp = (frame: number, [start, end]: readonly [number, number]) => {
  const t = Math.min(Math.max((frame - start) / (end - start), 0), 1);
  return t * t * (3 - 2 * t);
};

export function doorOpening(clip: BoardingClip, seconds: number): number {
  const timeline = TIMELINES[clip];
  const frame = timeline.from + seconds * CLIP_FPS * BOARDING_RATE;
  return ramp(frame, timeline.doorOpen) * (1 - ramp(frame, timeline.doorClose));
}
