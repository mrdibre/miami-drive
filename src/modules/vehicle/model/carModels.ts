import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Object3D } from 'three/webgpu';

export type CarLod = 'lod0' | 'lod1' | 'lod2';

export interface LampAnchor {
  x: number;
  y: number;
  z: number;
}

export interface CarModelMeta {
  name: string;
  wheelbase: number;
  wheelRadius: number;
  wheelCenterHeight: number;
  headlight: LampAnchor;
  taillight: LampAnchor;
}

export interface CarModel {
  meta: CarModelMeta;
  lods: Record<CarLod, Object3D>;
}

const CAR_NAMES = ['f40', 'gto288', 'sf90', 'roma'] as const;
const CAR_ROOT = `${import.meta.env.BASE_URL}assets/cars`;
const LODS: readonly CarLod[] = ['lod0', 'lod1', 'lod2'];

export async function loadCarModels(onProgress?: (fraction: number) => void): Promise<CarModel[]> {
  const draco = new DRACOLoader();
  const loader = new GLTFLoader().setDRACOLoader(draco);
  let loaded = 0;
  const loads = CAR_NAMES.map(async (name): Promise<CarModel> => {
    const gltf = await loader.loadAsync(`${CAR_ROOT}/${name}.glb`);
    onProgress?.(++loaded / CAR_NAMES.length);
    const meta = JSON.parse(gltf.scene.userData.car as string) as CarModelMeta;
    const lods = Object.fromEntries(
      LODS.map((lod) => {
        const node = gltf.scene.getObjectByName(lod);
        if (!node) throw new Error(`Car model ${name} has no ${lod}`);
        return [lod, node];
      }),
    ) as Record<CarLod, Object3D>;
    return { meta, lods };
  });
  try {
    return await Promise.all(loads);
  } finally {
    await Promise.allSettled(loads);
    draco.dispose();
  }
}
