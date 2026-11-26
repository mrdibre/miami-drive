import type GUI from 'lil-gui';

type Tree = Record<string, unknown>;

const MIN_FACTOR = 0.25;
const MAX_FACTOR = 3;
const NO_SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set();

const isTree = (value: unknown): value is Tree => typeof value === 'object' && value !== null && !Array.isArray(value);

function sliderRange(fallback: number) {
  const a = fallback * MIN_FACTOR;
  const b = fallback * MAX_FACTOR;
  if (fallback === 0) return { min: 0, max: 1, step: 0.01 };
  const step = 10 ** (Math.floor(Math.log10(Math.abs(fallback))) - 2);
  return { min: Math.min(a, b), max: Math.max(a, b), step };
}

export function addConfigFields(
  folder: GUI,
  target: object,
  defaults: object,
  path = '',
  sourceOnly: ReadonlySet<string> = NO_SOURCE_ONLY_PATHS,
): void {
  const record = target as Tree;
  const fallbackRecord = defaults as Tree;
  for (const key of Object.keys(record)) {
    const value = record[key];
    const fallback = fallbackRecord[key];
    const childPath = path ? `${path}.${key}` : key;
    if (sourceOnly.has(childPath)) continue;
    if (typeof value === 'number' && typeof fallback === 'number') {
      const { min, max, step } = sliderRange(fallback);
      folder.add(record, key, min, max, step).name(key);
    } else if (typeof value === 'boolean') {
      folder.add(record, key).name(key);
    } else if (Array.isArray(value) && Array.isArray(fallback)) {
      addConfigFields(folder.addFolder(key), value, fallback, childPath, sourceOnly);
    } else if (isTree(value) && isTree(fallback)) {
      addConfigFields(folder.addFolder(key), value, fallback, childPath, sourceOnly);
    }
  }
}

export function addSourceOnlyNote(folder: GUI, config: object, sourceOnly: ReadonlySet<string>, file: string): void {
  const note = folder.addFolder(`Edit in ${file}`).close();
  const show = (label: string, value: unknown) => {
    note.add({ value: JSON.stringify(value) }, 'value').name(label).disable();
  };
  for (const path of sourceOnly) {
    show(path, path.split('.').reduce<unknown>((node, part) => (node as Tree)[part], config));
  }
}
