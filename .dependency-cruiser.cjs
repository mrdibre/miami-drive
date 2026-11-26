const NOT_MOVED = '^src/(core|physics|render|world|vehicle|player|traffic|camera|ui|debug|game\\.ts)';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Not-yet-moved folders are exempt: traffic/perception.ts and traffic/traffic.ts form a type-only cycle today.',
      from: { path: '^src/', pathNot: NOT_MOVED },
      to: { circular: true },
    },
    {
      name: 'module-public-api-only',
      comment: 'Outside a module, only its index.ts may be imported.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/',
        pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'module-public-api-only-from-outside',
      comment: 'Same rule for importers outside src/modules/.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/modules/' },
      to: {
        path: '^src/modules/',
        pathNot: '^src/modules/[^/]+/index\\.ts$',
      },
    },
    {
      name: 'no-cross-slice-imports',
      comment: 'A feature slice never imports another slice of the same module.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/features/([^/]+)/' },
      to: {
        path: '^src/modules/$1/features/([^/]+)/',
        pathNot: '^src/modules/$1/features/$2/',
      },
    },
    {
      name: 'model-not-to-features',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/model/' },
      to: { path: '^src/modules/[^/]+/features/' },
    },
    {
      name: 'modules-not-to-app',
      severity: 'error',
      from: { path: '^src/modules/' },
      to: { path: '^src/app/' },
    },
    {
      name: 'shared-is-bottom-layer',
      comment: 'shared/ imports nothing from modules/, app/ or any not-yet-moved src/ folder.',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: ['^src/modules/', '^src/app/', NOT_MOVED] },
    },
  ],
  options: {
    parser: 'swc',
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.css$' },
  },
};
