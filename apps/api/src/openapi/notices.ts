import type { ModuleOperation } from './modules.js';

/**
 * OpenAPI entries: notices and maintenance windows published by the platform administrator (/admin/notices).
 * Round 3, builder C2: add an entry here for every route added (test/fhir-coverage.test.ts
 * checks both ways).
 */
export const NOTICES_TAGS = [
  {
    name: 'Notices',
    description:
      'Notices to every user – information, planned maintenance, incidents – published and withdrawn by the platform administrator. The current ones are public through GET /platform/info.',
  },
];

export const NOTICES_OPERATIONS: ModuleOperation[] = [];
