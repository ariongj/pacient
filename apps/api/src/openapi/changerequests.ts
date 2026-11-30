import type { ModuleOperation } from './modules.js';

/**
 * OpenAPI entries: directors' requests to change their subscription, and a new customer's readiness (/subscription, /admin).
 * Round 3, builder C1: add an entry here for every route added (test/fhir-coverage.test.ts
 * checks both ways).
 */
export const CHANGEREQUESTS_TAGS = [
  {
    name: 'Change requests',
    description:
      'Directors ask for a change to their facility’s subscription (plan, seats, billing cycle, cancellation, reactivation); the operator approves or declines it. And how ready a new customer is, from operational counts only. Never restricts sign-in or clinical work.',
  },
];

export const CHANGEREQUESTS_OPERATIONS: ModuleOperation[] = [];
