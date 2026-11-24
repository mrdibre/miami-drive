import { color, uniform } from 'three/tsl';
import { BoxGeometry, Group, Mesh, MeshStandardNodeMaterial, Object3D, SpotLight, type Node } from 'three/webgpu';
import { nightFactor } from '../render/timeUniforms';
import { palette } from '../theme/palette';
import type { CarConfig } from './carConfig';

const BEAM_INTENSITY = 250;
const BEAM_ANGLE = 0.5;
const BEAM_PENUMBRA = 0.6;
const BEAM_DISTANCE = 80;
const BEAM_DECAY = 2;
const BEAM_TARGET = { y: -1, z: -25 };
const CORNER_INSET = 0.25;
const LAMP_SIZE = { x: 0.3, y: 0.12, z: 0.06 };
const HEAD_ON_GLOW = 3;
const HEAD_OFF_GLOW = 0.2;
const TAIL_ON_GLOW = 0.8;
const TAIL_OFF_GLOW = 0.1;
const BRAKE_GLOW = 4;
const BRAKE_THRESHOLD = 0.1;
const HEADLIGHT_FADE_START = 0.2;
const HEADLIGHT_FADE_END = 0.6;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

function createLampMaterial(hex: string, strength: Node<'float'>): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: hex, roughness: 0.4 });
  material.emissiveNode = color(hex).mul(strength);
  return material;
}

export function createVehicleLights(cfg: CarConfig, root: Group): { update(brake: number): void } {
  const { halfExtents } = cfg.chassis;
  const cornerX = halfExtents.x - CORNER_INSET;
  const lampGeometry = new BoxGeometry(LAMP_SIZE.x, LAMP_SIZE.y, LAMP_SIZE.z);

  const headGlow = uniform(HEAD_OFF_GLOW);
  const tailGlow = uniform(TAIL_OFF_GLOW);
  const headMaterial = createLampMaterial(palette.headlight, headGlow);
  const tailMaterial = createLampMaterial(palette.tailLight, tailGlow);

  const beams: SpotLight[] = [];
  for (const side of [-1, 1]) {
    const head = new Mesh(lampGeometry, headMaterial);
    head.position.set(side * cornerX, 0, -halfExtents.z);
    const tail = new Mesh(lampGeometry, tailMaterial);
    tail.position.set(side * cornerX, 0, halfExtents.z);

    const beam = new SpotLight(palette.headlight, 0, BEAM_DISTANCE, BEAM_ANGLE, BEAM_PENUMBRA, BEAM_DECAY);
    beam.position.copy(head.position);
    const target = new Object3D();
    target.position.set(side * cornerX, BEAM_TARGET.y, BEAM_TARGET.z);
    beam.target = target;

    root.add(head, tail, beam, target);
    beams.push(beam);
  }

  return {
    update(brake) {
      const headlights = smoothstep(HEADLIGHT_FADE_START, HEADLIGHT_FADE_END, nightFactor.value);
      for (const beam of beams) beam.intensity = BEAM_INTENSITY * headlights;
      headGlow.value = HEAD_OFF_GLOW + (HEAD_ON_GLOW - HEAD_OFF_GLOW) * headlights;
      const tailOn = TAIL_OFF_GLOW + (TAIL_ON_GLOW - TAIL_OFF_GLOW) * headlights;
      tailGlow.value = brake > BRAKE_THRESHOLD ? BRAKE_GLOW : tailOn;
    },
  };
}
