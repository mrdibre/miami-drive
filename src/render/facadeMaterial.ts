import { Color, EnvironmentNode, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  attribute,
  color,
  dot,
  float,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  normalGeometry,
  pmremTexture,
  positionWorld,
  select,
  smoothstep,
  step,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl';
import type { Node, NodeBuilder, TextureNode } from 'three/webgpu';
import { palette } from '../theme/palette';
import { gameHour, nightFactor } from './timeUniforms';

type FloatNode = Node<'float'>;

const TOWER_GLASS_LIGHTEN = 0.35;
const SHOPFRONT_STRENGTH = 0.6;
const UPPER_WINDOW_STRENGTH = 0.6;
const DAYTIME_GLOW = 0.25;
const SEED_SPREAD = 7919;
const WINDOW_ENVIRONMENT_GAIN = 8;

class FacadeMaterial extends MeshStandardNodeMaterial {
  constructor(private readonly environmentGain: FloatNode) {
    super();
  }

  // The scene environment is dimmed globally so matte walls do not wash out; glass needs it back to read as reflective.
  override setupEnvironment(builder: NodeBuilder): EnvironmentNode | null {
    const sceneEnvironment = (builder as NodeBuilder & { environmentNode: TextureNode | null }).environmentNode;
    if (this.envNode || !sceneEnvironment?.isTextureNode) return super.setupEnvironment(builder);
    return new EnvironmentNode(pmremTexture(sceneEnvironment.value).mul(this.environmentGain));
  }
}

function hash4(p: Node<'vec3'>): Node<'vec4'> {
  const p4 = fract(vec4(p.x, p.y, p.z, p.x).mul(vec4(0.1031, 0.103, 0.0973, 0.1099)));
  const q = p4.add(dot(p4, p4.wzxy.add(33.33)));
  return fract(q.xxyz.add(q.yzzw).mul(q.zywx));
}

function within(hour: FloatNode, on: FloatNode | number, off: FloatNode | number): FloatNode {
  return step(on, hour).mul(step(hour, off));
}

function litBetween(on: FloatNode | number, off: FloatNode | number): FloatNode {
  return max(within(gameHour, on, off), within(gameHour.add(24), on, off));
}

function windowMask(cellU: FloatNode, cellV: FloatNode, width: FloatNode, height: FloatNode): FloatNode {
  const edgeU = width.mul(0.5).sub(abs(fract(cellU).sub(0.5)));
  const edgeV = height.mul(0.5).sub(abs(fract(cellV).sub(0.5)));
  const aaU = fwidth(cellU);
  const aaV = fwidth(cellV);
  const sharp = smoothstep(aaU.mul(-0.5), aaU.mul(0.5), edgeU).mul(smoothstep(aaV.mul(-0.5), aaV.mul(0.5), edgeV));
  const distantBlend = smoothstep(0.3, 0.6, max(aaU, aaV));
  return mix(sharp, width.mul(height), distantBlend);
}

export function createFacadeMaterial(): MeshStandardNodeMaterial {
  const facade = attribute('facade', 'vec2');
  const seed = facade.x;
  const isDeco = facade.y.lessThan(0.5);
  const isTower = facade.y.greaterThan(1.5);
  const isResidential = isDeco.or(isTower).not();

  const normal = normalGeometry;
  const isWall = abs(normal.y).lessThan(0.5);
  const horizontal = vec2(normal.z.negate(), normal.x);
  const along = horizontal.div(max(length(horizontal), 1e-4));
  const u = dot(positionWorld.xz, along);
  const v = positionWorld.y;

  const floorHeight = select(isTower, float(3.8), select(isDeco, float(3.6), float(3.0)));
  const columnWidth = select(isTower, float(1.8), select(isDeco, float(3.2), float(2.8)));
  const cellU = u.div(columnWidth);
  const cellV = v.div(floorHeight);
  const floorIndex = floor(cellV);
  const columnIndex = floor(cellU);
  const isGroundFloor = floorIndex.lessThan(0.5);
  const isShopfront = isDeco.and(isGroundFloor);

  const upperWidth = select(isTower, float(0.85), select(isDeco, float(0.45), float(0.5)));
  const upperHeight = select(isTower, float(0.8), select(isDeco, float(0.5), float(0.55)));
  const width = select(isShopfront, float(0.8), upperWidth);
  const height = select(isShopfront, float(0.7), upperHeight);
  const hasWindow = isWall.and(isResidential.and(isGroundFloor).not());
  const glassMask = select(hasWindow, windowMask(cellU, cellV, width, height), float(0));

  const h = hash4(vec3(seed.mul(SEED_SPREAD), floorIndex, columnIndex));
  const evening = litBetween(h.x.mul(3).add(17.5), h.y.mul(4).add(22.5));
  const morning = step(0.7, h.z).mul(litBetween(h.x.add(5.5), 7.5));
  const upperLit = step(0.25, h.z).mul(max(evening, morning));
  const shopfrontLit = step(h.w, 0.8).mul(litBetween(18, 26));

  const upperColor = select(isTower, mix(color(palette.windowWarm), color(palette.windowCool), step(0.6, h.w)), color(palette.windowWarm));
  const glow = select(
    isShopfront,
    color(palette.sunsetOrange).mul(SHOPFRONT_STRENGTH).mul(shopfrontLit),
    upperColor.mul(UPPER_WINDOW_STRENGTH).mul(upperLit),
  );
  const nightGain = nightFactor.mul(1 - DAYTIME_GLOW).add(DAYTIME_GLOW);

  const towerGlass = new Color(palette.glass).lerp(new Color(palette.glassTower), TOWER_GLASS_LIGHTEN);
  const glassColor = select(isTower, color(towerGlass), color(palette.glass));

  const material = new FacadeMaterial(mix(float(1), float(WINDOW_ENVIRONMENT_GAIN), glassMask));
  material.colorNode = mix(vertexColor().rgb, glassColor, glassMask);
  material.roughnessNode = mix(float(0.8), float(0.12), glassMask);
  material.metalnessNode = mix(float(0), float(0.7), glassMask);
  material.emissiveNode = glow.mul(glassMask).mul(nightGain);
  return material;
}
