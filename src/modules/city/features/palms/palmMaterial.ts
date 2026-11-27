import { MeshStandardNodeMaterial, DoubleSide, type Node, type NodeBuilder } from 'three/webgpu';
import {
  abs,
  attribute,
  color,
  cos,
  cross,
  deltaTime,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  frontFacing,
  fwidth,
  hash,
  max,
  mix,
  mx_noise_float,
  normalView,
  oneMinus,
  positionLocal,
  positionPrevious,
  positionView,
  pow,
  saturate,
  select,
  sign,
  sin,
  smoothstep,
  sqrt,
  time,
  uv,
  vec3,
} from 'three/tsl';
import {
  DIRT_HEIGHT,
  FISSURE_DARKEN,
  FROND_LOOKS,
  FROND_LEAFLETS_START,
  GROOVE_DARKEN,
  INSTANCE_TINT,
  LEAFLET_AA_FILL,
  LEAFLET_SHADE_NEAR_RACHIS,
  RACHIS_BASE_HALF_WIDTH,
  RACHIS_TIP_HALF_WIDTH,
  TRUNK_LOOKS,
  WIND,
  type PalmSpecies,
} from './config';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

const TAU = Math.PI * 2;
const LEAFLET_INDEX_OFFSET = 256;
const SIDE_SEED = 512;
const FROND_SEED = 1024;
const FROND_SEED_RANGE = 4096;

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
    this.metalness = 0;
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

const instanceTint = (): FloatNode => palmInstance.z.sub(0.5).mul(INSTANCE_TINT).add(1);

function bumpedNormal(height: FloatNode): Vec3Node {
  const dpdx = dFdx(positionView);
  const dpdy = dFdy(positionView);
  const r1 = cross(dpdy, normalView);
  const r2 = cross(normalView, dpdx);
  const determinant = dot(dpdx, r1);
  const gradient = sign(determinant).mul(r1.mul(dFdx(height)).add(r2.mul(dFdy(height))));
  return abs(determinant).mul(normalView).sub(gradient).normalize();
}

export function createTrunkMaterial(species: PalmSpecies): MeshStandardNodeMaterial {
  const look = TRUNK_LOOKS[species];
  const material = new SwayingMaterial();
  const shade = attribute('palmShade', 'vec2');
  const crownshaft = shade.x;
  const heightFraction = shade.y;
  const metres = uv().y;
  const angle = uv().x.mul(TAU);
  const around = vec3(cos(angle), 0, sin(angle));
  const blotch = mx_noise_float(vec3(around.x.mul(1.5), metres.mul(0.8), around.z.mul(1.5)));
  const ringCoord = metres
    .div(look.ringSpacing)
    .add(mx_noise_float(vec3(around.x.mul(0.3), metres.mul(0.9), around.z.mul(0.3))).mul(0.6));
  const ring = fract(ringCoord);
  const plateau = smoothstep(0, 0.15, ring).mul(oneMinus(smoothstep(0.8, 1, ring)));
  const ringFade = oneMinus(smoothstep(0.25, 0.6, fwidth(ringCoord))).mul(oneMinus(crownshaft));
  const fibre = mx_noise_float(vec3(around.x.mul(14), metres.mul(1.2), around.z.mul(14)));
  const fissure = oneMinus(smoothstep(0, 0.08, abs(fibre))).mul(oneMinus(smoothstep(0.4, 0.8, fwidth(fibre))));
  const height = plateau.mul(look.ringDepth).mul(ringFade).sub(fissure.mul(look.fissureDepth));
  const bark = mix(color(look.dark), color(look.light), saturate(blotch.mul(0.5).add(0.5)))
    .mul(mix(float(1), mix(float(GROOVE_DARKEN), float(1), plateau), ringFade))
    .mul(oneMinus(fissure.mul(FISSURE_DARKEN)));
  const grounded = mix(color(look.dirt), bark, smoothstep(0.2, DIRT_HEIGHT, metres));
  const topped = mix(grounded, color(look.crown), smoothstep(0.88, 0.98, heightFraction).mul(oneMinus(crownshaft)));
  const shaftStreak = mx_noise_float(vec3(around.x.mul(6), metres.mul(0.5), around.z.mul(6))).mul(0.08).add(1);
  const surface = mix(topped, color(look.crownshaft).mul(shaftStreak), crownshaft);
  material.colorNode = surface.mul(instanceTint());
  material.roughnessNode = mix(float(look.roughness), float(look.crownshaftRoughness), crownshaft);
  material.normalNode = bumpedNormal(height);
  return material;
}

export function createFrondMaterial(species: PalmSpecies): MeshStandardNodeMaterial {
  const look = FROND_LOOKS[species];
  const material = new SwayingMaterial();
  material.side = DoubleSide;
  const shade = attribute('palmShade', 'vec4');
  const acrossNorm = abs(shade.x);
  const alongNorm = shade.y;
  const frondRandom = shade.z;
  const age = shade.w;
  const acrossMetres = uv().x;
  const alongMetres = uv().y;
  const distanceOut = abs(acrossMetres);

  const leafletCoord = alongMetres.sub(distanceOut.mul(look.leafletSlant)).div(look.leafletSpacing);
  const index = floor(leafletCoord);
  const offset = abs(fract(leafletCoord).sub(0.5));
  const seed = index
    .add(LEAFLET_INDEX_OFFSET)
    .add(select(acrossMetres.greaterThan(0), float(SIDE_SEED), float(0)))
    .add(floor(frondRandom.mul(FROND_SEED_RANGE)).mul(FROND_SEED));
  const lengthHash = hash(seed);
  const presenceHash = hash(seed.add(0.5).mul(3));
  const dryHash = hash(seed.mul(7).add(1));
  const reach = acrossNorm.div(oneMinus(lengthHash.mul(look.raggedness)));
  const halfWidth = max(sqrt(saturate(oneMinus(reach))).mul(look.leafletWidth), fwidth(leafletCoord).mul(LEAFLET_AA_FILL));
  const present = presenceHash.greaterThan(mix(float(look.missingYoung), float(look.missingOld), age));
  const leafletsGrown = alongNorm.greaterThan(FROND_LEAFLETS_START);
  const onLeaflet = offset.lessThan(halfWidth).and(reach.lessThan(1)).and(present).and(leafletsGrown);
  const rachisHalfWidth = mix(float(RACHIS_BASE_HALF_WIDTH), float(RACHIS_TIP_HALF_WIDTH), alongNorm);
  const onRachis = distanceOut.lessThan(max(rachisHalfWidth, fwidth(acrossMetres).mul(LEAFLET_AA_FILL)));
  material.maskNode = onLeaflet.or(onRachis);

  const face = select(frontFacing, color(look.top), color(look.under));
  const aged = mix(face, color(look.old), pow(age, 2).mul(0.7).add(frondRandom.mul(0.15)));
  const dryTip = smoothstep(0.75, 1, reach).mul(select(dryHash.lessThan(mix(float(look.dryTips * 0.3), float(look.dryTips), age)), float(1), float(0)));
  const leafletColour = mix(aged, color(look.dry), dryTip).mul(mix(float(LEAFLET_SHADE_NEAR_RACHIS), float(1), smoothstep(0, 0.4, acrossNorm)));
  const surface = select(onRachis, color(look.rachis).mul(mix(float(1), float(0.8), age)), leafletColour);
  material.colorNode = surface.mul(instanceTint());
  material.roughness = look.roughness;
  return material;
}
