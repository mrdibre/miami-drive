import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { type AnimationClip, AnimationUtils, type Object3D } from 'three/webgpu';

export const PLAYER_CLIPS = ['idle', 'walk', 'jog', 'sprint', 'jump', 'fall', 'land', 'tread', 'swim', 'climb', 'fallBack', 'getUp'] as const;
export type PlayerClip = (typeof PLAYER_CLIPS)[number];

export interface PlayerModel {
  scene: Object3D;
  clips: Record<PlayerClip, AnimationClip>;
}

const MODEL_URL = `${import.meta.env.BASE_URL}assets/player/eric.glb`;
const CLIP_FPS = 30;
// Mixamo's ledge climb starts from a long hang and its get-up ends in a long idle; the game only has room for the middle.
const FRAME_RANGES: Partial<Record<PlayerClip, [number, number]>> = {
  climb: [30, 115],
  getUp: [0, 150],
};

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
    return { scene: gltf.scene, clips };
  } finally {
    draco.dispose();
  }
}
