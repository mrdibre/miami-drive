import { DirectionalLight, Group, HemisphereLight } from 'three/webgpu';
import { palette } from '../theme/palette';

export function createDaylight(): Group {
  const group = new Group();
  group.add(new HemisphereLight(palette.cream, palette.violet, 1.2));
  const sun = new DirectionalLight(palette.cream, 2.5);
  sun.position.set(80, 120, 60);
  group.add(sun);
  return group;
}
