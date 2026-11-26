export { defaultTrafficConfig } from './config';
export { createTraffic, type Traffic } from './traffic';
export { createTrafficGraph, loadTrafficGraphData, type TrafficGraph, type TrafficGraphData } from './model/trafficGraph';
export type { Car, SignalState, TrafficObstacles } from './model/types';
export { addDebugControls } from './features/debug/debugControls';
