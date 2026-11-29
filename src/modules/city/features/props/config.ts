import { SIDEWALK_TOP } from '../../config';

export const propsConfig = {
  hydrant: { groundY: SIDEWALK_TOP },
  bench: { groundY: 0 },
  // A trash can stands beside some benches, just past one end, turned like the bench.
  trashcan: { groundY: 0, share: 0.5, offset: 1.35 },
} as const;
