import {
  DataTexture,
  FloatType,
  type BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  NearestFilter,
  Quaternion,
  RGBAFormat,
  Vector3,
} from 'three/webgpu';
import { texture } from 'three/tsl';
import type { PedestrianConfig } from '../../config';
import type { Pedestrian } from '../../model/pedestrian';
import { createCrowdAnimator } from './crowdAnimator';
import { CrowdMaterial } from './crowdMaterial';
import type { CrowdModels } from './crowdModels';
import { BONE_TEXELS, createCrowdPoser } from './crowdPose';

const UP = new Vector3(0, 1, 0);
// The avatars face +Z; a pedestrian's yaw turns -Z toward its heading.
const FACING_OFFSET = Math.PI;

export interface PedestrianView {
  group: Group;
  sync(alpha: number, dt: number): void;
}

const lerpAngle = (from: number, to: number, t: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;

function boneTexture(width: number, height: number): DataTexture {
  const data = new DataTexture(new Float32Array(width * height * 4), width, height, RGBAFormat, FloatType);
  data.magFilter = NearestFilter;
  data.minFilter = NearestFilter;
  data.generateMipmaps = false;
  data.needsUpdate = true;
  return data;
}

function instanced(source: BufferGeometry, slots: InstancedBufferAttribute): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(source.index);
  geometry.setAttribute('crowdSlot', slots);
  geometry.instanceCount = 0;
  return geometry;
}

export function createPedestrianView(cfg: PedestrianConfig, people: readonly Pedestrian[], models: CrowdModels): PedestrianView {
  const group = new Group();
  const rowFloats = models.skeleton.bones.length * BONE_TEXELS * 4;
  const current = boneTexture(models.skeleton.bones.length * BONE_TEXELS, people.length);
  const previous = boneTexture(models.skeleton.bones.length * BONE_TEXELS, people.length);
  const currentRows = current.image.data as Float32Array;
  const previousRows = previous.image.data as Float32Array;
  const currentNode = texture(current);
  const previousNode = texture(previous);
  const crowds = models.avatars.map((avatar) => {
    const slots = new InstancedBufferAttribute(new Float32Array(people.length), 1);
    const geometry = instanced(avatar.geometry, slots);
    const mesh = new Mesh(geometry, new CrowdMaterial(avatar.map, currentNode, previousNode));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Every instance is placed by its skinning rows, so the mesh's own bounds say nothing about where it is drawn.
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, geometry, slots, count: 0 };
  });
  const animator = createCrowdAnimator(models, cfg, people.length);
  const poser = createCrowdPoser(models.skeleton);
  const transform = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3();
  const last = people.map(() => new Vector3());

  return {
    group,
    sync(alpha, dt) {
      previousRows.set(currentRows);
      for (const crowd of crowds) crowd.count = 0;
      for (let i = 0; i < people.length; i++) {
        const p = people[i]!;
        if (!p.active) continue;
        position.set(p.prevX + (p.x - p.prevX) * alpha, p.prevY + (p.y - p.prevY) * alpha, p.prevZ + (p.z - p.prevZ) * alpha);
        const moved = Math.hypot(position.x - last[i]!.x, position.z - last[i]!.z);
        last[i]!.copy(position);
        const animated = animator.update(p, i, dt, dt > 0 ? moved / dt : 0);
        rotation.setFromAxisAngle(UP, lerpAngle(p.prevYaw, p.yaw, alpha) + FACING_OFFSET);
        transform.compose(position, rotation, scale.setScalar(animated.scale));
        poser.pose(animated.current, animated.previous, animated.blend);
        poser.write(models.avatars[animated.avatar]!, transform, currentRows, i * rowFloats);
        if (animated.restyled) previousRows.set(currentRows.subarray(i * rowFloats, (i + 1) * rowFloats), i * rowFloats);
        const crowd = crowds[animated.avatar]!;
        crowd.slots.array[crowd.count++] = i;
      }
      for (const crowd of crowds) {
        crowd.mesh.visible = crowd.count > 0;
        crowd.geometry.instanceCount = crowd.count;
        crowd.slots.needsUpdate = true;
      }
      current.needsUpdate = true;
      previous.needsUpdate = true;
    },
  };
}
