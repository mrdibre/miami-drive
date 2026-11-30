import { Color, EnvironmentNode, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  attribute,
  cameraViewMatrix,
  color,
  dot,
  float,
  floor,
  fract,
  fwidth,
  max,
  min,
  mix,
  mx_noise_float,
  normalGeometry,
  normalWorldGeometry,
  normalize,
  pmremTexture,
  positionWorld,
  select,
  smoothstep,
  step,
  texture,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl';
import type { Node, NodeBuilder, TextureNode } from 'three/webgpu';
import { palette } from '../../../../shared/theme/palette';
import { gameHour, nightFactor } from '../../../../shared/time/timeUniforms';
import { FACADE_GRID, SHOPFRONT_TOP } from './facadeGrid';
import type { SceneryAssets } from './sceneryAssets';

type FloatNode = Node<'float'>;

interface SurfaceLook {
  set: 'plaster' | 'concreteWall' | 'roofGravel';
  tileMeters: number;
  meanShade: number;
  saturation: number;
  aoStrength: number;
  roughnessScale: number;
}

interface SurfaceSample {
  shade: Node<'vec3'>;
  roughness: FloatNode;
  normal: Node<'vec3'>;
}

const LOW_RISE_WALL: SurfaceLook = { set: 'plaster', tileMeters: 2, meanShade: 0.357, saturation: 0.5, aoStrength: 1, roughnessScale: 0.9 };
const TOWER_WALL: SurfaceLook = { set: 'concreteWall', tileMeters: 2.71, meanShade: 0.23, saturation: 0.2, aoStrength: 1, roughnessScale: 1.1 };
const ROOF: SurfaceLook = { set: 'roofGravel', tileMeters: 2.12, meanShade: 0.195, saturation: 0.3, aoStrength: 0.5, roughnessScale: 1.15 };
const ROOF_EPSILON = 0.05;
const MACRO_FREQUENCY = 1 / 18;
const MACRO_CONTRAST = 0.08;
const MESO_FREQUENCY = 1 / 3.5;
const MESO_CONTRAST = 0.04;
const MACRO_ROUGHNESS = 0.4;
const WEATHERING_SPREAD = 0.45;
const MIN_SURFACE_ROUGHNESS = 0.55;

const TOWER_GLASS_LIGHTEN = 0.35;
const TOWER_GLASS_TINT = 0.2;
const SHOPFRONT_STRENGTH = 0.6;
const UPPER_WINDOW_STRENGTH = 0.6;
const DAYTIME_GLOW = 0.25;
const SEED_SPREAD = 7919;
const WINDOW_ENVIRONMENT_GAIN = 8;
const GLASS_ROUGHNESS = 0.05;
const GLASS_DAY_METALNESS = 0.7;
const GLASS_NIGHT_METALNESS = 0.3;

const ROOFLINE_CLEARANCE = 0.6;
const FRAME = 0.08;
const SILL = 0.12;
const LEDGE = 0.15;
const LEDGE_OVERHANG = 0.25;
const OVERHANG_SHADOW = 0.3;
const SHADOW_DARKEN = 0.25;
const SPEED_LINE = 0.1;
const SPEED_LINE_PERIOD = 0.25;
const SPEED_LINE_STACK = 0.6;
const PLINTH = 0.5;
const FIN_HALF_WIDTH = 0.4;
const FIN_MIN_WALL = 12;
const BALCONY_SLAB = 0.2;
const SLAT_PERIOD = 0.1;
const MULLION = 0.06;
const PARAPET_CAP = 0.15;
const GRIME_HEIGHT = 1.2;
const MESH_DETAILS_FLAG = 4;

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

function sampleSurface(assets: SceneryAssets, look: SurfaceLook, projected: Node<'vec2'>, offset: Node<'vec2'>): SurfaceSample {
  const set = assets[look.set];
  const uv = projected.div(look.tileMeters).add(offset);
  const albedo = texture(set.albedo, uv).rgb;
  const orm = texture(set.orm, uv).rgb;
  const luminance = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  return {
    shade: mix(vec3(luminance), albedo, look.saturation).mul(mix(float(1), orm.r, look.aoStrength)).div(look.meanShade),
    roughness: orm.g.mul(look.roughnessScale),
    normal: texture(set.normal, uv).rgb.mul(2).sub(1),
  };
}

function blendSurfaces(a: SurfaceSample, b: SurfaceSample, weight: FloatNode): SurfaceSample {
  return { shade: mix(a.shade, b.shade, weight), roughness: mix(a.roughness, b.roughness, weight), normal: mix(a.normal, b.normal, weight) };
}

function within(hour: FloatNode, on: FloatNode | number, off: FloatNode | number): FloatNode {
  return step(on, hour).mul(step(hour, off));
}

function litBetween(on: FloatNode | number, off: FloatNode | number): FloatNode {
  return max(within(gameHour, on, off), within(gameHour.add(24), on, off));
}

function positive(distance: FloatNode, aa: FloatNode): FloatNode {
  return smoothstep(aa.mul(-0.5), aa.mul(0.5), distance);
}

function between(x: FloatNode, low: FloatNode | number, high: FloatNode | number, aa: FloatNode): FloatNode {
  return positive(x.sub(low), aa).mul(positive(x.sub(high).negate(), aa));
}

export function createFacadeMaterial(assets: SceneryAssets): MeshStandardNodeMaterial {
  const facade = attribute('facade', 'vec4');
  const seed = facade.x;
  const wallU = facade.z;
  const wallLength = facade.w;
  const facadeTop = attribute('facadeTop', 'float');
  const meshDetails = step(MESH_DETAILS_FLAG - 0.5, facade.y);
  const painted = float(1).sub(meshDetails);
  const styleCode = facade.y.sub(meshDetails.mul(MESH_DETAILS_FLAG));
  const isDeco = styleCode.lessThan(0.5);
  const isTower = styleCode.greaterThan(1.5);
  const isResidential = isDeco.or(isTower).not();
  const decoF = select(isDeco, float(1), float(0));
  const towerF = select(isTower, float(1), float(0));
  const residentialF = select(isResidential, float(1), float(0));

  const normal = normalGeometry;
  const wallF = step(abs(normal.y), 0.5);
  const v = positionWorld.y;
  const aaU = max(fwidth(wallU), 1e-4);
  const aaV = max(fwidth(v), 1e-4);

  const byStyle = (key: keyof (typeof FACADE_GRID)['deco']) =>
    select(isTower, float(FACADE_GRID.tower[key]), select(isDeco, float(FACADE_GRID.deco[key]), float(FACADE_GRID.residential[key])));
  const floorHeight = byStyle('floorHeight');
  const columnWidth = byStyle('columnWidth');
  const parapet = select(isTower, float(1.2), select(isDeco, float(0.9), float(0.6)));
  const margin = byStyle('margin');
  const usable = wallLength.sub(margin.mul(2));
  const columns = floor(max(usable, 0).div(columnWidth));
  const gridStart = margin.add(usable.sub(columns.mul(columnWidth)).mul(0.5));
  const cellU = wallU.sub(gridStart).div(columnWidth);
  const cellV = v.div(floorHeight);
  const floorIndex = floor(cellV);
  const columnIndex = floor(cellU);
  const isGroundFloor = floorIndex.lessThan(0.5);
  const isShopfront = isDeco.and(isGroundFloor);
  const inGrid = step(0, cellU).mul(step(cellU, columns.sub(1e-4)));

  const upperWidth = select(isTower, float(1), select(isDeco, float(0.45), float(0.5)));
  const upperHeight = byStyle('upperHeight');
  const width = select(isShopfront, float(0.8), upperWidth);
  const height = select(isShopfront, float(0.7), upperHeight);
  const halfWidth = width.mul(columnWidth).mul(0.5);
  const halfHeight = height.mul(floorHeight).mul(0.5);
  const localU = fract(cellU).sub(0.5).mul(columnWidth);
  const localV = fract(cellV).sub(0.5).mul(floorHeight);
  const insideU = halfWidth.sub(abs(localU));
  const insideV = halfHeight.sub(abs(localV));

  const clearance = facadeTop.sub(ROOFLINE_CLEARANCE);
  const rowFits = step(floorIndex.add(0.5).add(height.mul(0.5)).mul(floorHeight), clearance);
  const topUpperRow = floor(clearance.div(floorHeight).sub(upperHeight.mul(0.5)).sub(0.5));
  const topUpperWindow = topUpperRow.add(0.5).add(upperHeight.mul(0.5)).mul(floorHeight);
  const shopfrontTop = floorHeight.mul(SHOPFRONT_TOP);
  const shopfrontFits = step(shopfrontTop, clearance);

  const finActive = decoF.mul(step(FIN_MIN_WALL, wallLength)).mul(step(fract(seed.mul(11)), 0.5)).mul(wallF).mul(painted);
  const finCenter = wallLength.mul(0.5);
  const cellCenter = gridStart.add(columnIndex.add(0.5).mul(columnWidth));
  const underFin = finActive.mul(step(1, floorIndex)).mul(step(abs(cellCenter.sub(finCenter)), columnWidth.mul(0.5).add(FIN_HALF_WIDTH)));
  const fin = finActive.mul(positive(v.sub(floorHeight), aaV)).mul(positive(float(FIN_HALF_WIDTH).sub(abs(wallU.sub(finCenter))), aaU));

  const windowCell = wallF
    .mul(inGrid)
    .mul(rowFits)
    .mul(float(1).sub(residentialF.mul(select(isGroundFloor, float(1), float(0)))))
    .mul(float(1).sub(underFin));

  const distant = smoothstep(0.3, 0.6, max(aaU.div(columnWidth), aaV.div(floorHeight)));
  const near = float(1).sub(distant);
  const pane = positive(insideU, aaU).mul(positive(insideV, aaV));
  const framed = positive(insideU.add(FRAME), aaU).mul(positive(insideV.add(FRAME), aaV));
  const frame = framed.sub(pane).mul(windowCell).mul(near);
  const sill = between(localV, halfHeight.add(FRAME + SILL).negate(), halfHeight.add(FRAME).negate(), aaV)
    .mul(positive(halfWidth.add(SILL).sub(abs(localU)), aaU))
    .mul(windowCell)
    .mul(near);

  const h = hash4(vec3(seed.mul(SEED_SPREAD), floorIndex, columnIndex));
  const shuttered = residentialF.mul(step(fract(h.x.add(h.w).mul(37)), 0.2));
  const paneCoverage = mix(pane, width.mul(height), distant).mul(windowCell);
  const shutter = paneCoverage.mul(shuttered);

  const upperDeco = decoF.mul(step(1, floorIndex)).mul(windowCell).mul(near).mul(painted);
  const eyebrowSpan = positive(halfWidth.add(LEDGE_OVERHANG).sub(abs(localU)), aaU);
  const ledgeBase = halfHeight.add(FRAME);
  const ledge = upperDeco.mul(eyebrowSpan).mul(between(localV, ledgeBase, ledgeBase.add(LEDGE), aaV));
  const ledgeShadow = upperDeco.mul(eyebrowSpan).mul(between(localV, ledgeBase.sub(OVERHANG_SHADOW), ledgeBase, aaV));

  const speedBase = max(
    select(topUpperRow.greaterThanEqual(1), topUpperWindow.add(FRAME + LEDGE + 0.1), shopfrontTop.mul(shopfrontFits).add(0.1)),
    PLINTH + 0.1,
  );
  const speedFits = step(SPEED_LINE_STACK + 0.1, facadeTop.sub(speedBase));
  const speedTop = speedBase.add(facadeTop).add(SPEED_LINE_STACK).mul(0.5);
  const speedDepth = speedTop.sub(v);
  const speedLineDistance = abs(fract(speedDepth.sub(SPEED_LINE * 0.5).div(SPEED_LINE_PERIOD).add(0.5)).sub(0.5)).mul(SPEED_LINE_PERIOD);
  const speedLines = decoF
    .mul(wallF)
    .mul(speedFits)
    .mul(between(speedDepth, 0, SPEED_LINE_STACK, aaV))
    .mul(positive(float(SPEED_LINE * 0.5).sub(speedLineDistance), aaV));
  const plinth = decoF.mul(wallF).mul(positive(float(PLINTH).sub(v), aaV));

  const floorLine = floor(cellV.add(0.5));
  const aboveFloorLine = v.sub(floorLine.mul(floorHeight));
  const balconyFloor = residentialF
    .mul(wallF)
    .mul(painted)
    .mul(step(fract(seed.mul(5.31)), 0.4))
    .mul(step(1, floorLine))
    .mul(step(floorLine.mul(floorHeight), clearance));
  const balcony = balconyFloor.mul(between(aboveFloorLine, 0, BALCONY_SLAB, aaV));
  const balconyShadow = balconyFloor.mul(between(aboveFloorLine, -OVERHANG_SHADOW, 0, aaV));

  const columnEdge = abs(fract(cellU.add(0.5)).sub(0.5)).mul(columnWidth);
  const mullionLines = max(positive(float(MULLION * 0.5).sub(columnEdge), aaU), positive(float(MULLION).sub(insideV), aaV));
  const mullion = towerF.mul(pane).mul(mullionLines).mul(windowCell).mul(near);
  const spandrel = towerF.mul(wallF).mul(inGrid).mul(positive(topUpperWindow.add(FRAME).sub(v), aaV));

  const parapetCap = wallF.mul(positive(v.sub(facadeTop.add(parapet).sub(PARAPET_CAP)), aaV));
  const grime = wallF.mul(float(1).sub(smoothstep(0, GRIME_HEIGHT, v))).mul(0.1);

  const trim = color(palette.trimLight);
  const accentChoice = fract(seed.mul(7.37));
  const accent = select(
    accentChoice.lessThan(0.5),
    select(accentChoice.lessThan(0.25), color(palette.mint), color(palette.coral)),
    select(accentChoice.lessThan(0.75), color(palette.sunsetOrange), color(palette.blush)),
  );
  const wall = vertexColor().rgb.mul(float(1).sub(grime));
  const slats = float(1).sub(between(fract(v.div(SLAT_PERIOD)), 0, 0.5, aaV.div(SLAT_PERIOD)).mul(0.06).mul(near));

  const styled = mix(
    mix(mix(mix(wall, accent.mul(0.7), plinth), accent, speedLines), accent, fin),
    color(new Color(palette.glassTower).multiplyScalar(0.7)),
    spandrel,
  );
  const trimmed = mix(mix(mix(styled, trim, frame.mul(0.5)), trim, sill), trim, min(ledge.add(balcony), 1));
  const shuttersOn = mix(trimmed, wall.mul(0.85).mul(slats), shutter);
  const albedo = mix(shuttersOn, color(palette.glass), mullion);
  const capped = mix(albedo, trim, parapetCap);

  const glassMask = paneCoverage.mul(float(1).sub(shuttered)).mul(float(1).sub(mullion));
  const overhang = float(1).sub(max(ledgeShadow, balconyShadow).mul(SHADOW_DARKEN));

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
  const glassColor = mix(color(palette.glass), color(towerGlass), towerF.mul(seed.mul(-TOWER_GLASS_TINT).add(1)));

  const up = step(0.5, normalWorldGeometry.y);
  const tangent = mix(vec3(normalWorldGeometry.z.negate(), 0, normalWorldGeometry.x), vec3(1, 0, 0), up);
  const bitangent = mix(vec3(0, 1, 0), vec3(0, 0, 1), up);
  const projected = vec2(dot(positionWorld, tangent), dot(positionWorld, bitangent));
  const offset = fract(seed.mul(vec2(17.13, 31.71)));
  const roofF = float(1).sub(wallF).mul(step(v, facadeTop.add(ROOF_EPSILON)));
  const surface = blendSurfaces(
    blendSurfaces(sampleSurface(assets, LOW_RISE_WALL, projected, offset), sampleSurface(assets, TOWER_WALL, projected, offset), towerF),
    sampleSurface(assets, ROOF, projected, offset),
    roofF,
  );

  const macro = mx_noise_float(positionWorld.mul(MACRO_FREQUENCY)).mul(MACRO_CONTRAST).add(mx_noise_float(positionWorld.mul(MESO_FREQUENCY)).mul(MESO_CONTRAST));
  const weathering = fract(seed.mul(3.17)).sub(0.5).mul(WEATHERING_SPREAD).add(1);
  const shade = mix(surface.shade.sub(1).mul(weathering).add(1).mul(macro.add(1)), vec3(1), mullion);
  const textured = float(1).sub(glassMask).mul(float(1).sub(mullion));
  const surfaceRoughness = surface.roughness.add(macro.mul(MACRO_ROUGHNESS)).clamp(MIN_SURFACE_ROUGHNESS, 1);
  const detailNormal = normalize(tangent.mul(surface.normal.x).add(bitangent.mul(surface.normal.y)).add(normalWorldGeometry.mul(surface.normal.z)));
  const worldNormal = normalize(mix(normalWorldGeometry, detailNormal, textured));

  const material = new FacadeMaterial(mix(float(1), float(WINDOW_ENVIRONMENT_GAIN), glassMask));
  material.colorNode = mix(capped.mul(shade), glassColor, glassMask).mul(overhang);
  material.roughnessNode = mix(surfaceRoughness, float(GLASS_ROUGHNESS), glassMask);
  material.normalNode = cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz;
  material.metalnessNode = mix(float(0), mix(float(GLASS_DAY_METALNESS), float(GLASS_NIGHT_METALNESS), nightFactor), glassMask);
  material.emissiveNode = glow.mul(glassMask).mul(nightGain);
  return material;
}
