export const GROUP_WORLD = 1 << 0;
export const GROUP_CAR = 1 << 1;
const GROUP_PLAYER = 1 << 2;
export const GROUP_PEDESTRIAN = 1 << 3;
const ALL_GROUPS = 0xffff;

const interactionGroups = (membership: number, filter: number) => ((membership << 16) | filter) >>> 0;

export const queryGroups = (filter: number) => interactionGroups(ALL_GROUPS, filter);

export const WORLD_COLLISION_GROUPS = interactionGroups(GROUP_WORLD, ALL_GROUPS);
export const CAR_COLLISION_GROUPS = interactionGroups(GROUP_CAR, GROUP_WORLD | GROUP_CAR);
export const PLAYER_COLLISION_GROUPS = interactionGroups(GROUP_PLAYER, GROUP_WORLD | GROUP_CAR | GROUP_PEDESTRIAN);
export const PEDESTRIAN_COLLISION_GROUPS = interactionGroups(GROUP_PEDESTRIAN, GROUP_PLAYER);
