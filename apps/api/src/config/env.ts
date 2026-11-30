import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  /**
   * A platform administrator's session ends this many hours after signing in, however active it
   * is (other roles keep REFRESH_TOKEN_TTL_DAYS): the operator's accounts can change bank details,
   * administrators and published texts, so a forgotten or stolen session must not live for days.
   */
  ADMIN_SESSION_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  /**
   * …and ends when it was not refreshed for this many minutes. The web app refreshes about a
   * minute after input, when the tab is hidden and on "Stay signed in", and warns at 25 of its 30
   * minutes: below 30 the server would end a session before that warning, so 30 is the minimum.
   */
  ADMIN_IDLE_MINUTES: z.coerce.number().int().min(30).max(720).default(30),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  WEB_APP_URL: z.string().url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Number of proxies in front of the API (for correct client IPs in audit logs / rate limits). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Key for encrypting MFA secrets at rest. Required in production; keep it out of the database. */
  MFA_ENCRYPTION_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(32).optional(),
  ),
  /** Require staff (doctors, directors, Ministry) to use two-step sign-in. Defaults to on in production. */
  /** smtp (real delivery), log (development), memory (tests). Defaults depend on NODE_ENV. */
  EMAIL_TRANSPORT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['smtp', 'log', 'memory']).optional(),
  ),
  /** e.g. smtps://user:pass@smtp.example.org:465 or smtp://localhost:1025 (Mailpit). */
  SMTP_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  EMAIL_FROM: z.string().default('Pacient <no-reply@pacient.local>'),
  /** twilio (real delivery), log (development), memory (tests). Defaults depend on NODE_ENV. */
  SMS_PROVIDER: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['twilio', 'log', 'memory']).optional(),
  ),
  TWILIO_ACCOUNT_SID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  TWILIO_AUTH_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /** Sender: an E.164 number or an approved alphanumeric sender id. */
  SMS_FROM: z.preprocess((v) => (v === '' ? undefined : v), z.string().max(20).optional()),
  /** Country code used to normalise local numbers such as 044 123 456 (default Kosovo, +383). */
  SMS_DEFAULT_COUNTRY_CODE: z
    .string()
    .regex(/^\+[1-9][0-9]{0,3}$/)
    .default('+383'),
  /** Non-urgent SMS are held during quiet hours (local time), e.g. "22-7". Empty disables. */
  SMS_QUIET_HOURS: z
    .string()
    .regex(/^(\d{1,2}-\d{1,2})?$/)
    .default('22-7'),
  SMS_TIMEZONE: z.string().default('Europe/Belgrade'),
  SMS_WORKER: z.enum(['true', 'false']).default('true'),
  /** Malware scanning of uploaded documents: 'clamav' (clamd over TCP) or 'off'. */
  DOCUMENT_SCANNER: z.enum(['off', 'clamav']).default('off'),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
  /**
   * Where new documents are stored: 'db' (encrypted in PostgreSQL, default) or 's3' (encrypted
   * objects in S3-compatible storage such as MinIO, Ceph or AWS S3). Documents are encrypted by
   * the API before upload, so the object store only ever holds ciphertext. Existing documents are
   * read from wherever they were stored, so both can coexist.
   */
  STORAGE_BACKEND: z.enum(['db', 's3']).default('db'),
  /** e.g. https://s3.eu-central-1.amazonaws.com or http://minio:9000 (development only). */
  STORAGE_S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  STORAGE_S3_REGION: z.string().min(1).default('us-east-1'),
  STORAGE_S3_BUCKET: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'STORAGE_S3_BUCKET must be a valid bucket name')
      .optional(),
  ),
  STORAGE_S3_ACCESS_KEY_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  STORAGE_S3_SECRET_ACCESS_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().optional(),
  ),
  /** Path-style URLs (endpoint/bucket/key) – needed for MinIO; AWS uses virtual-hosted style. */
  STORAGE_S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  /** Optional server-side encryption on top of the application's own encryption. */
  STORAGE_S3_SSE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['AES256', 'aws:kms']).optional(),
  ),
  STORAGE_S3_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  /**
   * Image archive for radiology: 'dicomweb' (a PACS such as Orthanc via DICOMweb), 'demo'
   * (built-in synthetic images, development only) or 'off'. Default: demo outside production.
   */
  PACS_MODE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['off', 'demo', 'dicomweb']).optional(),
  ),
  /** DICOMweb root, e.g. http://orthanc:8042/dicom-web */
  PACS_DICOMWEB_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  /** Optional Authorization header value sent to the PACS, e.g. "Basic …". Never sent to browsers. */
  PACS_AUTH_HEADER: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  PACS_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  /**
   * Passkeys (WebAuthn). The relying-party ID is the registrable domain the web app runs on
   * (default: host of WEB_APP_URL); WEBAUTHN_ORIGINS is a comma-separated list of allowed origins
   * (default: origin of WEB_APP_URL).
   */
  WEBAUTHN_RP_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  WEBAUTHN_RP_NAME: z.string().default('Pacient'),
  WEBAUTHN_ORIGINS: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /**
   * Video visits (WebRTC). STUN servers (comma-separated) let devices find a direct path; a TURN
   * relay is needed behind strict NATs. With WEBRTC_TURN_SECRET, short-lived TURN credentials are
   * issued in the coturn "REST API" style (username "<expiry>:<user>", HMAC-SHA1 password).
   */
  WEBRTC_STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  WEBRTC_TURN_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  WEBRTC_TURN_USERNAME: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  WEBRTC_TURN_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /**
   * Monitoring. With METRICS_TOKEN, GET /metrics requires `Authorization: Bearer <token>`;
   * without it, production serves /metrics only to loopback (a scraper on the same host).
   */
  METRICS_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(16).optional()),
  /**
   * Heartbeats of jobs that run outside the API: deploy/backup.sh reports each successful backup
   * to POST /api/v1/ops/heartbeat/backup with `Authorization: Bearer <token>`. With the token set
   * the watchdog alerts the operator when no backup was reported for 26 hours; without it the
   * endpoint is switched off and backups are not watched by the API.
   */
  OPS_HEARTBEAT_TOKEN: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(16).optional(),
  ),
  /** Release identifier shown on the System health page (e.g. the git commit). */
  APP_VERSION: z.preprocess((v) => (v === '' ? undefined : v), z.string().max(80).optional()),
  /**
   * Downtime packs (paper fallback): directory for the encrypted hourly packs, and an optional age
   * public key (or several, comma-separated, e.g. one per ward PC) – packs are then also written as .age
   * files that only the holders of the private keys
   * can open (e.g. on an offline ward PC). Without it they are sealed with a key derived from
   * MFA_ENCRYPTION_KEY and can only be opened through the API.
   */
  DOWNTIME_DIR: z.string().default('./downtime-packs'),
  DOWNTIME_AGE_RECIPIENT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(
        /^age1[0-9a-z]{58}(,age1[0-9a-z]{58})*$/,
        'DOWNTIME_AGE_RECIPIENT must be age public keys (age1…), separated by commas',
      )
      .optional(),
  ),
  DOWNTIME_WORKER: z.enum(['true', 'false']).default('true'),
  /**
   * Keys for ward "downtime PCs" (scripts/downtime-sync.mjs), comma-separated
   * `<facility code>:<sha256 hex of the key>` – only hashes are configured here. A sync key can
   * fetch nothing but the latest age-encrypted pack of its own facility.
   */
  DOWNTIME_SYNC_KEYS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(
        /^[A-Za-z0-9_-]{1,32}:[0-9a-f]{64}(,[A-Za-z0-9_-]{1,32}:[0-9a-f]{64})*$/,
        'DOWNTIME_SYNC_KEYS must be "<facility code>:<sha256 hex>" pairs separated by commas',
      )
      .optional(),
  ),
  /**
   * Where the export of a facility that leaves the service is written: one file per offboarding,
   * encrypted to the facility's own age key, in a directory created with mode 0700. Each file is
   * deleted 30 days after its download or when the offboarding is closed.
   */
  OFFBOARDING_EXPORT_DIR: z.string().min(1).default('/var/lib/pacient/exports'),
  /** Run the email delivery worker in this process (disable on read-only replicas). */
  EMAIL_WORKER: z.enum(['true', 'false']).default('true'),
  REQUIRE_STAFF_MFA: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['true', 'false']).optional(),
  ),
  /**
   * Professional licence check on clinical write actions: on (refuse without a valid licence),
   * warn (allow, with a warning header) or off. Default: on in production, warn otherwise.
   */
  LICENCE_ENFORCEMENT: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['on', 'warn', 'off']).optional(),
  ),
  /** General API requests per user (or per IP when anonymous) per minute. Raise only for load tests. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(60).max(100_000).default(600),
  /**
   * Automatic sepsis screening prompts and escalation: off by default in production until the local
   * sepsis protocol is adopted (clinical safety case H58), on elsewhere.
   */
  SEPSIS_SCREENING: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['on', 'off']).optional(),
  ),
  /** Database connections per API process. */
  DB_POOL_MAX: z.coerce.number().int().min(2).max(100).default(10),
});

export type Env = Omit<
  z.infer<typeof EnvSchema>,
  | 'MFA_ENCRYPTION_KEY'
  | 'REQUIRE_STAFF_MFA'
  | 'EMAIL_TRANSPORT'
  | 'SMS_PROVIDER'
  | 'PACS_MODE'
  | 'WEBAUTHN_RP_ID'
  | 'WEBAUTHN_ORIGINS'
  | 'LICENCE_ENFORCEMENT'
> & {
  LICENCE_ENFORCEMENT: 'on' | 'warn' | 'off';
  WEBAUTHN_RP_ID: string;
  WEBAUTHN_ORIGINS: string[];
  PACS_MODE: 'off' | 'demo' | 'dicomweb';
  /** 'held' = queue only, no delivery (production without SMS provider settings). */
  SMS_PROVIDER: 'twilio' | 'log' | 'memory' | 'held';
  MFA_ENCRYPTION_KEY: string;
  REQUIRE_STAFF_MFA: boolean;
  /** 'held' = queue only, no delivery (production without SMTP settings). */
  EMAIL_TRANSPORT: 'smtp' | 'log' | 'memory' | 'held';
};

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    // Fail fast: never boot with an invalid security configuration.
    throw new Error(`Invalid environment configuration:\n${issues.join('\n')}`);
  }
  const data = parsed.data;
  // Production without SMTP settings holds email in the outbox (delivered once SMTP is configured)
  // rather than refusing to start; an explicit EMAIL_TRANSPORT=smtp without SMTP_URL is an error.
  const emailTransport: Env['EMAIL_TRANSPORT'] =
    data.EMAIL_TRANSPORT ??
    (data.NODE_ENV === 'test'
      ? 'memory'
      : data.SMTP_URL
        ? 'smtp'
        : data.NODE_ENV === 'production'
          ? 'held'
          : 'log');
  const twilioReady = Boolean(data.TWILIO_ACCOUNT_SID && data.TWILIO_AUTH_TOKEN && data.SMS_FROM);
  const smsProvider: Env['SMS_PROVIDER'] =
    data.SMS_PROVIDER ??
    (data.NODE_ENV === 'test'
      ? 'memory'
      : twilioReady
        ? 'twilio'
        : data.NODE_ENV === 'production'
          ? 'held'
          : 'log');
  if (smsProvider === 'twilio' && !twilioReady) {
    throw new Error(
      'Invalid environment configuration:\n  - TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and SMS_FROM are required for SMS',
    );
  }
  if (emailTransport === 'smtp' && !data.SMTP_URL) {
    throw new Error(
      'Invalid environment configuration:\n  - SMTP_URL is required for email delivery',
    );
  }
  if (data.DOCUMENT_SCANNER === 'clamav' && !data.CLAMAV_HOST) {
    throw new Error(
      'Invalid environment configuration:\n  - CLAMAV_HOST is required when DOCUMENT_SCANNER=clamav',
    );
  }
  const pacsMode: Env['PACS_MODE'] =
    data.PACS_MODE ??
    (data.PACS_DICOMWEB_URL ? 'dicomweb' : data.NODE_ENV === 'production' ? 'off' : 'demo');
  if (pacsMode === 'dicomweb' && !data.PACS_DICOMWEB_URL) {
    throw new Error(
      'Invalid environment configuration:\n  - PACS_DICOMWEB_URL is required when PACS_MODE=dicomweb',
    );
  }
  if (pacsMode === 'demo' && data.NODE_ENV === 'production') {
    throw new Error(
      'Invalid environment configuration:\n  - PACS_MODE=demo (synthetic images) is not allowed in production',
    );
  }
  if (data.STORAGE_BACKEND === 's3') {
    const missing = (
      [
        'STORAGE_S3_ENDPOINT',
        'STORAGE_S3_BUCKET',
        'STORAGE_S3_ACCESS_KEY_ID',
        'STORAGE_S3_SECRET_ACCESS_KEY',
      ] as const
    ).filter((k) => !data[k]);
    if (missing.length) {
      throw new Error(
        `Invalid environment configuration:\n  - ${missing.join(', ')} required when STORAGE_BACKEND=s3`,
      );
    }
  }
  if (
    data.NODE_ENV === 'production' &&
    data.STORAGE_S3_ENDPOINT &&
    new URL(data.STORAGE_S3_ENDPOINT).protocol !== 'https:'
  ) {
    throw new Error(
      'Invalid environment configuration:\n  - STORAGE_S3_ENDPOINT must use https in production',
    );
  }
  if (data.NODE_ENV === 'production' && !data.MFA_ENCRYPTION_KEY) {
    throw new Error(
      'Invalid environment configuration:\n  - MFA_ENCRYPTION_KEY is required in production',
    );
  }
  return {
    ...data,
    // Development fallback only: a key derived from (but distinct from) the JWT secret.
    MFA_ENCRYPTION_KEY: data.MFA_ENCRYPTION_KEY ?? `dev-mfa-key:${data.JWT_ACCESS_SECRET}`,
    REQUIRE_STAFF_MFA: data.REQUIRE_STAFF_MFA
      ? data.REQUIRE_STAFF_MFA === 'true'
      : data.NODE_ENV === 'production',
    EMAIL_TRANSPORT: emailTransport,
    SMS_PROVIDER: smsProvider,
    PACS_MODE: pacsMode,
    LICENCE_ENFORCEMENT:
      data.LICENCE_ENFORCEMENT ?? (data.NODE_ENV === 'production' ? 'on' : 'warn'),
    WEBAUTHN_RP_ID: data.WEBAUTHN_RP_ID ?? new URL(data.WEB_APP_URL).hostname,
    WEBAUTHN_ORIGINS: data.WEBAUTHN_ORIGINS
      ? data.WEBAUTHN_ORIGINS.split(',')
          .map((o) => o.trim())
          .filter(Boolean)
      : [new URL(data.WEB_APP_URL).origin],
  };
}

export const env = loadEnv();
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
/** See SEPSIS_SCREENING. */
export const sepsisScreeningEnabled =
  (env.SEPSIS_SCREENING ?? (env.NODE_ENV === 'production' ? 'off' : 'on')) === 'on';
