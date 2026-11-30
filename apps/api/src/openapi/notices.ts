import { bool, dateTime, enumOf, int, obj, op, q, str, type ModuleOperation } from './modules.js';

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

const T = 'Notices';
const ADMIN = 'ADMIN (platform administrator)';
const text = str({ maxLength: 300 });

export const NOTICES_OPERATIONS: ModuleOperation[] = [
  op('get', '/admin/notices', T, 'Current, upcoming and past notices', {
    access: ADMIN,
    description:
      '`current`: showing now; `upcoming`: starting later; `past`: ended or withdrawn, newest first, a page at a time. Each with its texts in every language, its window, whether it e-mails, when the reminder went out, who published and who withdrew it, and its `state` (CURRENT, UPCOMING, PAST, WITHDRAWN).',
    params: [q('page', int({ minimum: 1 })), q('pageSize', int({ minimum: 1, maximum: 100 }))],
  }),
  op('post', '/admin/notices', T, 'Publish a notice', {
    access: ADMIN,
    description:
      'Albanian is required; a missing Serbian or English text falls back to Albanian. The start defaults to now; without an end the notice shows until it is withdrawn; an end must be after the start and in the future. The tone defaults to WARNING for maintenance and incidents. With notifyByEmail, every active director and Ministry account that has been activated (a password set) gets an important notification (and e-mail) in their language, in the same transaction; a maintenance window gets a reminder an hour before it starts (none when it starts within 75 minutes: the announcement is it, so nobody is told twice a few minutes apart). Published notices are never changed: withdraw one and publish a new one. Audited (platform.notice_published) with the kind, window, languages and the number of accounts told.',
    body: obj(
      {
        kind: enumOf('INFO', 'MAINTENANCE', 'INCIDENT'),
        tone: enumOf('INFO', 'WARNING'),
        textSq: str({ minLength: 1, maxLength: 300 }),
        textSr: { ...text, nullable: true },
        textEn: { ...text, nullable: true },
        startsAt: dateTime,
        endsAt: { ...dateTime, nullable: true },
        notifyByEmail: bool,
      },
      ['kind', 'textSq'],
    ),
    responses: { '201': 'Published, with `recipients` (accounts told)', '400': 'Invalid values' },
  }),
  op('post', '/admin/notices/{id}/withdraw', T, 'Withdraw a notice', {
    access: ADMIN,
    description:
      'A notice that is showing or still to come disappears at once (and sends no reminder). Audited (platform.notice_withdrawn).',
    responses: { '200': 'Withdrawn', '404': 'No such notice', '409': 'Already withdrawn or ended' },
  }),
];
