import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  Euler,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { palette } from '../../../../shared/theme/palette';
import type { PedestrianConfig } from '../../config';
import { centreHeight, type Pedestrian } from '../../model/pedestrian';

const MARKER_SIZE = { x: 0.18, y: 0.12, z: 0.1 };
const MARKER_CHEST_HEIGHT = 0.45;
const LYING_PITCH = Math.PI / 2;
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

export interface PedestrianView {
  mesh: InstancedMesh;
  sync(alpha: number): void;
}

function merge(parts: { geometry: BufferGeometry; tint: Color }[]): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const { geometry, tint } of parts) {
    const offset = positions.length / 3;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      colors.push(tint.r, tint.g, tint.b);
    }
    const index = geometry.getIndex()!;
    for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + offset);
    geometry.dispose();
  }
  const merged = new BufferGeometry();
  merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new Float32BufferAttribute(colors, 3));
  merged.setIndex(indices);
  return merged;
}

function createFigure(cfg: PedestrianConfig): BufferGeometry {
  const { radius, halfHeight } = cfg.capsule;
  const marker = new BoxGeometry(MARKER_SIZE.x, MARKER_SIZE.y, MARKER_SIZE.z).translate(0, MARKER_CHEST_HEIGHT, -radius);
  return merge([
    { geometry: new CapsuleGeometry(radius, halfHeight * 2, 6, 16), tint: new Color(palette.cream) },
    { geometry: marker, tint: new Color(palette.glass) },
  ]);
}

const lerpAngle = (from: number, to: number, t: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;

export function createPedestrianView(cfg: PedestrianConfig, people: readonly Pedestrian[]): PedestrianView {
  const mesh = new InstancedMesh(
    createFigure(cfg),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
    people.length,
  );
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const tint = new Color();
  people.forEach((p, i) => {
    mesh.setMatrixAt(i, HIDDEN);
    mesh.setColorAt(i, tint.set(palette.pedestrianBodies[p.tint % palette.pedestrianBodies.length]!));
  });

  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const tilt = new Euler(0, 0, 0, 'YXZ');
  const scale = new Vector3(1, 1, 1);
  const standingLift = centreHeight(cfg);
  const lyingLift = cfg.capsule.radius;

  return {
    mesh,
    sync(alpha) {
      for (let i = 0; i < people.length; i++) {
        const p = people[i]!;
        if (!p.active) {
          mesh.setMatrixAt(i, HIDDEN);
          continue;
        }
        const pitch = p.prevPitch + (p.pitch - p.prevPitch) * alpha;
        const lift = standingLift + (lyingLift - standingLift) * (pitch / LYING_PITCH);
        position.set(
          p.prevX + (p.x - p.prevX) * alpha,
          p.prevY + (p.y - p.prevY) * alpha + lift,
          p.prevZ + (p.z - p.prevZ) * alpha,
        );
        rotation.setFromEuler(tilt.set(pitch, lerpAngle(p.prevYaw, p.yaw, alpha), 0));
        mesh.setMatrixAt(i, matrix.compose(position, rotation, scale));
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
