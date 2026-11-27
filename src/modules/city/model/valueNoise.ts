import { dot, floor, fract, mix, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';

function hash(p: Node<'vec2'>): Node<'float'> {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031));
  const q = p3.add(dot(p3, p3.yzx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
}

export function valueNoise(p: Node<'vec2'>): Node<'float'> {
  const cell = floor(p);
  const f = fract(p);
  const w = f.mul(f).mul(f.mul(-2).add(3));
  const bottom = mix(hash(cell), hash(cell.add(vec2(1, 0))), w.x);
  const top = mix(hash(cell.add(vec2(0, 1))), hash(cell.add(vec2(1, 1))), w.x);
  return mix(bottom, top, w.y);
}
