import { date, enumOf, obj, op, q, str, type ModuleOperation } from './modules.js';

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

const T = 'Ending a customer';
const DIRECTOR = 'DIRECTOR of the facility (own facility only)';
const DIRECTOR_REAUTH = `${DIRECTOR}; the password again (X-Reauth-Password) unless signed in within 10 minutes`;
const ADMIN = 'ADMIN (platform administrator); never clinical data, never the export itself';

const LINK_ACCESS =
  'The link itself: made by a director of the facility, valid 72 hours, once; it works only while that director’s account is active';

const linkPage = op(
  'get',
  '/offboarding/download/{token}',
  T,
  'The download link’s page (uses nothing)',
  {
    auth: 'none',
    access: LINK_ACCESS,
    description:
      'A small page (text/html, no-store, no referrer, in the Accept-Language of the reader: sq, sr or en) with one button that sends a form (POST) to the same address; only that downloads. Opening the link – as e-mail and chat scanners, previews and link checkers do – changes nothing: the link, the download date and the audit stay as they were. A used, expired or unknown link answers the page with 404, an export no longer on the server with 410. HEAD answers 405 (Allow: GET, POST) without reading anything.',
    responses: {
      '200': 'The page with the button',
      '404': 'Link not valid (a page)',
      '405': 'HEAD',
      '410': 'The export is gone (a page)',
    },
  },
);
linkPage.params = [{ name: 'token', in: 'path', required: true, schema: str() }];

const download = op(
  'post',
  '/offboarding/download/{token}',
  T,
  'Download the facility export (single-use link)',
  {
    auth: 'none',
    access: `${LINK_ACCESS}. Sent as a form from the link’s page or the director’s page (any body, e.g. urlencoded, is ignored); the browser’s origin is not checked here, as nothing but the token authorises it`,
    description:
      'The age-encrypted NDJSON file (application/octet-stream, an attachment). Using the link audits the facility’s export once (facility.offboarding_export_downloaded) and an export of the record in each patient’s access log (patient.record.fhir_exported, the patients listed for the export in the database), in one transaction in which the file is opened; the file is sent afterwards. Only the SHA-256 of the link is stored. A used, expired or unknown link answers 404; an export no longer on the server 410, and the link is not used up. A browser’s form (Accept: text/html) gets these answers as the link’s page, other clients as JSON.',
    responses: {
      '200': 'The encrypted file',
      '404': 'Link not valid',
      '410': 'The export is gone',
    },
  },
);
download.params = [{ name: 'token', in: 'path', required: true, schema: str() }];

export const OFFBOARDING_OPERATIONS: ModuleOperation[] = [
  op('get', '/offboarding', T, 'The facility’s request to end the service', {
    access: DIRECTOR,
    description:
      'The open request (or the latest), earlier ones, the export’s status, size, hash and key, until when a download link works, and – while one is open – the work still open at the facility (counts of admitted patients, emergency attendances, appointments to come, referrals waiting, laboratory orders without a result).',
  }),
  op('post', '/offboarding', T, 'Ask to end the service', {
    access: DIRECTOR,
    description:
      'With a reason and, optionally, the wished end date (not in the past). One open request per facility (409). The operator’s administrators are told. Nothing changes for the facility until it is closed. Texts with a 10-digit number are refused (no patient data).',
    body: obj({ reason: str({ minLength: 3, maxLength: 1000 }), wishedEndAt: date }, ['reason']),
    responses: { '201': 'Requested', '409': 'A request is already open' },
  }),
  op('post', '/offboarding/{id}/withdraw', T, 'Withdraw the request', {
    access: DIRECTOR,
    description:
      'While the operator has not scheduled it. Once the end is scheduled it is agreed in the contract: the facility asks the operator, who withdraws it if the facility stays (409 here).',
    body: obj({ reason: str({ minLength: 3, maxLength: 1000 }) }),
    responses: { '409': 'Scheduled already, or closed or withdrawn' },
  }),
  op('post', '/offboarding/{id}/export', T, 'Start the encrypted export', {
    access: DIRECTOR_REAUTH,
    description:
      'Once the end is scheduled. `recipient` is the facility’s age public key (age1…, checked by the age library; a secret key is refused). A background job writes one encrypted file: a Patient/$everything bundle (FULL purpose) per patient whose primary facility is the facility, with the metadata of their documents. It records size and SHA-256, and the ids of the exported patients in the database (for their access logs), and replaces an earlier export. Answers 202; the directors are told when it is ready.',
    body: obj({ recipient: str({ maxLength: 100 }) }, ['recipient']),
    responses: {
      '202': 'The export is being prepared',
      '400': 'Not an age public key',
      '409': 'Not scheduled yet, or an export is being prepared',
    },
  }),
  op('post', '/offboarding/{id}/download-link', T, 'Make a single-use download link', {
    access: DIRECTOR_REAUTH,
    description:
      '`path` (under /api/v1) works once, for 72 hours, and replaces an earlier link. Shown only now: the server keeps its hash. Opening it shows a page whose button downloads (POST); a form sent to it from the app does the same.',
    responses: {
      '201': '{ path, expiresAt }',
      '409': 'No export ready',
      '410': 'The export is no longer on the server',
    },
  }),
  linkPage,
  download,
  op('post', '/offboarding/{id}/confirm', T, '“We have our data, close our accounts”', {
    access: DIRECTOR_REAUTH,
    description:
      'Once, after the end is scheduled. Nothing is closed now: the operator closes once the agreed end date has passed.',
    responses: { '409': 'Not scheduled, or already confirmed' },
  }),
  op('get', '/admin/offboardings', T, 'Facilities leaving the service', {
    access: ADMIN,
    description:
      'Open ones first, with counts (to schedule, scheduled, ready to close). The export’s status, size and hash only.',
    params: [q('state', enumOf('open', 'closed', 'all'), 'Default open')],
  }),
  op('get', '/admin/organizations/{facilityId}/offboarding', T, 'One facility’s offboarding', {
    access: ADMIN,
    description: 'The open (or latest) one and earlier ones.',
  }),
  op('post', '/admin/offboardings/{id}/schedule', T, 'Schedule the end with the agreed date', {
    access: ADMIN,
    description:
      'Sets (or moves) the end date agreed in the contract, with a note shown to the facility’s directors. The subscription is cancelled for that date through the existing cancel logic unless it has ended or is cancelled already: as of the agreed date (cancelledAt the end of that day) when it has passed, at the end of the period when its last day is the date, otherwise by the background job once the date has passed (audited as the system). Moving the date to a later one first withdraws the cancellation this offboarding set for the earlier period’s end (since the facility asked, for the earlier date), so the subscription renews until the new date. Audited as facility.offboarding_scheduled (metadata: the dates, the plan and cancellationWithdrawn; never the note).',
    body: obj({ agreedEndAt: date, note: str({ minLength: 5, maxLength: 1000 }) }, [
      'agreedEndAt',
      'note',
    ]),
    responses: {
      '409':
        'Closed or withdrawn; or a date still to come once the subscription has ended during the offboarding (start a new subscription first)',
    },
  }),
  op('post', '/admin/offboardings/{id}/withdraw', T, 'Withdraw it: the facility stays', {
    access: ADMIN,
    description:
      'On the facility’s word, before it is closed, also once scheduled. Nothing changes for the facility; an export on the server is removed. A subscription cancelled for the end stays so – reactivate it on the facility page. The directors are told. Audited as facility.offboarding_withdrawn. Texts with a 10-digit number are refused (no patient data).',
    body: obj({ note: str({ minLength: 5, maxLength: 1000 }) }, ['note']),
    responses: { '409': 'Closed or withdrawn already' },
  }),
  op('post', '/admin/offboardings/{id}/close', T, 'Close: disable the facility’s staff accounts', {
    access: `${ADMIN}; the password again (X-Reauth-Password)`,
    description:
      'Only after the agreed end date has passed and a director confirmed (409 with the blockers otherwise); never automatic. Disables every staff account of the facility and ends their sessions (patients’ accounts stay), switches off its laboratory connections, marks the facility inactive, ends a subscription still running (as of the agreed date), deletes the export with its list of patients and tells the Ministry. Nothing clinical is changed: patient records stay in the national record.',
    responses: { '409': 'The agreed date has not passed, or no director confirmed' },
  }),
];
