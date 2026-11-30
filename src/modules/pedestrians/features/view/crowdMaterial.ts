import { MeshStandardNodeMaterial, type Node, type NodeBuilder, type Texture } from 'three/webgpu';
import { attribute, dot, int, ivec2, normalLocal, positionLocal, positionPrevious, texture, vec3, vec4 } from 'three/tsl';
import { BONE_TEXELS } from './crowdPose';

type TextureNode = ReturnType<typeof texture>;
type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;
type UintNode = Node<'uint'>;

const ROUGHNESS = 0.8;
const ALPHA_TEST = 0.5;

const skinIndex = attribute('skinIndex', 'uvec4');
const skinWeight = attribute('skinWeight', 'vec4');
const slot = int(attribute('crowdSlot', 'float'));

// The typings leave a texture load's result untyped; the bone textures hold RGBA floats.
const texel = (bones: TextureNode, x: Node<'int'>) => bones.load(ivec2(x, slot)) as unknown as Vec4Node;

function transformed(bones: TextureNode, joint: UintNode, point: Vec4Node): Vec3Node {
  const x = int(joint).mul(BONE_TEXELS);
  return vec3(dot(texel(bones, x), point), dot(texel(bones, x.add(1)), point), dot(texel(bones, x.add(2)), point));
}

function skinned(bones: TextureNode, point: Vec4Node): Vec3Node {
  return transformed(bones, skinIndex.x, point)
    .mul(skinWeight.x)
    .add(transformed(bones, skinIndex.y, point).mul(skinWeight.y))
    .add(transformed(bones, skinIndex.z, point).mul(skinWeight.z))
    .add(transformed(bones, skinIndex.w, point).mul(skinWeight.w));
}

type PreviousDataBuilder = NodeBuilder & { needsPreviousData(): boolean };

// Every pedestrian sharing an avatar is one instance of its mesh; each reads its own row of world-space skinning
// matrices, so the meshes stay at the origin with no instance matrices. The previous frame's rows feed TRAA's velocity.
export class CrowdMaterial extends MeshStandardNodeMaterial {
  constructor(
    map: Texture,
    private readonly current: TextureNode,
    private readonly previous: TextureNode,
  ) {
    super();
    const colour = texture(map);
    this.colorNode = colour.rgb;
    this.opacityNode = colour.a;
    this.alphaTest = ALPHA_TEST;
    this.roughness = ROUGHNESS;
    this.metalness = 0;
  }

  override setupPosition(builder: NodeBuilder): Node {
    if ((builder as PreviousDataBuilder).needsPreviousData()) {
      positionPrevious.assign(skinned(this.previous, vec4(positionPrevious, 1)));
    }
    normalLocal.assign(skinned(this.current, vec4(normalLocal, 0)).normalize());
    positionLocal.assign(skinned(this.current, vec4(positionLocal, 1)));
    return super.setupPosition(builder);
  }
}
