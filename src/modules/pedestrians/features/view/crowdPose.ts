import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { Avatar, CrowdClip, CrowdSkeleton } from './crowdModels';

export interface ClipPlayback {
  clip: CrowdClip;
  time: number;
}

// Texels per bone: the top three rows of its skinning matrix.
export const BONE_TEXELS = 3;

const ONE = new Vector3(1, 1, 1);

function frameAt(playback: ClipPlayback): { from: number; to: number; t: number } {
  const { clip, time } = playback;
  const frame = time * clip.fps;
  if (clip.loops) {
    const wrapped = ((frame % clip.frames) + clip.frames) % clip.frames;
    const from = Math.floor(wrapped);
    return { from, to: (from + 1) % clip.frames, t: wrapped - from };
  }
  const clamped = Math.min(Math.max(frame, 0), clip.frames - 1);
  const from = Math.floor(clamped);
  return { from, to: Math.min(from + 1, clip.frames - 1), t: clamped - from };
}

// Poses one pedestrian from up to two clips and writes its world-space skinning matrices into a texture row.
export function createCrowdPoser(skeleton: CrowdSkeleton) {
  const count = skeleton.bones.length;
  const rotations = new Float32Array(count * 4);
  const pelvis = new Vector3();
  const quaternion = new Quaternion();
  const translation = new Vector3();
  const local = new Matrix4();
  const world = Array.from({ length: count }, () => new Matrix4());
  const skin = new Matrix4();

  function accumulate(playback: ClipPlayback, weight: number, first: boolean): void {
    const { clip } = playback;
    const { from, to, t } = frameAt(playback);
    const a = from * count * 4;
    const b = to * count * 4;
    for (let bone = 0; bone < count; bone++) {
      const i = bone * 4;
      const sign = dot4(clip.rotations, a + i, clip.rotations, b + i) < 0 ? -1 : 1;
      let x = clip.rotations[a + i]! + (clip.rotations[b + i]! * sign - clip.rotations[a + i]!) * t;
      let y = clip.rotations[a + i + 1]! + (clip.rotations[b + i + 1]! * sign - clip.rotations[a + i + 1]!) * t;
      let z = clip.rotations[a + i + 2]! + (clip.rotations[b + i + 2]! * sign - clip.rotations[a + i + 2]!) * t;
      let w = clip.rotations[a + i + 3]! + (clip.rotations[b + i + 3]! * sign - clip.rotations[a + i + 3]!) * t;
      if (first) {
        rotations[i] = x * weight;
        rotations[i + 1] = y * weight;
        rotations[i + 2] = z * weight;
        rotations[i + 3] = w * weight;
        continue;
      }
      if (x * rotations[i]! + y * rotations[i + 1]! + z * rotations[i + 2]! + w * rotations[i + 3]! < 0) {
        x = -x;
        y = -y;
        z = -z;
        w = -w;
      }
      rotations[i] = rotations[i]! + x * weight;
      rotations[i + 1] = rotations[i + 1]! + y * weight;
      rotations[i + 2] = rotations[i + 2]! + z * weight;
      rotations[i + 3] = rotations[i + 3]! + w * weight;
    }
    const pa = from * 3;
    const pb = to * 3;
    const px = clip.pelvis[pa]! + (clip.pelvis[pb]! - clip.pelvis[pa]!) * t;
    const py = clip.pelvis[pa + 1]! + (clip.pelvis[pb + 1]! - clip.pelvis[pa + 1]!) * t;
    const pz = clip.pelvis[pa + 2]! + (clip.pelvis[pb + 2]! - clip.pelvis[pa + 2]!) * t;
    if (first) pelvis.set(px * weight, py * weight, pz * weight);
    else pelvis.set(pelvis.x + px * weight, pelvis.y + py * weight, pelvis.z + pz * weight);
  }

  return {
    pose(current: ClipPlayback, previous: ClipPlayback | null, blend: number): void {
      if (!previous || blend >= 1) {
        accumulate(current, 1, true);
        return;
      }
      accumulate(current, blend, true);
      accumulate(previous, 1 - blend, false);
    },
    write(avatar: Avatar, transform: Matrix4, target: Float32Array, offset: number): void {
      for (let bone = 0; bone < count; bone++) {
        const i = bone * 4;
        quaternion.set(rotations[i]!, rotations[i + 1]!, rotations[i + 2]!, rotations[i + 3]!).normalize();
        if (bone === skeleton.pelvis) translation.copy(pelvis).multiplyScalar(avatar.pelvisScale);
        else translation.fromArray(avatar.restPositions, bone * 3);
        local.compose(translation, quaternion, ONE);
        const parent = skeleton.parents[bone]!;
        if (parent < 0) world[bone]!.multiplyMatrices(avatar.root, local);
        else world[bone]!.multiplyMatrices(world[parent]!, local);
        skin.multiplyMatrices(world[bone]!, avatar.bindings[bone]!).premultiply(transform);
        const e = skin.elements;
        const o = offset + bone * BONE_TEXELS * 4;
        target[o] = e[0]!;
        target[o + 1] = e[4]!;
        target[o + 2] = e[8]!;
        target[o + 3] = e[12]!;
        target[o + 4] = e[1]!;
        target[o + 5] = e[5]!;
        target[o + 6] = e[9]!;
        target[o + 7] = e[13]!;
        target[o + 8] = e[2]!;
        target[o + 9] = e[6]!;
        target[o + 10] = e[10]!;
        target[o + 11] = e[14]!;
      }
    },
  };
}

function dot4(a: Float32Array, i: number, b: Float32Array, j: number): number {
  return a[i]! * b[j]! + a[i + 1]! * b[j + 1]! + a[i + 2]! * b[j + 2]! + a[i + 3]! * b[j + 3]!;
}
