import { DoubleSide, MeshStandardNodeMaterial, type MeshStandardMaterial, type Node, type NodeBuilder } from 'three/webgpu';
import { attribute, deltaTime, positionLocal, positionPrevious, sin, texture, time, vec3 } from 'three/tsl';
import { INSTANCE_TINT, LEAF_ALPHA_TEST, WIND } from './config';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

const TAU = Math.PI * 2;

const palmInstance = attribute('palmInstance', 'vec3');
const palmWind = attribute('palmWind', 'vec3');

function windOffset(at: FloatNode): Vec3Node {
  const direction = vec3(WIND.directionX, 0, WIND.directionZ);
  const phase = palmInstance.z
    .mul(TAU)
    .add(palmInstance.x.mul(WIND.directionX).add(palmInstance.y.mul(WIND.directionZ)).mul(WIND.gustWavenumber));
  const gust = sin(at.mul(WIND.bendFrequency).add(phase))
    .mul(0.65)
    .add(sin(at.mul(WIND.gustFrequency).add(phase.mul(1.3)).add(1.7)).mul(0.35));
  const bend = palmWind.x.mul(gust.mul(WIND.bendGust).add(WIND.bendMean));
  const crossBend = palmWind.x.mul(sin(at.mul(WIND.crossFrequency).add(phase.mul(0.7)))).mul(WIND.bendCross);
  const flutter = palmWind.y
    .mul(WIND.flutter)
    .mul(sin(at.mul(WIND.flutterFrequency).add(phase).add(palmWind.z.mul(TAU))).add(gust.mul(0.5)));
  const sway = vec3(direction.x.mul(bend).sub(direction.z.mul(crossBend)), 0, direction.z.mul(bend).add(direction.x.mul(crossBend)));
  return sway.add(direction.mul(flutter.mul(WIND.flutterAlongWind))).add(vec3(0, flutter, 0));
}

type PreviousDataBuilder = NodeBuilder & { needsPreviousData(): boolean };

// The velocity MRT reads positionPrevious, which three only moves by the previous instance matrix; the wind applied
// in positionNode must be replayed at the previous frame's time or TRAA sees the whole sway as motion and smears it.
class SwayingMaterial extends MeshStandardNodeMaterial {
  constructor() {
    super();
    this.positionNode = positionLocal.add(windOffset(time));
  }

  override setupPosition(builder: NodeBuilder): Node {
    const position = super.setupPosition(builder);
    if ((builder as PreviousDataBuilder).needsPreviousData()) {
      positionPrevious.assign(positionPrevious.add(windOffset(time.sub(deltaTime))));
    }
    return position;
  }
}

export function createPalmMaterial(source: MeshStandardMaterial, leaf: boolean): MeshStandardNodeMaterial {
  const material = new SwayingMaterial();
  const tint = palmInstance.z.sub(0.5).mul(INSTANCE_TINT).add(1);
  material.colorNode = source.map ? texture(source.map).rgb.mul(tint) : vec3(source.color.r, source.color.g, source.color.b).mul(tint);
  material.normalMap = source.normalMap;
  material.roughness = source.roughness;
  material.metalness = 0;
  if (leaf) {
    if (source.map) material.opacityNode = texture(source.map).a;
    material.alphaTest = LEAF_ALPHA_TEST;
    material.side = DoubleSide;
  }
  return material;
}
