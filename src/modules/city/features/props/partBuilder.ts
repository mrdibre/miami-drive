import { BoxGeometry, BufferGeometry, Float32BufferAttribute } from 'three/webgpu';
import { PartMerger } from '../../model/meshParts';

export interface Finish {
  color: string;
  roughness: number;
  metalness: number;
  grain: number;
}

export interface ProfilePoint {
  r: number;
  y: number;
  hard?: boolean;
}

export class PartBuilder extends PartMerger<Finish> {
  constructor() {
    super(3, (finish) => [finish.roughness, finish.metalness, finish.grain]);
  }
}

function profileNormal(from: ProfilePoint, to: ProfilePoint): [number, number] {
  const dr = to.r - from.r;
  const dy = to.y - from.y;
  const length = Math.hypot(dr, dy);
  return [dy / length, -dr / length];
}

function blend(a: [number, number], b: [number, number]): [number, number] {
  const length = Math.hypot(a[0] + b[0], a[1] + b[1]);
  return [(a[0] + b[0]) / length, (a[1] + b[1]) / length];
}

export function revolve(profile: readonly ProfilePoint[], segments: number): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const segmentNormals = profile.slice(1).map((point, k) => profileNormal(profile[k]!, point));
  const push = (point: ProfilePoint, normal: [number, number], step: number) => {
    const angle = (step / segments) * Math.PI * 2;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    positions.push(point.r * sin, point.y, point.r * cos);
    normals.push(normal[0] * sin, normal[1], normal[0] * cos);
  };
  for (let k = 0; k < segmentNormals.length; k++) {
    const from = profile[k]!;
    const to = profile[k + 1]!;
    const own = segmentNormals[k]!;
    const fromNormal = k > 0 && !from.hard ? blend(segmentNormals[k - 1]!, own) : own;
    const toNormal = k < segmentNormals.length - 1 && !to.hard ? blend(own, segmentNormals[k + 1]!) : own;
    for (let i = 0; i < segments; i++) {
      if (from.r > 0) {
        push(from, fromNormal, i);
        push(from, fromNormal, i + 1);
        push(to, toNormal, i);
      }
      if (to.r > 0) {
        push(to, toNormal, i + 1);
        push(to, toNormal, i);
        push(from, fromNormal, i + 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  return geometry;
}

export function box(width: number, height: number, depth: number): BufferGeometry {
  return new BoxGeometry(width, height, depth);
}
