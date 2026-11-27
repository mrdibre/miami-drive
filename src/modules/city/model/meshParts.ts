import { BufferGeometry, Color, Float32BufferAttribute, Matrix3, Matrix4, Vector3 } from 'three/webgpu';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

export class PartMerger<F extends { color: string }> {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly surfaces: number[] = [];

  constructor(
    private readonly surfaceSize: number,
    private readonly surfaceOf: (finish: F, position: Vector3) => readonly number[],
  ) {}

  vertex(position: Vector3, normal: Vector3, finish: F, tint = new Color(finish.color)): this {
    this.positions.push(position.x, position.y, position.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.colors.push(tint.r, tint.g, tint.b);
    this.surfaces.push(...this.surfaceOf(finish, position));
    return this;
  }

  add(part: BufferGeometry, finish: F, matrix = new Matrix4()): this {
    const geometry = part.index ? part.toNonIndexed() : part;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const normalMatrix = new Matrix3().getNormalMatrix(matrix);
    const tint = new Color(finish.color);
    const p = new Vector3();
    const n = new Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(matrix);
      n.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
      this.vertex(p, n, finish, tint);
    }
    return this;
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('surface', new Float32BufferAttribute(this.surfaces, this.surfaceSize));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function chamferedBox(width: number, height: number, depth: number, bevel: number): BufferGeometry {
  const b = Math.min(bevel, Math.min(width, height, depth) * 0.3);
  const [x, y, z] = [width / 2, height / 2, depth / 2];
  const points: Vector3[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        points.push(
          new Vector3(sx * x, sy * (y - b), sz * (z - b)),
          new Vector3(sx * (x - b), sy * y, sz * (z - b)),
          new Vector3(sx * (x - b), sy * (y - b), sz * z),
        );
      }
    }
  }
  return new ConvexGeometry(points);
}
