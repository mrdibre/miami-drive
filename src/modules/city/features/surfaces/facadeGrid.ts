// The painted window grid, per building style. The facade shader draws windows on it and the city build
// (`tools/city/details.ts`) places awnings, eyebrows and balconies on the same columns and floors, so both read this file.
export const FACADE_GRID = {
  deco: { floorHeight: 3.6, columnWidth: 3.2, margin: 1, upperHeight: 0.5 },
  residential: { floorHeight: 3, columnWidth: 2.8, margin: 0.8, upperHeight: 0.55 },
  tower: { floorHeight: 3.8, columnWidth: 1.8, margin: 0.8, upperHeight: 0.8 },
} as const;

// Deco shopfronts fill the ground floor up to this share of its height.
export const SHOPFRONT_TOP = 0.85;
