/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: { path: '^src/' },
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
      name: 'features-not-to-composer',
      comment: 'A feature slice never imports the module-root composer; only config.ts and index.ts live at the root for slices.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/features/' },
      to: {
        path: '^src/modules/$1/[^/]+\\.ts$',
        pathNot: '^src/modules/$1/(config|index)\\.ts$',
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
      comment: 'shared/ imports nothing from modules/ or app/.',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: ['^src/modules/', '^src/app/'] },
    },
  ],
  options: {
    parser: 'swc',
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.css$' },
  },
};
