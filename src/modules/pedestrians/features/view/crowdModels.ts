import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  type AnimationClip,
  BufferAttribute,
  type BufferGeometry,
  LinearInterpolant,
  Matrix4,
  type MeshStandardMaterial,
  type Object3D,
  QuaternionLinearInterpolant,
  SkinnedMesh,
  type Texture,
} from 'three/webgpu';

const MODEL_ROOT = `${import.meta.env.BASE_URL}assets/pedestrians`;
const PELVIS = 'Bip01_Pelvis';
const CLIP_RIG = 'clips';
const CLIP_FPS = 30;
// GLTFLoader makes every node name unique, so each avatar after the first gets its bones suffixed.
const UNIQUE_SUFFIX = /_\d+$/;

export interface CrowdSkeleton {
  bones: string[];
  parents: Int16Array;
  pelvis: number;
  pelvisHeight: number;
}

export interface CrowdClip {
  frames: number;
  fps: number;
  loops: boolean;
  speed: number;
  rotations: Float32Array;
  pelvis: Float32Array;
}

export interface Avatar {
  female: boolean;
  geometry: BufferGeometry;
  map: Texture;
  restPositions: Float32Array;
  root: Matrix4;
  bindings: Matrix4[];
  pelvisScale: number;
}

export interface CrowdModels {
  skeleton: CrowdSkeleton;
  clips: Map<string, CrowdClip>;
  avatars: Avatar[];
}

function skeletonOf(rig: Object3D): CrowdSkeleton {
  const pelvis = rig.getObjectByName(PELVIS);
  if (!pelvis) throw new Error('Pedestrian clip rig has no pelvis');
  const nodes: Object3D[] = [];
  pelvis.traverse((node) => nodes.push(node));
  return {
    bones: nodes.map((node) => node.name),
    parents: Int16Array.from(nodes, (node) => nodes.indexOf(node.parent!)),
    pelvis: 0,
    pelvisHeight: pelvis.position.y,
  };
}

function sampledClip(clip: AnimationClip, skeleton: CrowdSkeleton, rig: Object3D, speed: number | undefined): CrowdClip {
  const frames = Math.round(clip.duration * CLIP_FPS) + 1;
  const count = skeleton.bones.length;
  const rotations = new Float32Array(frames * count * 4);
  const pelvis = new Float32Array(frames * 3);
  skeleton.bones.forEach((name, bone) => {
    const track = clip.tracks.find((candidate) => candidate.name === `${name}.quaternion`);
    const rest = rig.getObjectByName(name)!.quaternion;
    const sample = track && new QuaternionLinearInterpolant(track.times, track.values, 4, new Float32Array(4));
    for (let frame = 0; frame < frames; frame++) {
      const q = sample ? sample.evaluate(frame / CLIP_FPS) : rest.toArray();
      rotations.set([q[0]!, q[1]!, q[2]!, q[3]!], (frame * count + bone) * 4);
    }
  });
  const track = clip.tracks.find((candidate) => candidate.name === `${PELVIS}.position`);
  if (!track) throw new Error(`Pedestrian clip ${clip.name} does not move the pelvis`);
  const position = new LinearInterpolant(track.times, track.values, 3, new Float32Array(3));
  for (let frame = 0; frame < frames; frame++) pelvis.set(position.evaluate(frame / CLIP_FPS), frame * 3);
  // Locomotion and idle clips cycle; the build drops each loop's closing frame, so they wrap from the last frame to the first.
  return { frames, fps: CLIP_FPS, loops: speed !== undefined, speed: speed ?? 0, rotations, pelvis };
}

function avatarOf(mesh: SkinnedMesh, skeleton: CrowdSkeleton): Avatar {
  const canonical = mesh.skeleton.bones.map((bone) => skeleton.bones.indexOf(bone.name.replace(UNIQUE_SUFFIX, '')));
  if (canonical.some((index) => index < 0) || canonical.length !== skeleton.bones.length) {
    throw new Error(`Pedestrian ${mesh.name} does not share the crowd skeleton`);
  }
  const geometry = mesh.geometry;
  const skinIndex = geometry.getAttribute('skinIndex');
  const remapped = new Uint16Array(skinIndex.count * 4);
  for (let i = 0; i < remapped.length; i++) remapped[i] = canonical[skinIndex.array[i]!]!;
  geometry.setAttribute('skinIndex', new BufferAttribute(remapped, 4));

  const restPositions = new Float32Array(skeleton.bones.length * 3);
  const bindings: Matrix4[] = Array.from({ length: skeleton.bones.length }, () => new Matrix4());
  mesh.skeleton.bones.forEach((bone, joint) => {
    const index = canonical[joint]!;
    bone.position.toArray(restPositions, index * 3);
    bindings[index]!.multiplyMatrices(mesh.skeleton.boneInverses[joint]!, mesh.bindMatrix);
  });
  const pelvisBone = mesh.skeleton.bones[canonical.indexOf(skeleton.pelvis)]!;
  const root = new Matrix4().multiplyMatrices(mesh.bindMatrixInverse, pelvisBone.parent!.matrixWorld);
  return {
    female: mesh.name.includes('Female'),
    geometry,
    map: (mesh.material as MeshStandardMaterial).map!,
    restPositions,
    root,
    bindings,
    pelvisScale: pelvisBone.position.y / skeleton.pelvisHeight,
  };
}

export async function loadCrowdModels(): Promise<CrowdModels> {
  const draco = new DRACOLoader();
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const loads = [loader.loadAsync(`${MODEL_ROOT}/pedestrians.glb`), loader.loadAsync(`${MODEL_ROOT}/pedestrian-clips.glb`)];
  try {
    const [people, rigFile] = await Promise.all(loads);
    const rig = rigFile!.scene.getObjectByName(CLIP_RIG);
    if (!rig) throw new Error('Pedestrian clips have no rig');
    const skeleton = skeletonOf(rig);
    const speeds = JSON.parse(String(rig.userData.clipSpeeds)) as Record<string, number>;
    const clips = new Map(rigFile!.animations.map((clip) => [clip.name, sampledClip(clip, skeleton, rig, speeds[clip.name])]));
    people!.scene.updateMatrixWorld(true);
    const avatars: Avatar[] = [];
    people!.scene.traverse((object) => {
      if (object instanceof SkinnedMesh) avatars.push(avatarOf(object, skeleton));
    });
    return { skeleton, clips, avatars };
  } finally {
    await Promise.allSettled(loads);
    draco.dispose();
  }
}
