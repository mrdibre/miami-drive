export type Vec2 = { x: number; z: number };
export type Ring = Vec2[];
export type Rect = { minX: number; maxX: number; minZ: number; maxZ: number };

export type RoadKind = 'major' | 'secondary' | 'local' | 'service' | 'path';
export type TrafficKind = Extract<RoadKind, 'major' | 'secondary' | 'local'>;
export type BuildingStyle = 'deco' | 'residential' | 'tower';

export interface Building {
  id: number;
  outer: Ring;
  holes: Ring[];
  height: number;
  style: BuildingStyle;
}

export interface LaneCounts {
  forward: number;
  backward: number;
  turn: number;
}

export interface Road {
  id: number;
  name: string | null;
  kind: RoadKind;
  width: number;
  drivable: boolean;
  sidewalks: boolean;
  oneway: boolean;
  lanes: LaneCounts;
  points: Vec2[];
}

export type AreaKind = 'beach' | 'park' | 'water';

export interface Area {
  kind: AreaKind;
  outer: Ring;
  holes: Ring[];
}

export interface CityFeatures {
  buildings: Building[];
  roads: Road[];
  coastlines: Vec2[][];
  areas: Area[];
  lamps: Vec2[];
  trees: Vec2[];
  signals: Vec2[];
  bounds: Rect;
}

export interface TrafficJunction {
  x: number;
  z: number;
  signal: boolean;
}

export interface TrafficSegment {
  points: [number, number][];
  kind: TrafficKind;
  next: number[];
  junction: number;
  endJunction: number;
  group: 0 | 1;
}

export interface TrafficGraphData {
  junctions: TrafficJunction[];
  segments: TrafficSegment[];
}

export interface WalkwayCrossing {
  junction: number;
  group: 0 | 1;
}

export interface WalkwayEdge {
  a: number;
  b: number;
  points: [number, number][];
  y: number;
  crossing: WalkwayCrossing | null;
}

export interface WalkwayGraphData {
  nodes: [number, number][];
  edges: WalkwayEdge[];
}

export interface PropPlacement {
  x: number;
  z: number;
  yaw: number;
}

export type DetailKind = 'awning' | 'balcony' | 'eyebrow' | 'fin';

export interface DetailPlacement {
  kind: DetailKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
}

export interface Extraction {
  features: CityFeatures;
  warnings: string[];
}
