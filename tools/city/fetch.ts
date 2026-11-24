import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BBOX } from './bbox.ts';

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const BACKOFF_MS = [5000, 10000, 20000, 40000];
const REQUEST_TIMEOUT_MS = 200_000;
const OUTPUT = 'data/osm/south-beach.json';

const area = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
const QUERY = `[out:json][timeout:180];
(
  way["building"](${area});
  relation["building"](${area});
  way["highway"](${area});
  way["natural"="coastline"](${area});
  way["natural"~"^(beach|sand|water)$"](${area});
  relation["natural"~"^(beach|sand|water)$"](${area});
  way["leisure"~"^(park|garden|pitch)$"](${area});
  relation["leisure"~"^(park|garden|pitch)$"](${area});
  way["landuse"~"^(grass|recreation_ground)$"](${area});
  relation["landuse"~"^(grass|recreation_ground)$"](${area});
  node["highway"="street_lamp"](${area});
  node["natural"="tree"](${area});
);
(._;>;);
out body;`;

type OsmElement = { type: string };
type OverpassResponse = { elements: OsmElement[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class HttpError extends Error {
  status: number;

  constructor(endpoint: string, status: number) {
    super(`${endpoint} HTTP ${status}`);
    this.status = status;
  }
}

const isRetryable = (error: Error) => !(error instanceof HttpError) || error.status === 429 || error.status >= 500;

async function request(endpoint: string): Promise<OverpassResponse> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'User-Agent': 'miami-drive-city-fetch',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ data: QUERY }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new HttpError(endpoint, response.status);
  const text = await response.text();
  let parsed: OverpassResponse;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${endpoint} returned a non-JSON body`);
  }
  if (!Array.isArray(parsed.elements) || parsed.elements.length === 0) {
    throw new Error(`${endpoint} returned no elements`);
  }
  return parsed;
}

async function fetchSnapshot(): Promise<OverpassResponse> {
  let lastError = new Error('no endpoints configured');
  for (const endpoint of ENDPOINTS) {
    for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
      try {
        return await request(endpoint);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        console.error(`${lastError.message} (attempt ${attempt + 1}/${BACKOFF_MS.length + 1})`);
        if (!isRetryable(lastError)) {
          console.error(`Overpass rejected the request: ${lastError.message}`);
          process.exit(1);
        }
        if (attempt < BACKOFF_MS.length) await sleep(BACKOFF_MS[attempt]);
      }
    }
  }
  console.error(`Overpass unavailable after retries: ${lastError.message}`);
  process.exit(1);
}

const snapshot = await fetchSnapshot();
const count = (type: string) => snapshot.elements.filter((element) => element.type === type).length;

mkdirSync(dirname(OUTPUT), { recursive: true });
const temporary = `${OUTPUT}.tmp`;
writeFileSync(temporary, JSON.stringify(snapshot));
renameSync(temporary, OUTPUT);
console.log(
  `Saved ${snapshot.elements.length} elements (${count('way')} ways, ${count('relation')} relations, ${count('node')} nodes) to ${OUTPUT}`,
);
