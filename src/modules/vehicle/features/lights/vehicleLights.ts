import { color, uniform } from 'three/tsl';
import { BoxGeometry, MathUtils, Mesh, MeshStandardNodeMaterial, Object3D, SpotLight, type Node } from 'three/webgpu';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import { palette } from '../../../../shared/theme/palette';
import type { DamageState, LampId } from '../../model/damage';
import type { VehicleView } from '../../model/vehicleView';

const BEAM_INTENSITY = 250;
const BEAM_ANGLE = 0.5;
const BEAM_PENUMBRA = 0.6;
const BEAM_DISTANCE = 80;
const BEAM_DECAY = 2;
const BEAM_TARGET = { y: -1, z: -25 };
const LAMP_SIZE = { x: 0.22, y: 0.07, z: 0.04 };
const LAMP_PROUD = 0.02;
const HEAD_ON_GLOW = 3;
const HEAD_OFF_GLOW = 0.2;
const TAIL_ON_GLOW = 0.8;
const TAIL_OFF_GLOW = 0.1;
const BRAKE_GLOW = 4;
const BRAKE_THRESHOLD = 0.1;
const HEADLIGHT_FADE_START = 0.2;
const HEADLIGHT_FADE_END = 0.6;

function createLampMaterial(hex: string, strength: Node<'float'>): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: hex, roughness: 0.4 });
  material.emissiveNode = color(hex).mul(strength);
  return material;
}

export interface VehicleLights {
  update(brake: number, damage: DamageState): void;
}

export function createVehicleLights({ root, lamps }: VehicleView, { beams: withBeams }: { beams: boolean }): VehicleLights {
  const lampGeometry = new BoxGeometry(LAMP_SIZE.x, LAMP_SIZE.y, LAMP_SIZE.z);

  const lamp = (id: LampId, hex: string, side: number, anchor: VehicleView['lamps']['head'], outward: number, offGlow: number) => {
    const glow = uniform(offGlow);
    const mesh = new Mesh(lampGeometry, createLampMaterial(hex, glow));
    mesh.position.set(side * anchor.x, anchor.y, anchor.z + outward * LAMP_PROUD);
    root.add(mesh);
    return { id, glow, mesh };
  };
  const heads = [
    lamp('headLeft', palette.headlight, -1, lamps.head, -1, HEAD_OFF_GLOW),
    lamp('headRight', palette.headlight, 1, lamps.head, -1, HEAD_OFF_GLOW),
  ];
  const tails = [
    lamp('tailLeft', palette.tailLight, -1, lamps.tail, 1, TAIL_OFF_GLOW),
    lamp('tailRight', palette.tailLight, 1, lamps.tail, 1, TAIL_OFF_GLOW),
  ];

  const beams = withBeams
    ? heads.map(({ id, mesh }) => {
        const beam = new SpotLight(palette.headlight, 0, BEAM_DISTANCE, BEAM_ANGLE, BEAM_PENUMBRA, BEAM_DECAY);
        beam.position.copy(mesh.position);
        const target = new Object3D();
        target.position.set(mesh.position.x, mesh.position.y + BEAM_TARGET.y, BEAM_TARGET.z);
        beam.target = target;
        root.add(beam, target);
        return { id, beam };
      })
    : [];

  return {
    update(brake, { broken, phase }) {
      const dark = phase === 'wrecked';
      const headlights = MathUtils.smoothstep(nightFactor.value, HEADLIGHT_FADE_START, HEADLIGHT_FADE_END);
      for (const { id, beam } of beams) beam.intensity = dark || broken[id] ? 0 : BEAM_INTENSITY * headlights;
      const headOn = HEAD_OFF_GLOW + (HEAD_ON_GLOW - HEAD_OFF_GLOW) * headlights;
      for (const { id, glow } of heads) glow.value = dark || broken[id] ? 0 : headOn;
      const tailOn = brake > BRAKE_THRESHOLD ? BRAKE_GLOW : TAIL_OFF_GLOW + (TAIL_ON_GLOW - TAIL_OFF_GLOW) * headlights;
      for (const { id, glow } of tails) glow.value = dark || broken[id] ? 0 : tailOn;
    },
  };
}
