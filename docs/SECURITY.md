# Security & privacy

## Access model

Authorization is **default-deny and contextual**. Job title alone never grants access to a record.
The policy lives in one place: `apps/api/src/modules/access/policy.ts`.

| Role       | Identifiable clinical record                                                                                | Demographics                                                                                                                                                         | Aggregates                      |
| ---------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Patient    | Own record, read-only; only **released** results and **signed** notes                                       | Own                                                                                                                                                                  | –                               |
| Doctor     | Active care relationship, or emergency access **within the same facility** (or a closed one's patients)     | Own facility, own care team                                                                                                                                          | –                               |
| Nurse      | Care team: read; record vitals, reported allergies, vaccinations, medication administration                 | Own facility, own care team                                                                                                                                          | –                               |
| Pharmacist | Never in full – medication context of prescriptions in the facility queue (audited, visible to the patient) | Via the queue only                                                                                                                                                   | –                               |
| Reception  | Never                                                                                                       | Own facility's registered patients                                                                                                                                   | –                               |
| Director   | Never                                                                                                       | Own facility's registered patients                                                                                                                                   | Own facility                    |
| Ministry   | Never                                                                                                       | No patient search or demographics; names only in notifiable-disease case reports, death certificates looked up by number, and personal-data requests and legal holds | National, small-cell suppressed |
| Platform   | Never                                                                                                       | Never (patient account data only, looked up by exact e-mail for support)                                                                                             | Operational counts only         |

- **Institution boundaries.** Patient search, care-team assignment and emergency access never cross
  facilities. A national ID match at another facility is not disclosed. The one exception is a
  patient whose primary facility is inactive (it left the service), whom nobody there can refer:
  an exact national-ID search by reception, nurses, doctors and directors of an active facility
  shows the patient's name and date of birth (partial and name searches never do; each disclosure
  is in the patient's access log), staff of that facility can take the patient into its care with
  the date of birth from the identity document (wrong dates audited, three per person and patient
  in 24 hours), and a doctor can use emergency access by the usual rules. The take-over is one
  audited transaction under a row lock, and the patient is told; the operator and the Ministry
  can do none of it (`apps/api/src/modules/patients/patients.routes.ts`, POST
  `/patients/:id/take-over`).
- **Emergency ("break-glass") access.** Doctors only; mandatory free-text reason (≥ 10 chars);
  expires after 4 hours; written to the audit trail; surfaced on the director's dashboard and audit
  review; visible to the patient with the stated reason.
- **Chain of command for accounts.** The Ministry appoints directors and Ministry officials;
  directors onboard doctors for their own facility only (a facility in the request body is
  ignored). Nobody can grant themselves a role, and nobody can deactivate their own account.
- **Platform administrator (operator of the service).** Manages accounts of every role (invite,
  disable, unlock, password reset e-mail, two-step reset, sign out everywhere, role or facility
  change), facilities' subscriptions and invoices, operator settings, and the terms of use and
  privacy notice – never a patient record: the role is not a staff role and the access policy
  denies it every record and demographics. **Patient accounts are not browsable**: one is listed
  only when the search is its exact e-mail address (a support case), and then with account data
  only (name and e-mail of the account, sign-in state, sessions) – never clinical or demographic
  data, the link to a record, or who at a facility invited or treated the patient (the account's
  history shows only what administrators and the system did). For a patient account the
  administrator can only disable, enable, unlock, sign out and send a password reset e-mail; the
  two-step reset and a new invitation stay with the facility: reception or a director of the
  patient's facility verifies the patient's identity in person and, on the patient's page, sends
  the invitation again (only while the account was never activated; earlier links stop working;
  the link goes to the address on record, and the pending account takes that address if it was
  corrected – which is why clinicians can send only the first invitation) or resets the two-step sign-in (reason required; every
  second factor removed, the patient signed out everywhere and notified). Both are audited in the
  same transaction with the patient, so the patient sees them in their access log and the
  administrator's account history does not. The facility's patient list shows only the account
  state these actions need (invitation accepted or not; two-step on, to reception and directors).
  An activation link of a patient is never returned to the administrator. A portal account closed
  by a death registration is reopened only by withdrawing that registration (an invitation is not
  sent again for a closed account).
  Every action needs a reason where it can lock someone out, is audited in the same transaction
  (administrative audit view) and cannot target one's own account; the last active administrator
  cannot be removed (concurrent changes are serialised); a two-step reset notifies the person. A
  role or facility change waits until the person's patients, result cover, results awaiting
  review, notes in draft and prescriptions the pharmacy returned to them are handed over, unlinks
  a licence of the old profession, and takes effect at the next sign-in (as defence in depth, a
  doctor's worklist lists drafts, returned prescriptions and results only of their current
  facility, keeping a result whose facility is unknown rather than hiding it); result cover never
  reaches beyond the covering doctor's current facility, and an access review never changes or
  revokes an account that has moved out of it. The first account of an
  installation is this administrator, invited through a private file (`deploy/first-admin.sh`;
  `--existing-installation` adds one to an installation that has none).
- **Subscriptions never gate care.** A facility's subscription status (unpaid, suspended,
  cancelled) never affects sign-in, existing accounts or record access; it only stops new staff
  accounts (clinical safety case H74).
- **Patients never edit clinical content.** They submit correction requests that a clinician reviews.
- **Referrals are the only cross-institution path.** A pending referral shares only the written
  summary and minimal demographics with the receiving facility; accepting it creates a care
  relationship for one named doctor. Creation, acceptance, decline and completion are audited and
  visible to the patient.
- **Emergency access is reviewed.** Directors are notified and must record an outcome
  (appropriate / inappropriate / needs follow-up) for every event, seeing how many reads and changes
  the doctor made during the access window. The Ministry sees review compliance per facility, never
  the patients involved.
- **Messaging** is only possible within an active care relationship and is part of the audit trail.
- **Medication safety:** prescriber, pharmacist and nurse duties are separate. Nurses can only
  record administration against pharmacy-verified prescriptions; every dose given, withheld,
  refused or omitted is recorded with author and reason in an append-only table. Pharmacy safety
  alerts (allergy, class cross-reactivity, duplicate therapy) are decision support: verifying a
  flagged prescription requires an explicit review note. A validated drug-interaction database must
  be integrated before production.
- **Team channels** are scoped by facility and role; national channels connect the Ministry with
  directors. Channel posts are audited, and the UI reminds staff not to post patient identifiers.
- **Live updates** use single-use 30-second tickets instead of putting access tokens in URLs.
- **Guardian (proxy) access** follows the blueprint's proxy rules: one verified guardianship per
  child and guardian (no household-wide sharing), recorded with relationship, scope (full record or
  appointments only), the evidence checked and who checked it. For minors it ends automatically at
  the 18th birthday; adults can only have a court-appointed legal guardian with an end date of at
  most five years. Staff accounts can never be guardians. The `X-Acting-For` header is re-verified
  against the database on every request, so revocation and expiry are immediate. Guardian reads use
  their own audited access basis (`GUARDIAN`) and appear in the child's access log. Visits marked
  _confidential from guardians_ — and everything recorded during them — are excluded from the
  guardian view, FHIR export and guardian notifications; a young person's own messages stay private.
- **Email**: messages are queued in the same transaction as the change (transactional outbox),
  encrypted at rest with the same AES-256-GCM key as MFA secrets, and erased after delivery or after
  the final failed attempt. Workers claim messages with `FOR UPDATE SKIP LOCKED` (no duplicates across
  instances) and retry with exponential backoff. Emails never contain clinical information; nodemailer
  is configured with file and URL access disabled. Without `SMTP_URL`, production holds email in the
  outbox instead of sending it anywhere.

## Authentication

- Passwords: argon2id (OWASP parameters), 12–128 characters, common/repetitive passwords rejected
  (NIST SP 800-63B style: length over composition rules).
- Invitations: accounts are created without a password; a single-use activation token (256-bit,
  stored as SHA-256, 72 h expiry) lets the person choose their own. Administrators never know user
  passwords. Outside production the link is returned to the inviter for convenience; in production
  it must be delivered through the notifier (`modules/notifications/notifier.ts`).
- Login: generic error for unknown user / wrong password / locked account; timing equalised with a
  dummy hash; lockout for 15 minutes after 5 failures; per-IP rate limit on credential endpoints.
  Every attempt (a password, a second-factor code, or the password asked again) is counted in one
  database statement **before** it is checked, and refused unchecked while the account is locked
  or once five attempts since the last success are counted (that one locks the account): however
  many are sent at once, at most five are checked per lock. A wrong one at the limit locks the
  account; a right one clears the count – at sign-in with two-step sign-in it only gives its
  attempt back, so wrong codes keep adding up – unless attempts checked at the same time locked
  the account, and then it is refused like them. A failed passkey is counted after its check.
  The same counting covers every password asked inside a session – the password asked again for
  sensitive actions, changing the password, the passkey settings and turning two-step sign-in
  off – so none of them can be used to guess the password with a stolen access token. Attempts in
  flight count whatever their outcome: sending the right password six times at once, or twice
  after four typos, locks the account like wrong ones would (accepted: it cannot be told apart
  from a guessing burst without telling the attacker which attempt was right). The failed-attempt
  count shown to administrators and IT support stops at five and is shown as none once a lock is
  over.
- Rate limits are **per user** for authenticated traffic (600 requests/min) because hospital
  networks usually share one public IP; anonymous and credential endpoints fall back to per-IP
  limits sized for a facility behind NAT (100 failed sign-ins / 15 min), with per-account lockout
  stopping targeted guessing.
- **Two-step sign-in (TOTP, RFC 6238)** with any standard authenticator app. Secrets are stored
  encrypted with AES-256-GCM using `MFA_ENCRYPTION_KEY` (kept outside the database); codes cannot be
  replayed (last accepted time-step is recorded); 10 single-use recovery codes are stored as hashes.
  Wrong codes count toward account lockout. With `REQUIRE_STAFF_MFA=true` (the production default)
  staff cannot reach any workspace endpoint until they enrol, and cannot switch it off. The
  password step returns only a 5-minute challenge token; no session exists until the second factor
  succeeds.
- **Passkeys (WebAuthn)** – phishing-resistant sign-in bound to the Pacient domain
  (`WEBAUTHN_RP_ID`, allowed origins `WEBAUTHN_ORIGINS`). A passkey with user verification is a
  complete sign-in on its own, or the second step after the password; it satisfies the staff
  two-step requirement (`users.mfa_enabled_at` means "two-step on with an app, passkeys or both").
  Challenges are stored server-side, expire after 5 minutes and work once; the signature counter
  must increase (a regression is refused as a possible cloned authenticator). Only the public key
  is stored. Adding or removing a passkey requires a sign-in within the last 10 minutes or the
  password; staff cannot remove their last second factor. Passkey sign-in uses discoverable
  credentials, so the server never reveals whether an email address has passkeys.
- **Active sessions**: every refresh-token family is a signed-in device; users see device (browser
  and system), masked network (`192.168.1.x`), start and last use, and can sign out one device or
  all other devices. A signed-out device keeps its in-memory access token for at most 15 minutes.
- **Sign-in history**: users see their own sign-ins, failures, lockouts and security changes of the
  last 90 days (from the audit trail) with masked network.
- **New-device alerts**: a successful sign-in from a browser/system/network combination the user
  has not used before (not the account's first device) sends an important notification and email
  with device and masked network – never health information.
- **Password reset** via a single-use, hashed, 1-hour token; the response never reveals whether an
  account exists; completing a reset ends every session.
- Sessions: short-lived access JWT (15 min, HS256, issuer/audience checked) held **in memory** by
  the web app; opaque refresh token in an `httpOnly`, `SameSite=Strict`, `Secure` (production)
  cookie scoped to `/api/v1/auth`, stored server-side as a SHA-256 hash.
- **Refresh-token rotation with reuse detection**: every refresh consumes the token; presenting a
  consumed token revokes the entire token family. Logout and password change revoke sessions.
- Every authenticated request re-checks the account in the database, so deactivation takes effect
  immediately.
- **Re-authentication for sensitive actions** (`requireRecentAuth`, `middleware/recent-auth.ts`):
  the password again in the `X-Reauth-Password` header (checked, never stored or logged), or a
  sign-in within the last 10 minutes (the refresh-token family, via the cookie, and only while
  that token is valid: a session that was signed out, signed out everywhere, revoked by an
  administrator or has expired proves nothing); otherwise 401 `REAUTH_REQUIRED`, and with a wrong
  password the same code with "Password is incorrect". The header carries the password as `b64:`
  followed by the base64 of its UTF-8 bytes, and only so: a header value holds only Latin-1
  characters (č, ć, đ, š, ž and Cyrillic could not be sent) and loses spaces at either end. Any
  other form is refused with 400 and is not counted as a wrong password. A password counts toward
  the account lockout like one at sign-in, before it is checked (as above): five wrong ones lock
  sign-in and this check for 15 minutes, and meanwhile every attempt is answered 429 unchecked. One
  checked while other attempts locked the account gets the same 429 and the same audit entry
  whether it was right or wrong, so neither the answer nor the audit trail (which administrators
  read) tells a right password apart. An administrator cannot unlock their own account (another
  administrator does, with their own password), so a stolen access token cannot be used to guess
  the password: at most five guesses per 15 minutes, none of them confirmed during a lock. A
  confirmed password clears the count. The web app asks for the
  password in one shared dialog and sends the request once more; while it is on its way the
  dialog cannot be cancelled (the action may be going through). The cookie reaches only
  `/api/v1/auth`, so outside it the browser always asks. Confirmations and wrong passwords are
  audited (`auth.reauthenticated`). It guards what would hand someone the operator's powers or its
  customers' money: inviting an administrator, any change to an administrator's account or making
  someone one (enabling and unlocking one included), resetting two-step sign-in, disabling an
  account, signing an account out everywhere, changing the IBAN, bank, VAT rate or number or
  invoice prefix, publishing a legal text, and the billing corrections and exports. It is asked
  before anything is changed. The request is validated first, and for user accounts the target is
  loaded first, to know whether it is an administrator: a request without the password can learn
  that an id does not exist (404) or that its input is invalid (400) – nothing a signed-in
  administrator cannot read anyway.
- **Platform administrators' sessions** end `ADMIN_SESSION_HOURS` (default 12) after signing in,
  however active: the refresh tokens of the family, the cookie and the last access token all
  expire at that moment, and refreshing never moves it (the sign-in time is the family's first
  token). They also end on the server when nobody used them for `ADMIN_IDLE_MINUTES` (default
  30): a refresh more than that after the previous one (or the sign-in) is refused and the family
  revoked, so a browser that was closed, or a tab the browser discarded, and opened again later
  does not come back signed in (the cookie itself lives until the 12-hour deadline). So that the
  server's 30 minutes start at the last input, the web app records the time of every refresh and
  sign-in (shared by the administrator's tabs) and refreshes on input when that is more than a
  minute old, when a tab is left after input, and on "Stay signed in"; refreshes are made one at a
  time across tabs (Web Locks), since two tabs presenting the same token would trip reuse
  detection. In the browser an administrator is signed out after 30 minutes without keyboard,
  mouse or touch input in any of their tabs, with a warning and "Stay signed in" at 25 minutes,
  counted from the earlier of the last input and the last refresh, so the warning always comes
  before the server would end the session; a page opened again reads the time of the last input
  before anything else and signs out at once when it is that old, and every fresh sign-in sets
  it.
  Signing out for inactivity ends the session on the server (logout revokes the family). Other
  roles keep `REFRESH_TOKEN_TTL_DAYS` (7 days, extended by each refresh) and no idle sign-out: a
  clinician is never thrown out in the middle of care.
- **Bank details changed**: a new IBAN or bank in the operator settings is announced to every other
  active administrator (important notification, and an e-mail whatever their e-mail preference: it
  is a security notice) in the transaction of the change, and the platform overview shows "Bank
  details changed on …", by whom, for 14 days.
- **Recovering an administrator** who lost both the password and the authenticator:
  `deploy/recover-admin.sh` on the server (the owner of the installation) – the old password stops
  working, the second factors are removed, every session ends and a 24-hour reset link is written
  only to a private file (0600), never printed, logged or e-mailed; audited as
  `owner-authorized-recovery` and announced to the other administrators. See
  [OPERATOR.md](OPERATOR.md#recovering-an-administrator).

## Audit trail

- Written for logins (success, failure, lockout), token reuse, account changes, facility changes,
  patient registration, searches (without the search term), every read of a clinical record
  (with section and access basis), **denied** record access, exports, every clinical change, note
  signing/addenda, result acknowledgement/release, emergency access, correction requests and
  appointments.
- Clinical changes and their audit records commit in the same transaction.
- The table is **append-only at the database level** (triggers block UPDATE/DELETE/TRUNCATE). For
  production, also run the API with a database role that has only `INSERT`/`SELECT` on
  `audit_logs`, and ship the log to write-once storage.
- Patients see an "accessed by" view of their own trail (without IP addresses or internal metadata).

## Data protection

- `Cache-Control: no-store` on every API response; nginx sends a strict CSP (no inline scripts, no
  third-party origins), `frame-ancestors 'none'`, `nosniff`, `no-referrer`.
- Logs redact authorization headers, cookies, passwords and tokens; request logs record the path
  only (never query strings, which can contain names). Clinical content is never logged.
- Aggregate statistics suppress counts below 5 for diagnoses to reduce re-identification risk.
- The web app clears all cached data on sign-out.
- Record export (right of access / portability) and every report CSV export are audited. CSV cells
  are protected against spreadsheet formula injection.
- Notifications are deliberately generic ("A new test result is available") so they reveal no
  clinical detail on lock screens or if later forwarded by email/SMS.
- Input validation on every endpoint (Zod), size limits on bodies and fields, parameterised SQL only.
- SMS texts contain no health information, only that something needs attention. Numbers are used
  only after the owner enters a code sent to them (10-minute expiry, 5 attempts, 3 codes per hour)
  and are shown masked. Non-urgent texts wait for the end of quiet hours.
- Laboratory systems authenticate with per-system API keys (shown once, stored as SHA-256 hashes,
  revocable, scoped to one facility; staff tokens are not accepted and vice versa). Results are
  filed only when the order number, national ID and date of birth match; otherwise the message is
  held for a director, who sees only the identifiers needed to decide. Raw messages are stored
  sealed (AES-256-GCM) for audit and are never returned by the API.
- Documents: only PDF/JPEG/PNG whose content matches the declared type, 10 MiB limit, optional
  ClamAV scan (an unreachable scanner refuses the upload rather than storing it unscanned), content
  encrypted with AES-256-GCM under a purpose-specific key, SHA-256 verified on every read, served
  with `nosniff` and a sandboxing CSP, every opening audited and shown in the patient's access log.
- Consent history is append-only (database trigger). Withdrawn cross-facility sharing blocks
  referrals to other facilities until renewed agreement is recorded; emergency access within the
  facility is unaffected (vital interests) and remains reviewed.
- Result cover grants care-team access only during the cover window, only for the absent doctor's
  care-team patients, and is audited (`via: COVER`). Escalations to directors carry no patient
  identity or values.
- Unit-based access: staff assigned to a ward, the emergency department, radiology or maternity
  may open a record only while the patient is in that unit (admitted, open ED attendance or
  <24 h after it, imaging order not yet reported, newborn <28 days); audited with `via: UNIT`.
  The chart marks such reading as _Temporary access_ and offers **Join care team**, so a clinician
  who keeps caring for the patient becomes a member explicitly (audited, visible to the patient)
  instead of losing the record without warning when the unit access ends.
  Reception and directors see bed and board data without clinical reasons or triage notes.
- Signed discharge summaries and signed imaging reports are immutable (database triggers).
- Partner API keys are scoped, hashed, revocable and rate limited, optionally IP-restricted;
  record access requires a declared purpose of use, is refused when the patient withdrew
  cross-facility sharing, returns content limited to the purpose, and every call (also refused
  ones) is audited and shown in the patient's access log under the organisation's name. External
  systems never get database credentials.
- Medication safety: contraindicated/major alerts block prescribing until a reason is given;
  every override is stored with the prescription and audited, and shown to the pharmacist. The
  interaction database is a curated demo set, labelled as such, maintained by the Ministry.
- Transfusion: blood bank staff record groups and issue units; bedside identity and unit checks
  need a second, different clinician who confirms with their own session within 10 minutes;
  reactions stop the transfusion and alert the doctor and blood bank.
- Kitchen staff see diet lists (name, bed, diet, food allergies) only, never clinical records.
- Billing data: patients see only service names and amounts; the Health Insurance Fund reads
  claim lines (national ID, insurance number, service, amount) through a scoped partner key,
  audited per patient. Receipts are append-only.
- Surveillance: case reports are created from notifiable diagnoses (legal public-health basis);
  the Ministry sees identifiable cases, directors only their facility without names, aggregates
  suppress counts below 5; partner reads are audited per patient.
- Video visits: only the appointment's doctor and patient (or guardian) can join, within a time
  window; media is peer-to-peer and encrypted (DTLS-SRTP), the server relays only signalling, and
  calls are not recorded.
- Patient merges are director-only, limited to records registered at the director's facility,
  require a reason, show demographics and counts only (no clinical content), are audited for both
  records and can be undone exactly. Both records having portal accounts blocks the merge.
- Facility export when a customer leaves (`modules/offboarding/`): the background job encrypts the
  file to the facility's own age public key as it writes it (the age library; a secret key pasted
  by mistake is refused and never stored), so the server keeps only ciphertext and the operator
  cannot read it – administrators see status, size and SHA-256, never the file, the key or a link.
  The directory (`OFFBOARDING_EXPORT_DIR`) is 0700, each file 0600, and holds nothing in plain
  text: the ids of an export's patients, for their access logs, are kept in the database
  (`facility_offboarding_export_patients`) and deleted with the file. Downloading needs a
  single-use link made by an active director of the facility, who confirms the password (or signed
  in within 10 minutes): 256 random bits, valid 72 hours, only its SHA-256 stored, left out of the
  request log. Opening the link only shows a page (no-store, `Referrer-Policy: no-referrer`, a CSP
  allowing its own style and its form to its own address) whose button sends a form (POST); only
  that uses the link, and HEAD answers 405, so mail scanners and link previews cannot use it up.
  The POST is exempt from the browser-origin check, as nothing but the token authorises it (no
  cookie is read). The download answers with `Referrer-Policy: no-referrer`, and the link stops
  working when the director's account is disabled or the offboarding is closed. A reverse proxy that logs full URLs (nginx's default access log)
  can hold a link until it is used or expires. The file is deleted 30 days after the first
  download or at closing.
- Backups are encrypted to an offline age key before they leave `pg_dump`; the backup script refuses
  to write unencrypted dumps, and restores are verified in a throw-away database.
- Dependencies are audited in CI (`npm audit --omit=dev --audit-level=high`).

## Internal review of the newer modules

A separate reviewer (not the author of the code) went through the modules added since the last
review – maternity, complaints, waiting lists, e-prescriptions, infection control, home care,
deaths, certificates, ambulance service and documents – looking for access-control gaps and data
leaking through notifications or statistics. Confirmed findings and their fixes:

| Finding                                                                                                      | Fix                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Antenatal reminders reached guardians of a pregnant minor                                                    | Reminders go to the patient only                                                                                                                                                                                                                                   |
| Infection-control staff could open any patient of the facility                                               | Access only for patients admitted there with an active isolation, a recent infection, or an open antibiotic approval                                                                                                                                               |
| Recording a complaint returned the name and phone number of any person by national ID                        | Only people registered or recently treated at the facility; the reply carries the reference only                                                                                                                                                                   |
| Guardians with appointments-only access saw procedure, specialty and priority on the waiting list            | Times and status only; guardian reads are audited                                                                                                                                                                                                                  |
| Notifications about e-prescriptions of a confidential visit went to guardians; one prescription issued twice | Guardians not notified when the visit is confidential; issuing is atomic (409 on a second attempt); the dispensed share is suppressed with small numbers                                                                                                           |
| Home-care visits recorded without a valid licence, or for a merged record or an inactive episode             | Licence check, merged-record check and active episode required for every team write                                                                                                                                                                                |
| Death statistics: one suppressed cell could be worked out from the total, or from overlapping periods        | Complementary suppression in every breakdown, rare causes pooled, whole calendar months only                                                                                                                                                                       |
| Certificate statistics showed small counts and sick-leave days                                               | Counts of 1–4 hidden with complementary suppression; days hidden with their counts; whole months only                                                                                                                                                              |
| The ambulance pre-alert title contained the complaint (titles can go out by SMS)                             | Priority and arrival time only                                                                                                                                                                                                                                     |
| Lower severity                                                                                               | Document lists and versions audited as record views; guardian reads of screening, home care and directives audited; documents of a confidential visit hidden from guardians; the receiving ED sees no caller, address or identity before it takes over the patient |

Regression tests cover each fix. This review does not replace the independent review and
penetration test listed below.

## Required before production (not yet implemented)

These are tracked in [BLUEPRINT-ALIGNMENT.md](BLUEPRINT-ALIGNMENT.md):

1. A managed identity provider (OIDC) for staff, and step-up authentication for emergency access
   and exports. (TOTP two-step sign-in and phishing-resistant passkeys are implemented.)
2. Production email (SMTP relay with SPF/DKIM/DMARC) and SMS provider accounts; patient identity
   proofing.
3. Encryption at rest (managed PostgreSQL with KMS), secrets from a secrets manager, key rotation.
4. Separate database roles (migrations vs. runtime; runtime without UPDATE/DELETE on audit tables).
5. Distributed rate limiting (Redis) when running more than one API instance.
6. Independent security review against OWASP ASVS, plus penetration testing.
7. Legal basis, retention schedule, data-residency and breach-notification procedures confirmed
   for the launch jurisdiction.

## Reporting a vulnerability

Please report security issues privately to the maintainers rather than opening a public issue.
