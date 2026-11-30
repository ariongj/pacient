import type { ModuleOperation } from './modules.js';

/**
 * OpenAPI entries: ending a customer – a facility leaving the service, its encrypted export and closing (/offboarding, /admin).
 * Round 3, builder C4: add an entry here for every route added (test/fhir-coverage.test.ts
 * checks both ways).
 */
export const OFFBOARDING_TAGS = [
  {
    name: 'Ending a customer',
    description:
      'A facility leaving the service: requested by a director, scheduled and closed by the operator, with an export encrypted to the facility’s own key. Patient records stay in the national record.',
  },
];

export const OFFBOARDING_OPERATIONS: ModuleOperation[] = [];
