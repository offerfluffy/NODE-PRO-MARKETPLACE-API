/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Runtime circular dependencies inside src/ are forbidden (excluding TypeORM entity relations)',
      from: {
        path: '^src/',
        pathNot: '^src/modules/database/entities/',
      },
      to: {
        circular: true,
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'no-database-to-feature-modules',
      severity: 'error',
      comment: 'Database layer must not depend on feature modules',
      from: { path: '^src/modules/database/' },
      to: {
        path: '^src/modules/(orders|products|auth|uploads|cdn|probes)/',
      },
    },
    {
      name: 'no-service-or-domain-to-controller',
      severity: 'error',
      comment: 'Services, entities, and repositories must not import HTTP controllers',
      from: { path: '^src/modules/.*/(services|repositories|entities)/' },
      to: { path: '\\.controller\\.(ts|js)$' },
    },
  ],
  options: {
    tsPreCompilationDeps: false,
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
  },
};