import RAPIER from '@dimforge/rapier3d-compat';
import {
  ConeGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  RingGeometry,
} from 'three/webgpu';
import { abs, color, float, fract, fwidth, max, min, mix, positionWorld, smoothstep } from 'three/tsl';
import { palette } from '../theme/palette';

const HALF_EXTENT = 1000;
const WALL_HALF_HEIGHT = 0.5;
const WALL_HALF_THICKNESS = 0.5;
const GROUND_FRICTION = 1.0;

const BRAKING_LENGTH = 100;
const BRAKING_LINE_SPACING = 10;
const BRAKING_WIDTH = 8;
const SKID_PAD_RADIUS = 30;
const SKID_PAD_CENTER_X = 60;
const SLALOM_CONE_COUNT = 30;
const SLALOM_SPACING = 8;
const SLALOM_OFFSET = 3;
const SLALOM_X = -40;

export function addTestTrackColliders(world: RAPIER.World): void {
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(HALF_EXTENT, 0.5, HALF_EXTENT)
      .setTranslation(0, -0.5, 0)
      .setFriction(GROUND_FRICTION),
  );

  const walls: [number, number, number, number][] = [
    [HALF_EXTENT + WALL_HALF_THICKNESS, 0, WALL_HALF_THICKNESS, HALF_EXTENT],
    [-HALF_EXTENT - WALL_HALF_THICKNESS, 0, WALL_HALF_THICKNESS, HALF_EXTENT],
    [0, HALF_EXTENT + WALL_HALF_THICKNESS, HALF_EXTENT, WALL_HALF_THICKNESS],
    [0, -HALF_EXTENT - WALL_HALF_THICKNESS, HALF_EXTENT, WALL_HALF_THICKNESS],
  ];
  for (const [x, z, halfX, halfZ] of walls) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfX, WALL_HALF_HEIGHT, halfZ)
        .setTranslation(x, WALL_HALF_HEIGHT, z)
        .setFriction(GROUND_FRICTION),
    );
  }
}

function createGridMaterial(): MeshStandardNodeMaterial {
  const lineDistance = (spacing: number) => {
    const scaled = positionWorld.xz.div(spacing);
    const toLine = abs(fract(scaled.sub(0.5)).sub(0.5));
    const aa = fwidth(scaled);
    const line = min(toLine.x.div(aa.x), toLine.y.div(aa.y));
    return float(1).sub(min(line, 1));
  };
  const minorFade = float(1).sub(smoothstep(0.35, 0.7, max(fwidth(positionWorld.x), fwidth(positionWorld.z))));
  const minor = lineDistance(1).mul(minorFade).mul(0.25);
  const major = lineDistance(10).mul(0.6);
  const lines = max(minor, major);

  const material = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  material.colorNode = mix(color(palette.cream), color(palette.violet), lines);
  return material;
}

function createBrakingStraight(): Group {
  const group = new Group();
  const material = new MeshBasicNodeMaterial({ color: palette.cream });
  const lineGeometry = new PlaneGeometry(BRAKING_WIDTH, 0.4).rotateX(-Math.PI / 2);
  for (let z = 0; z >= -BRAKING_LENGTH; z -= BRAKING_LINE_SPACING) {
    const line = new Mesh(lineGeometry, material);
    line.position.set(0, 0.02, z);
    group.add(line);
  }
  const edgeGeometry = new PlaneGeometry(0.3, BRAKING_LENGTH).rotateX(-Math.PI / 2);
  for (const side of [-1, 1]) {
    const edge = new Mesh(edgeGeometry, material);
    edge.position.set((side * BRAKING_WIDTH) / 2, 0.02, -BRAKING_LENGTH / 2);
    group.add(edge);
  }
  return group;
}

function createSkidPad(): Mesh {
  const geometry = new RingGeometry(SKID_PAD_RADIUS - 0.2, SKID_PAD_RADIUS + 0.2, 128).rotateX(-Math.PI / 2);
  const pad = new Mesh(geometry, new MeshBasicNodeMaterial({ color: palette.mint }));
  pad.position.set(SKID_PAD_CENTER_X, 0.02, 0);
  return pad;
}

function createSlalom(): InstancedMesh {
  const geometry = new ConeGeometry(0.2, 0.6, 16).translate(0, 0.3, 0);
  const cones = new InstancedMesh(geometry, new MeshStandardNodeMaterial({ color: palette.sunsetOrange }), SLALOM_CONE_COUNT);
  const matrix = new Matrix4();
  for (let i = 0; i < SLALOM_CONE_COUNT; i++) {
    const x = SLALOM_X + (i % 2 === 0 ? -SLALOM_OFFSET : SLALOM_OFFSET);
    matrix.makeTranslation(x, 0, -SLALOM_SPACING * i);
    cones.setMatrixAt(i, matrix);
  }
  return cones;
}

export function createTestTrackScene(): Group {
  const group = new Group();

  const ground = new Mesh(new PlaneGeometry(HALF_EXTENT * 2, HALF_EXTENT * 2).rotateX(-Math.PI / 2), createGridMaterial());
  group.add(ground, createBrakingStraight(), createSkidPad(), createSlalom());

  group.add(new HemisphereLight(palette.cream, palette.violet, 1.2));
  const sun = new DirectionalLight(palette.cream, 2.5);
  sun.position.set(80, 120, 60);
  group.add(sun);

  return group;
}

