import type { Material } from 'three/webgpu';

const OPT_OUT = 'noScreenSpaceReflections';

export function excludeFromScreenSpaceReflections(material: Material): void {
  material.userData[OPT_OUT] = true;
}

export function receivesScreenSpaceReflections(material: Material): boolean {
  return material.userData[OPT_OUT] !== true;
}
