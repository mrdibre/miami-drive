import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Mesh, type MeshPhysicalMaterial, type MeshStandardMaterial, type Object3D } from 'three/webgpu';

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
  blended: BlendedMaterial[];
}

interface BlendedMaterial {
  material: MeshStandardMaterial & Partial<Pick<MeshPhysicalMaterial, 'transmission'>>;
  depthWrite: boolean;
  transmission: number;
}

const CAR_NAMES = ['f40', 'gto288', 'sf90', 'roma'] as const;
const CAR_ROOT = `${import.meta.env.BASE_URL}assets/cars`;
const LODS: readonly CarLod[] = ['lod0', 'lod1', 'lod2'];

function blendedMaterials(root: Object3D): BlendedMaterial[] {
  const found = new Set<BlendedMaterial['material']>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    for (const material of [object.material].flat() as BlendedMaterial['material'][]) if (material.transparent) found.add(material);
  });
  return [...found].map((material) => ({ material, depthWrite: material.depthWrite, transmission: material.transmission ?? 0 }));
}

// Alpha-blended materials (glass, and a few see-through parts some models carry) are drawn after TRAA, so they miss
// anti-aliasing, ambient occlusion and reflections. With TRAA on they are drawn in the scene pass instead, with
// alpha hashing: a per-pixel dither that TRAA's accumulation resolves into smooth transparency. Without TRAA the
// dither would show, so they blend as authored.
export function setCarTransparencyDithered(models: readonly CarModel[], dithered: boolean): void {
  for (const { material, depthWrite, transmission } of models.flatMap((model) => model.blended)) {
    material.transparent = !dithered;
    material.alphaHash = dithered;
    material.depthWrite = dithered || depthWrite;
    if (material.transmission !== undefined) material.transmission = dithered ? 0 : transmission;
    material.needsUpdate = true;
  }
}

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
    return { meta, lods, blended: blendedMaterials(gltf.scene) };
  });
  try {
    return await Promise.all(loads);
  } finally {
    await Promise.allSettled(loads);
    draco.dispose();
  }
}
