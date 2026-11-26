export const MAX_PEDESTRIANS = 40;

export interface PedestrianConfig {
  capsule: {
    radius: number;
    halfHeight: number;
  };
  walkSpeed: [number, number];
  turnRate: number;
  ground: {
    probeSpacing: number;
    climbRate: number;
  };
  ring: {
    spawnMin: number;
    spawnMax: number;
    despawnHidden: number;
    despawnAlways: number;
  };
}

export const defaultPedestrianConfig: PedestrianConfig = {
  capsule: {
    radius: 0.3,
    halfHeight: 0.55,
  },
  walkSpeed: [1.2, 1.6],
  turnRate: 8,
  ground: {
    probeSpacing: 0.25,
    climbRate: 0.8,
  },
  ring: {
    spawnMin: 40,
    spawnMax: 120,
    despawnHidden: 150,
    despawnAlways: 220,
  },
};
