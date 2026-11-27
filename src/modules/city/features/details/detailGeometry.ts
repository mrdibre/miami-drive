import { BufferGeometry, CylinderGeometry, Float32BufferAttribute, Matrix4, Quaternion, Vector2, Vector3 } from 'three/webgpu';
import { chamferedBox, PartMerger } from '../../model/meshParts';
import type { DetailKind } from '../../model/cityData';
import { detailsConfig } from './config';

interface Finish {
  color: string;
  roughness: number;
  metalness: number;
  tinted: boolean;
  stripe?: (x: number) => number;
}

const NO_STRIPE = -1;
const UP = new Vector3(0, 1, 0);

class DetailBuilder extends PartMerger<Finish> {
  constructor() {
    super(4, (finish, position) => [finish.roughness, finish.metalness, finish.tinted ? 1 : 0, finish.stripe ? finish.stripe(position.x) : NO_STRIPE]);
  }

  triangle(a: Vector3, b: Vector3, c: Vector3, finish: Finish, outward?: Vector3): this {
    const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    if (outward && normal.dot(outward) < 0) return this.triangle(a, c, b, finish);
    return this.vertex(a, normal, finish).vertex(b, normal, finish).vertex(c, normal, finish);
  }

  panel(a: Vector3, b: Vector3, c: Vector3, finish: Finish): this {
    return this.triangle(a, b, c, finish).triangle(a, c, b, finish);
  }

  prism(outline: readonly Vector2[], bottom: number, top: number, finish: Finish): this {
    const centre = outline.reduce((sum, point) => sum.add(point), new Vector2()).divideScalar(outline.length);
    const at = (point: Vector2, y: number) => new Vector3(point.x, y, point.y);
    for (let i = 0; i < outline.length; i++) {
      const from = outline[i]!;
      const to = outline[(i + 1) % outline.length]!;
      const middle = new Vector2().addVectors(from, to).multiplyScalar(0.5).sub(centre);
      const outward = new Vector3(middle.x, 0, middle.y);
      this.triangle(at(from, bottom), at(to, bottom), at(to, top), finish, outward);
      this.triangle(at(from, bottom), at(to, top), at(from, top), finish, outward);
      this.triangle(at(centre, top), at(from, top), at(to, top), finish, UP);
      this.triangle(at(centre, bottom), at(from, bottom), at(to, bottom), finish, UP.clone().negate());
    }
    return this;
  }
}

const bevelledBox = (width: number, height: number, depth: number) => chamferedBox(width, height, depth, detailsConfig.bevel);

function rodMatrix(from: Vector3, to: Vector3): Matrix4 {
  const direction = new Vector3().subVectors(to, from).normalize();
  const middle = new Vector3().addVectors(from, to).multiplyScalar(0.5);
  return new Matrix4().compose(middle, new Quaternion().setFromUnitVectors(UP, direction), new Vector3(1, 1, 1));
}

function rod(builder: DetailBuilder, from: Vector3, to: Vector3, radius: number, sides: number, finish: Finish): void {
  builder.add(new CylinderGeometry(radius, radius, from.distanceTo(to), sides, 1, true), finish, rodMatrix(from, to));
}

const translate = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z - detailsConfig.wallEmbed);

function finishes() {
  const { finish } = detailsConfig;
  const trim: Finish = { color: finish.trimColor, roughness: finish.paintRoughness, metalness: 0, tinted: false };
  const metal: Finish = { color: finish.metalColor, roughness: finish.metalRoughness, metalness: 1, tinted: false };
  const tintedPaint: Finish = { ...trim, tinted: true };
  return { trim, metal, tintedPaint };
}

function awning(builder: DetailBuilder, width: number): void {
  const cfg = detailsConfig.awning;
  const { metal } = finishes();
  const stripes = Math.max(1, Math.round(width / (2 * cfg.stripeWidth)));
  const scallopWidth = width / (2 * stripes);
  const fabric: Finish = {
    color: '#ffffff',
    roughness: detailsConfig.finish.fabricRoughness,
    metalness: 0,
    tinted: true,
    stripe: (x) => (x + width / 2) / (2 * scallopWidth),
  };
  const half = width / 2;
  const front = cfg.projection - detailsConfig.wallEmbed;
  const back = -detailsConfig.wallEmbed;
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  builder
    .panel(v(-half, cfg.rise, back), v(-half, 0, front), v(half, 0, front), fabric)
    .panel(v(-half, cfg.rise, back), v(half, 0, front), v(half, cfg.rise, back), fabric);
  for (const x of [-half, half]) builder.panel(v(x, cfg.rise, back), v(x, 0, back), v(x, 0, front), fabric);
  const hem = (x: number) => {
    const t = ((x + half) / scallopWidth) % 1;
    return -cfg.valanceDepth - cfg.scallopDepth * Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
  };
  const steps = stripes * 2 * cfg.scallopSegments;
  for (let i = 0; i < steps; i++) {
    const x0 = -half + (i / steps) * width;
    const x1 = -half + ((i + 1) / steps) * width;
    const bottom1 = (i + 1) % cfg.scallopSegments === 0 ? -cfg.valanceDepth : hem(x1);
    builder
      .panel(v(x0, hem(x0), front), v(x1, bottom1, front), v(x1, 0, front), fabric)
      .panel(v(x0, hem(x0), front), v(x1, 0, front), v(x0, 0, front), fabric);
  }
  rod(builder, v(-half, 0, front), v(half, 0, front), cfg.frameRadius, cfg.frameSides, metal);
}

function balcony(builder: DetailBuilder, width: number): void {
  const cfg = detailsConfig.balcony;
  const { trim } = finishes();
  builder.add(bevelledBox(width, cfg.slabThickness, cfg.depth), trim, translate(0, cfg.slabThickness / 2, cfg.depth / 2));
}

export function createRailingGeometry(width: number): BufferGeometry {
  const cfg = detailsConfig.balcony;
  const side = width / 2 - cfg.railInset;
  const front = cfg.depth - cfg.railInset - detailsConfig.wallEmbed;
  const back = -detailsConfig.wallEmbed;
  const bottom = cfg.slabThickness;
  const top = bottom + cfg.railHeights[cfg.railHeights.length - 1]! + cfg.topRailRadius;
  const bays = Math.max(1, Math.ceil((side * 2) / cfg.postSpacing));
  const positions: number[] = [];
  const normals: number[] = [];
  const rail: number[] = [];
  const panel = (from: Vector3, to: Vector3, normal: Vector3, postPitch: number) => {
    const length = from.distanceTo(to);
    const corners = [
      [from, 0, bottom],
      [to, length, bottom],
      [to, length, top],
      [from, 0, top],
    ] as const;
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [point, u, y] = corners[k]!;
      positions.push(point.x, y, point.z);
      normals.push(normal.x, normal.y, normal.z);
      rail.push(u, y - bottom, postPitch);
    }
  };
  panel(new Vector3(-side, 0, front), new Vector3(side, 0, front), new Vector3(0, 0, 1), (side * 2) / bays);
  for (const x of [-side, side]) panel(new Vector3(x, 0, front), new Vector3(x, 0, back), new Vector3(Math.sign(x), 0, 0), front - back);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('rail', new Float32BufferAttribute(rail, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

function eyebrow(builder: DetailBuilder, width: number): void {
  const cfg = detailsConfig.eyebrow;
  const { trim } = finishes();
  const half = width / 2;
  const radius = Math.min(cfg.cornerRadius, cfg.depth * 0.9, half * 0.9);
  const outline: Vector2[] = [new Vector2(-half, 0), new Vector2(half, 0)];
  for (const [cx, start] of [[half - radius, 0], [-half + radius, Math.PI / 2]] as const) {
    for (let i = 0; i <= cfg.cornerSegments; i++) {
      const angle = start + (i / cfg.cornerSegments) * (Math.PI / 2);
      outline.push(new Vector2(cx + Math.cos(angle) * radius, cfg.depth - radius + Math.sin(angle) * radius));
    }
  }
  builder.prism(outline.map((point) => new Vector2(point.x, point.y - detailsConfig.wallEmbed)), 0, cfg.thickness, trim);
}

function fin(builder: DetailBuilder, width: number): void {
  const cfg = detailsConfig.fin;
  const { tintedPaint } = finishes();
  builder.add(bevelledBox(width, cfg.height, cfg.depth), tintedPaint, translate(0, cfg.height / 2, cfg.depth / 2));
  let base = cfg.height;
  for (const step of cfg.steps) {
    const depth = cfg.depth * step.depth;
    builder.add(bevelledBox(width * step.width, step.height, depth), tintedPaint, translate(0, base + step.height / 2, depth / 2));
    base += step.height;
  }
}

const BUILDERS: Record<DetailKind, (builder: DetailBuilder, width: number) => void> = { awning, balcony, eyebrow, fin };

export function createDetailGeometry(kind: DetailKind, width: number): BufferGeometry {
  const builder = new DetailBuilder();
  BUILDERS[kind](builder, width);
  return builder.build();
}
