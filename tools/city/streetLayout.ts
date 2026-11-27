import { JUNCTION_CLEARANCE } from './sidewalks.ts';
import type { Road } from './types.ts';

export const CROSSWALK_DEPTH = 3;
const STOP_BAR_GAP = 1.2;
export const STOP_BAR_WIDTH = 0.6;
export const STOP_BAR_CLEARANCE = 0.3;
export const TRANSITION_SETBACK = 8;
export const MAX_SHARED_OFFSET_STEP = 0.05;
export const MAX_TURN_COS = Math.cos((30 * Math.PI) / 180);
export const MAX_JOINT_TURN_COS = Math.cos((15 * Math.PI) / 180);

export interface LaneLayout {
  forward: number;
  backward: number;
  turn: number;
  laneWidth: number;
}

export function laneLayout(road: Road): LaneLayout {
  const { forward, backward, turn } = road.lanes;
  return { forward, backward, turn, laneWidth: road.width / (forward + backward + turn) };
}

export const laneOffsetOf = (road: Road): number => road.width / 2 - laneLayout(road).laneWidth / 2;

export const stopLineSetback = (widestHalf: number): number =>
  widestHalf + JUNCTION_CLEARANCE + CROSSWALK_DEPTH / 2 + STOP_BAR_GAP + STOP_BAR_WIDTH + STOP_BAR_CLEARANCE;
