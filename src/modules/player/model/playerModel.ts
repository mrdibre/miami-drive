import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { type AnimationClip, AnimationUtils, type KeyframeTrack, LinearInterpolant, type Object3D, Quaternion, QuaternionLinearInterpolant, Vector3 } from 'three/webgpu';
import { BOARDING_CLIPS, type BoardingClip, type HipsPath } from './boarding';

export const PLAYER_CLIPS = ['idle', 'walk', 'jog', 'sprint', 'jump', 'fall', 'land', 'tread', 'swim', 'climb', 'fallBack', 'getUp', ...BOARDING_CLIPS] as const;
export type PlayerClip = (typeof PLAYER_CLIPS)[number];

export interface PlayerModel {
  scene: Object3D;
  clips: Record<PlayerClip, AnimationClip>;
  hipsPaths: Record<BoardingClip, HipsPath>;
}

const MODEL_URL = `${import.meta.env.BASE_URL}assets/player/eric.glb`;
const HIPS = 'mixamorigHips';
const CLIP_FPS = 30;
// Mixamo's ledge climb starts from a long hang and its get-up ends in a long idle; the game only has room for the middle.
const FRAME_RANGES: Partial<Record<PlayerClip, [number, number]>> = {
  climb: [30, 115],
  getUp: [0, 150],
};

function track(clip: AnimationClip, name: string): KeyframeTrack {
  const found = clip.tracks.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`Player clip ${clip.name} has no ${name} track`);
  return found;
}

// Where the hips are, and which way they face, in the model's own frame at a clip time.
function hipsPath(hips: Object3D, clip: AnimationClip): HipsPath {
  const armature = hips.parent!;
  armature.updateMatrix();
  const positions = track(clip, `${HIPS}.position`);
  const rotations = track(clip, `${HIPS}.quaternion`);
  const position = new LinearInterpolant(positions.times, positions.values, 3, new Float32Array(3));
  const rotation = new QuaternionLinearInterpolant(rotations.times, rotations.values, 4, new Float32Array(4));
  const restInverse = armature.quaternion.clone().multiply(hips.quaternion).invert();
  const point = new Vector3();
  const turn = new Quaternion();
  const forward = new Vector3();
  return {
    at(time, out) {
      point.fromArray(position.evaluate(time)).applyMatrix4(armature.matrix);
      const q = rotation.evaluate(time);
      turn.set(q[0], q[1], q[2], q[3]).premultiply(armature.quaternion).multiply(restInverse);
      forward.set(0, 0, 1).applyQuaternion(turn);
      out.x = point.x;
      out.y = point.y;
      out.z = point.z;
      out.facing = Math.atan2(forward.x, forward.z);
      return out;
    },
  };
}

export async function loadPlayerModel(): Promise<PlayerModel> {
  const draco = new DRACOLoader();
  try {
    const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL_URL);
    const clips = Object.fromEntries(
      PLAYER_CLIPS.map((name) => {
        const clip = gltf.animations.find((candidate) => candidate.name === name);
        if (!clip) throw new Error(`Player model has no ${name} clip`);
        const range = FRAME_RANGES[name];
        return [name, range ? AnimationUtils.subclip(clip, name, range[0], range[1], CLIP_FPS) : clip];
      }),
    ) as Record<PlayerClip, AnimationClip>;
    const hips = gltf.scene.getObjectByName(HIPS);
    if (!hips) throw new Error('Player model has no hips bone');
    const hipsPaths = Object.fromEntries(BOARDING_CLIPS.map((name) => [name, hipsPath(hips, clips[name])])) as Record<BoardingClip, HipsPath>;
    return { scene: gltf.scene, clips, hipsPaths };
  } finally {
    draco.dispose();
  }
}
