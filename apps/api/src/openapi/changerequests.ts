import { enumOf, int, obj, op, q, str, uuid, type ModuleOperation } from './modules.js';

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

const T = 'Change requests';
const ADMIN = 'ADMIN (platform administrator)';
const DIRECTOR = 'DIRECTOR (own facility)';
const kindEnum = enumOf('PLAN', 'SEATS', 'CYCLE', 'CANCEL', 'REACTIVATE');
const note = str({ maxLength: 1000 });
const READINESS =
  'Steps with `done` and `date` (when it was done): DIRECTOR_INVITED, DIRECTOR_ACTIVATED, DIRECTOR_TWO_STEP (an active director exists, is activated, has two-step sign-in on; an activation is dated by the use of the link that activated the account, never by an invitation sent again); for a customer (an active facility whose subscription has not ended) also BILLING_DETAILS (legal name, business number and billing address; `missing` lists the empty fields; `date` is always null, as the details can be edited later) and AGREEMENTS (none waits for acceptance; `missing` lists those that do); STAFF_ACTIVATED (at least `target` = 3 staff other than directors activated: `count` have activated their accounts, `invited` is every active staff account other than directors, activated or not, so `invited` − `count` still wait; `date` is the third activation); STAFF_SIGN_IN (a staff sign-in within `days` = 7; `date` is the latest one). `percent` is the share of steps done, rounded down. Computed from accounts and the contract only, never from clinical data; nothing is blocked by it.';

export const CHANGEREQUESTS_OPERATIONS: ModuleOperation[] = [
  op('get', '/subscription/plans', T, 'Plans to compare', {
    access: DIRECTOR,
    description:
      'The active plans with their catalogue prices (monthly and yearly, without VAT), seat limit and features, and the facility’s own plan marked `current` (listed even when it is no longer offered). The price agreed with the facility is on GET /subscription.',
  }),
  op('get', '/subscription/change-requests', T, 'My facility’s change requests', {
    access: DIRECTOR,
    description:
      'Pending requests first, then the decided ones (the latest 50). A decision by the operator is `byOperator` without the administrator’s name; a withdrawal names the director.',
  }),
  op('post', '/subscription/change-requests', T, 'Ask the operator for a change', {
    access: DIRECTOR,
    description:
      'One form per kind: PLAN with `planId` (an active plan other than the current one), SEATS with `seats` (the total wanted, more than the current limit), CYCLE with `cycle` (other than the one the subscription renews with), CANCEL (at the end of the period; `note` is the reason, required), REACTIVATE (only while suspended or cancelled at the end of the period). The note must not contain patient information. Audited subscription.change_requested with the kind and what was asked, never the note.',
    body: obj(
      {
        kind: kindEnum,
        planId: uuid,
        seats: int({ minimum: 1, maximum: 100000 }),
        cycle: enumOf('MONTHLY', 'YEARLY'),
        note,
      },
      ['kind'],
    ),
    responses: {
      '201': 'The request, pending',
      '400': 'Invalid, or the note contains what looks like a personal number',
      '409':
        'No subscription, the change is not possible now (the message says why), or a request of this kind is already pending',
    },
  }),
  op('post', '/subscription/change-requests/{id}/withdraw', T, 'Withdraw a pending request', {
    access: DIRECTOR,
    description: 'Any director of the facility may withdraw it. Audited.',
    responses: {
      '200': 'The request, withdrawn',
      '404': 'Not a request of the facility',
      '409': 'Already decided or withdrawn',
    },
  }),
  op('get', '/subscription/readiness', T, 'Getting started: my facility’s readiness', {
    access: DIRECTOR,
    description: READINESS,
  }),
  op('get', '/admin/change-requests', T, 'The queue of change requests', {
    access: ADMIN,
    description:
      'Pending requests, the oldest first; with `status` (or ALL) the decided ones too, the latest first. `pending` counts the pending requests (of the facility, with `facilityId`).',
    params: [
      q('status', enumOf('PENDING', 'APPROVED', 'DECLINED', 'WITHDRAWN', 'ALL')),
      q('facilityId', uuid),
      q('page', int({ minimum: 1 })),
      q('pageSize', int({ minimum: 1, maximum: 100 })),
    ],
  }),
  op('post', '/admin/change-requests/{id}/approve', T, 'Approve a change request', {
    access: ADMIN,
    description:
      'Applies exactly the requested change with the subscription logic of the administrator’s own forms (history, billing.subscription.changed audit, the directors’ notifications), in the same transaction as the decision and its audit (subscription.change_approved). REACTIVATE reactivates a suspended subscription, or withdraws a cancellation scheduled for the end of the period. The directors are notified (important). The optional note is shown to them.',
    body: obj({ note }),
    responses: {
      '200': 'The request, approved',
      '409':
        'Already decided, or the change is no longer possible (plan no longer offered, subscription ended or changed meanwhile): the message says why and the request stays pending',
    },
  }),
  op('post', '/admin/change-requests/{id}/decline', T, 'Decline a change request', {
    access: ADMIN,
    description:
      'With the reason, which the directors read; nothing else changes. Audited subscription.change_declined; the directors are notified (important).',
    body: obj({ note: str({ minLength: 5, maxLength: 1000 }) }, ['note']),
    responses: { '200': 'The request, declined', '409': 'Already decided or withdrawn' },
  }),
  op('get', '/admin/organizations/{facilityId}/readiness', T, 'A facility’s readiness', {
    access: ADMIN,
    description: READINESS,
    responses: { '200': 'The steps', '404': 'No such facility' },
  }),
  op('get', '/admin/readiness/trials-ending', T, 'Trials ending, not ready', {
    access: ADMIN,
    description:
      'Active facilities on trial whose trial ends within 14 days (or ended while the trial still waits to become active) and whose readiness is below 100 %, the soonest first, with the open steps.',
  }),
];
