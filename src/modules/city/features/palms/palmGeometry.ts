import { BufferGeometry, Float32BufferAttribute, MathUtils, Vector3 } from 'three/webgpu';
import {
  CROWN_SHAPES,
  CROWNSHAFT_RINGS,
  CROWNSHAFT_SWELL,
  CROWNSHAFT_TAPER,
  FLARE_HEIGHT,
  FROND_FULL_WIDTH_AT,
  FROND_LEAFLETS_START,
  FROND_NORMAL_LIFT,
  FROND_PETIOLE_WIDTH,
  FROND_SECTIONS,
  FROND_TIP_NARROWING,
  TRUNK_RADIAL_SEGMENTS,
  TRUNK_RINGS,
  type CrownShape,
  type PalmVariant,
} from './config';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const UP = new Vector3(0, 1, 0);
const ACROSS = [-1, -0.5, 0, 0.5, 1] as const;

interface Ring {
  s: number;
  radius: number;
  crownshaft: number;
}

interface MeshBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  wind: number[];
  shade: number[];
  indices: number[];
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const emptyBuffers = (): MeshBuffers => ({ positions: [], normals: [], uvs: [], wind: [], shade: [], indices: [] });

function toGeometry(buffers: MeshBuffers, shadeSize: number): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(buffers.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(buffers.normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(buffers.uvs, 2));
  geometry.setAttribute('palmWind', new Float32BufferAttribute(buffers.wind, 3));
  geometry.setAttribute('palmShade', new Float32BufferAttribute(buffers.shade, shadeSize));
  geometry.setIndex(buffers.indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function trunkCentre(variant: PalmVariant, s: number): Vector3 {
  const { height, lean, leanRecovery, wobble } = variant;
  return new Vector3(height * lean * (s - leanRecovery * s * s), height * s, height * wobble * Math.sin(Math.PI * s));
}

function trunkTangent(variant: PalmVariant, s: number): Vector3 {
  const step = 0.01;
  return trunkCentre(variant, Math.min(1, s + step)).sub(trunkCentre(variant, Math.max(0, s - step))).normalize();
}

function trunkRadius(variant: PalmVariant, metres: number): number {
  const s = metres / (variant.height - variant.crownshaft);
  const taper = MathUtils.lerp(variant.baseRadius, variant.topRadius, s);
  return taper + variant.flare * Math.exp(-metres / FLARE_HEIGHT) + variant.bulge * Math.sin(Math.PI * s) ** 2;
}

function trunkRings(variant: PalmVariant): Ring[] {
  const trunkHeight = variant.height - variant.crownshaft;
  const rings: Ring[] = [];
  for (let i = 0; i <= TRUNK_RINGS; i++) {
    const metres = (trunkHeight * i) / TRUNK_RINGS;
    rings.push({ s: metres / variant.height, radius: trunkRadius(variant, metres), crownshaft: 0 });
  }
  if (variant.crownshaft === 0) return rings;
  const shaftBase = variant.topRadius + CROWNSHAFT_SWELL;
  for (let i = 0; i <= CROWNSHAFT_RINGS; i++) {
    const t = i / CROWNSHAFT_RINGS;
    const metres = trunkHeight + variant.crownshaft * t;
    rings.push({ s: metres / variant.height, radius: shaftBase * MathUtils.lerp(1, CROWNSHAFT_TAPER, t * t), crownshaft: 1 });
  }
  return rings;
}

export function createTrunkGeometry(variant: PalmVariant): BufferGeometry {
  const buffers = emptyBuffers();
  const rings = trunkRings(variant);
  const columns = TRUNK_RADIAL_SEGMENTS + 1;
  const side = new Vector3();
  const forward = new Vector3();
  const radial = new Vector3();
  rings.forEach((ring, r) => {
    const centre = trunkCentre(variant, ring.s);
    const tangent = trunkTangent(variant, ring.s);
    side.crossVectors(tangent, new Vector3(0, 0, 1)).normalize();
    forward.crossVectors(side, tangent);
    for (let j = 0; j < columns; j++) {
      const angle = (j / TRUNK_RADIAL_SEGMENTS) * Math.PI * 2;
      radial.copy(side).multiplyScalar(Math.cos(angle)).addScaledVector(forward, Math.sin(angle));
      const point = centre.clone().addScaledVector(radial, ring.radius);
      buffers.positions.push(point.x, point.y, point.z);
      buffers.normals.push(radial.x, radial.y, radial.z);
      buffers.uvs.push(j / TRUNK_RADIAL_SEGMENTS, ring.s * variant.height);
      buffers.wind.push(ring.s * ring.s, 0, 0);
      buffers.shade.push(ring.crownshaft, ring.s);
    }
    const next = rings[r + 1];
    if (!next || next.crownshaft !== ring.crownshaft) return;
    const base = r * columns;
    for (let j = 0; j < TRUNK_RADIAL_SEGMENTS; j++) {
      const a = base + j;
      const b = a + columns;
      buffers.indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  });
  return toGeometry(buffers, 2);
}

function frondWidth(variant: PalmVariant, along: number): number {
  const rise = MathUtils.smoothstep(along, FROND_LEAFLETS_START, FROND_FULL_WIDTH_AT);
  const tip = Math.max(0, (along - FROND_FULL_WIDTH_AT) / (1 - FROND_FULL_WIDTH_AT)) ** 1.5;
  return Math.max(FROND_PETIOLE_WIDTH, variant.leafletLength * rise * (1 - FROND_TIP_NARROWING * tip));
}

interface FrondSpec {
  origin: Vector3;
  azimuth: number;
  rise: number;
  age: number;
  random: number;
}

function addFrond(buffers: MeshBuffers, variant: PalmVariant, shape: CrownShape, frond: FrondSpec): void {
  const first = buffers.positions.length / 3;
  const rachis = frond.origin.clone();
  const point = new Vector3();
  const tangent = new Vector3();
  const side = new Vector3();
  const normal = new Vector3();
  const rolledSide = new Vector3();
  const rolledNormal = new Vector3();
  const leaflet = new Vector3();
  const droop = shape.droop * MathUtils.lerp(0.8, 1.2, frond.age);
  const curl = shape.curl * (frond.random - 0.5) * 2;
  const directionAt = (along: number): Vector3 => {
    const pitch = frond.rise - droop * along ** 1.6;
    const yaw = frond.azimuth + curl * along;
    return new Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
  };
  FROND_SECTIONS.forEach((along, k) => {
    if (k > 0) {
      const previous = FROND_SECTIONS[k - 1]!;
      rachis.addScaledVector(directionAt((previous + along) / 2), (along - previous) * variant.frondLength);
    }
    tangent.copy(directionAt(along));
    side.crossVectors(tangent, UP).normalize();
    normal.crossVectors(side, tangent);
    const roll = shape.roll * along * (frond.random < 0.5 ? -1 : 1);
    rolledSide.copy(side).multiplyScalar(Math.cos(roll)).addScaledVector(normal, Math.sin(roll));
    rolledNormal.copy(normal).multiplyScalar(Math.cos(roll)).addScaledVector(side, -Math.sin(roll));
    const width = frondWidth(variant, along);
    for (const across of ACROSS) {
      point.copy(rachis);
      const sign = Math.sign(across);
      if (sign !== 0) {
        const inner = width / 2;
        leaflet.copy(rolledSide).multiplyScalar(sign * Math.cos(shape.foldInner)).addScaledVector(rolledNormal, -Math.sin(shape.foldInner));
        point.addScaledVector(leaflet, inner);
        if (Math.abs(across) === 1) {
          leaflet.copy(rolledSide).multiplyScalar(sign * Math.cos(shape.foldOuter)).addScaledVector(rolledNormal, -Math.sin(shape.foldOuter));
          point.addScaledVector(leaflet, inner);
        }
      }
      buffers.positions.push(point.x, point.y, point.z);
      buffers.normals.push(0, 0, 0);
      buffers.uvs.push(across * width, along * variant.frondLength);
      buffers.wind.push(1, along ** 1.5, frond.random);
      buffers.shade.push(across, along, frond.random, frond.age);
    }
  });
  const columns = ACROSS.length;
  for (let k = 0; k < FROND_SECTIONS.length - 1; k++) {
    for (let c = 0; c < columns - 1; c++) {
      const a = first + k * columns + c;
      const b = a + columns;
      buffers.indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
}

function liftNormals(geometry: BufferGeometry): void {
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');
  const normal = new Vector3();
  for (let i = 0; i < normals.count; i++) {
    normal.fromBufferAttribute(normals, i).addScaledVector(UP, FROND_NORMAL_LIFT).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
}

export function createCrownGeometry(variant: PalmVariant, seed: number): BufferGeometry {
  const shape = CROWN_SHAPES[variant.species];
  const buffers = emptyBuffers();
  const top = trunkCentre(variant, 1);
  const random = seededRandom(seed);
  for (let i = 0; i < variant.fronds; i++) {
    const age = variant.fronds === 1 ? 0 : i / (variant.fronds - 1);
    const azimuth = i * GOLDEN_ANGLE + (random() - 0.5) * 0.3;
    const origin = top
      .clone()
      .add(new Vector3(Math.cos(azimuth) * shape.attachRadius, -shape.attachDrop * age, Math.sin(azimuth) * shape.attachRadius));
    const rise = MathUtils.lerp(shape.riseYoung, shape.riseOld, age) + (random() - 0.5) * 0.15;
    addFrond(buffers, variant, shape, { origin, azimuth, rise, age, random: random() });
  }
  const geometry = toGeometry(buffers, 4);
  liftNormals(geometry);
  return geometry;
}
