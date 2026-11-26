import { Group, PointLight } from 'three/webgpu';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import { palette } from '../../../../shared/theme/palette';

const LIGHT_COUNT = 12;
const LIGHT_DISTANCE = 30;
const LIGHT_DECAY = 2;
const LIGHT_DROP = 0.2;
const LIGHT_INTENSITY = 5;
const RESELECT_MS = 250;

export interface StreetLights {
  group: Group;
  update(carX: number, carZ: number, now: number): void;
}

export function createStreetLights(lamps: readonly Float32Array[], height: number, standing: Uint8Array): StreetLights {
  const group = new Group();
  const positions = Float32Array.from(lamps.flatMap((list) => [...list]));
  const lampCount = positions.length / 2;
  const lights: PointLight[] = [];
  for (let i = 0; i < Math.min(LIGHT_COUNT, lampCount); i++) {
    const light = new PointLight(palette.lampLight, 0, LIGHT_DISTANCE, LIGHT_DECAY);
    light.position.y = height - LIGHT_DROP;
    lights.push(light);
    group.add(light);
  }

  const nearest = new Int32Array(lights.length);
  const nearestDistance = new Float64Array(lights.length);
  let selectedAt = Number.NEGATIVE_INFINITY;

  const select = (carX: number, carZ: number) => {
    nearestDistance.fill(Number.POSITIVE_INFINITY);
    for (let lamp = 0; lamp < lampCount; lamp++) {
      if (!standing[lamp]) continue;
      const dx = positions[lamp * 2]! - carX;
      const dz = positions[lamp * 2 + 1]! - carZ;
      const distance = dx * dx + dz * dz;
      let slot = lights.length - 1;
      if (distance >= nearestDistance[slot]!) continue;
      while (slot > 0 && nearestDistance[slot - 1]! > distance) {
        nearestDistance[slot] = nearestDistance[slot - 1]!;
        nearest[slot] = nearest[slot - 1]!;
        slot--;
      }
      nearestDistance[slot] = distance;
      nearest[slot] = lamp;
    }
    lights.forEach((light, slot) => {
      light.position.x = positions[nearest[slot]! * 2]!;
      light.position.z = positions[nearest[slot]! * 2 + 1]!;
    });
  };

  return {
    group,
    update(carX, carZ, now) {
      if (lights.length === 0) return;
      if (now - selectedAt >= RESELECT_MS) {
        selectedAt = now;
        select(carX, carZ);
      }
      for (let slot = 0; slot < lights.length; slot++) {
        lights[slot]!.intensity = standing[nearest[slot]!] ? LIGHT_INTENSITY * nightFactor.value : 0;
      }
    },
  };
}
