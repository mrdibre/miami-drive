import type { DriverInput } from '../../../shared/input/input';
import type { Snapshot, Vehicle, VehicleLights, VehicleView } from '../../vehicle';

export type CarRole = 'player' | 'traffic' | 'parked';

export interface Car {
  vehicle: Vehicle;
  view: VehicleView;
  lights: VehicleLights;
  snapshot: Snapshot;
  role: CarRole;
  driver: Driver | null;
  inputs: DriverInput;
}

export interface TrafficObstacles {
  people: readonly { x: number; z: number; radius: number }[];
}

export interface DriverConstraint {
  gap: number;
  leaderSpeed: number;
}

export interface Driver {
  place(segment: number, distance: number): void;
  limitSpeed(maxSpeed: number): void;
  step(dt: number, constraint: DriverConstraint | null, out: DriverInput): void;
  lateralError(): number;
  headingError(): number;
  upcoming(visit: (segment: number, startAhead: number) => void): void;
}

export type SignalState = 'green' | 'yellow' | 'red';

export interface Signals {
  update(seconds: number): void;
  state(junction: number, group: 0 | 1): SignalState;
}

export interface Sense {
  readonly id: number;
  stuck: boolean;
  held: number;
  waitSeconds: number;
  yieldSeconds: number;
  lineSeconds: number;
  heldAtLine: boolean;
  constraint: DriverConstraint;
  x: number;
  z: number;
  forwardX: number;
  forwardZ: number;
  velocityX: number;
  velocityZ: number;
  speed: number;
  stillSeconds: number;
  leader: number;
  leaderGap: number;
  leaderSpeed: number;
  yieldsLeader: boolean;
  inConnector: number;
  approachLane: number;
  approachConnector: number;
  approachFront: number;
  segments: Int32Array;
  starts: Float64Array;
  count: number;
  collect(segment: number, startAhead: number): void;
}

export interface Sensed {
  car: Car;
  sense: Sense;
}

export interface Perception {
  createSense(): Sense;
  perceive(entries: readonly Sensed[], people: TrafficObstacles['people'], dt: number): void;
  forget(sense: Sense): void;
  reset(sense: Sense): void;
  gapAhead(entries: readonly Sensed[], index: number): number;
}

export interface Slot {
  car: Car;
  sense: Sense;
  ownDriver: Driver | null;
  spawnable: boolean;
  active: boolean;
  offSeconds: number;
}
