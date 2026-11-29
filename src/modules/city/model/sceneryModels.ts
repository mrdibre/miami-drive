import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { type BufferGeometry, Mesh, type MeshStandardMaterial, type Object3D } from 'three/webgpu';

export interface ModelPart {
  geometry: BufferGeometry;
  material: MeshStandardMaterial;
}

export interface PalmModel {
  trunk: Record<'near' | 'far', ModelPart>;
  leaf: Record<'near' | 'far', ModelPart>;
}

export const PROP_KINDS = ['hydrant', 'bench', 'trashcan'] as const;
export type PropKind = (typeof PROP_KINDS)[number];

export interface SceneryModels {
  palms: PalmModel[];
  props: Record<PropKind, ModelPart[]>;
}

const MODEL_ROOT = `${import.meta.env.BASE_URL}assets/scenery`;
const PALM_PART = /^palm(\d+)_(lod1_)?(trunk|leaf)$/;

function meshes(root: Object3D): Map<string, ModelPart> {
  const found = new Map<string, ModelPart>();
  root.traverse((object) => {
    if (object instanceof Mesh) found.set(object.name, { geometry: object.geometry, material: object.material as MeshStandardMaterial });
  });
  return found;
}

function palmsOf(parts: Map<string, ModelPart>): PalmModel[] {
  const palms = new Map<string, Partial<Record<'trunk' | 'leaf', Partial<Record<'near' | 'far', ModelPart>>>>>();
  for (const [name, part] of parts) {
    const match = PALM_PART.exec(name);
    if (!match) continue;
    const [, id, lod1, kind] = match as unknown as [string, string, string | undefined, 'trunk' | 'leaf'];
    const palm = palms.get(id!) ?? {};
    palm[kind] = { ...palm[kind], [lod1 ? 'far' : 'near']: part };
    palms.set(id!, palm);
  }
  return [...palms.values()].map((palm) => {
    const { trunk, leaf } = palm;
    if (!trunk?.near || !trunk.far || !leaf?.near || !leaf.far) throw new Error('Palm model is missing a part or level');
    return { trunk: { near: trunk.near, far: trunk.far }, leaf: { near: leaf.near, far: leaf.far } };
  });
}

function propsOf(parts: Map<string, ModelPart>): Record<PropKind, ModelPart[]> {
  return Object.fromEntries(
    PROP_KINDS.map((kind) => {
      const list = [...parts].filter(([name]) => name.startsWith(`${kind}_`)).map(([, part]) => part);
      if (list.length === 0) throw new Error(`Prop model has no ${kind}`);
      return [kind, list];
    }),
  ) as Record<PropKind, ModelPart[]>;
}

export async function loadSceneryModels(): Promise<SceneryModels> {
  const draco = new DRACOLoader();
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const loads = [loader.loadAsync(`${MODEL_ROOT}/palms.glb`), loader.loadAsync(`${MODEL_ROOT}/props.glb`)];
  try {
    const [palms, props] = await Promise.all(loads);
    return { palms: palmsOf(meshes(palms!.scene)), props: propsOf(meshes(props!.scene)) };
  } finally {
    await Promise.allSettled(loads);
    draco.dispose();
  }
}
