CREATE TYPE "public"."facility_offboarding_status" AS ENUM('REQUESTED', 'SCHEDULED', 'EXPORT_READY', 'CLOSED', 'WITHDRAWN');--> statement-breakpoint
CREATE TYPE "public"."platform_notice_kind" AS ENUM('INFO', 'MAINTENANCE', 'INCIDENT');--> statement-breakpoint
CREATE TYPE "public"."subscription_change_kind" AS ENUM('PLAN', 'SEATS', 'CYCLE', 'CANCEL', 'REACTIVATE');--> statement-breakpoint
CREATE TYPE "public"."subscription_change_status" AS ENUM('PENDING', 'APPROVED', 'DECLINED', 'WITHDRAWN');--> statement-breakpoint
CREATE TABLE "facility_offboardings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"requested_by_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" varchar(1000),
	"wished_end_at" date,
	"agreed_end_at" date,
	"status" "facility_offboarding_status" DEFAULT 'REQUESTED' NOT NULL,
	"export_recipient" varchar(100),
	"export_status" varchar(10) DEFAULT 'NONE' NOT NULL,
	"export_size_bytes" bigint,
	"export_sha256" varchar(64),
	"export_path" varchar(300),
	"export_finished_at" timestamp with time zone,
	"download_token_hash" varchar(64),
	"download_expires_at" timestamp with time zone,
	"downloaded_at" timestamp with time zone,
	"director_confirmed_by_id" uuid,
	"director_confirmed_at" timestamp with time zone,
	"closed_by_id" uuid,
	"closed_at" timestamp with time zone,
	"notes" varchar(2000),
	CONSTRAINT "facility_offboardings_recipient_ck" CHECK ("facility_offboardings"."export_recipient" IS NULL OR "facility_offboardings"."export_recipient" ~ '^age1[0-9a-z]+$'),
	CONSTRAINT "facility_offboardings_export_ck" CHECK ("facility_offboardings"."export_status" IN ('NONE', 'RUNNING', 'READY', 'FAILED') AND ("facility_offboardings"."export_sha256" IS NULL OR "facility_offboardings"."export_sha256" ~ '^[0-9a-f]{64}$') AND ("facility_offboardings"."export_size_bytes" IS NULL OR "facility_offboardings"."export_size_bytes" >= 0) AND ("facility_offboardings"."download_token_hash" IS NULL OR "facility_offboardings"."download_token_hash" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "facility_offboardings_confirmed_ck" CHECK (("facility_offboardings"."director_confirmed_at" IS NULL) = ("facility_offboardings"."director_confirmed_by_id" IS NULL)),
	CONSTRAINT "facility_offboardings_status_ck" CHECK (("facility_offboardings"."status" <> 'SCHEDULED' OR "facility_offboardings"."agreed_end_at" IS NOT NULL) AND ("facility_offboardings"."status" = 'CLOSED') = ("facility_offboardings"."closed_at" IS NOT NULL) AND ("facility_offboardings"."closed_at" IS NULL) = ("facility_offboardings"."closed_by_id" IS NULL) AND ("facility_offboardings"."status" <> 'CLOSED' OR ("facility_offboardings"."agreed_end_at" IS NOT NULL AND "facility_offboardings"."director_confirmed_at" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "platform_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "platform_notice_kind" NOT NULL,
	"tone" varchar(10) DEFAULT 'INFO' NOT NULL,
	"text_sq" varchar(300) NOT NULL,
	"text_sr" varchar(300),
	"text_en" varchar(300),
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"notify_by_email" boolean DEFAULT false NOT NULL,
	"reminder_sent_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by_id" uuid,
	CONSTRAINT "platform_notices_tone_ck" CHECK ("platform_notices"."tone" IN ('INFO', 'WARNING')),
	CONSTRAINT "platform_notices_text_ck" CHECK (length(trim("platform_notices"."text_sq")) > 0 AND ("platform_notices"."text_sr" IS NULL OR length(trim("platform_notices"."text_sr")) > 0) AND ("platform_notices"."text_en" IS NULL OR length(trim("platform_notices"."text_en")) > 0)),
	CONSTRAINT "platform_notices_window_ck" CHECK ("platform_notices"."ends_at" IS NULL OR "platform_notices"."ends_at" > "platform_notices"."starts_at"),
	CONSTRAINT "platform_notices_withdrawn_ck" CHECK (("platform_notices"."withdrawn_at" IS NULL) = ("platform_notices"."withdrawn_by_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "subscription_change_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"requested_by_id" uuid NOT NULL,
	"kind" "subscription_change_kind" NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" varchar(1000),
	"status" "subscription_change_status" DEFAULT 'PENDING' NOT NULL,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" varchar(1000),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_change_requests_payload_ck" CHECK (jsonb_typeof("subscription_change_requests"."payload") = 'object'),
	CONSTRAINT "subscription_change_requests_decision_ck" CHECK (("subscription_change_requests"."status" = 'PENDING') = ("subscription_change_requests"."decided_at" IS NULL) AND ("subscription_change_requests"."decided_at" IS NULL) = ("subscription_change_requests"."decided_by_id" IS NULL) AND ("subscription_change_requests"."decided_at" IS NOT NULL OR "subscription_change_requests"."decision_note" IS NULL)),
	CONSTRAINT "subscription_change_requests_declined_ck" CHECK ("subscription_change_requests"."status" <> 'DECLINED' OR length(trim(coalesce("subscription_change_requests"."decision_note", ''))) > 0)
);
--> statement-breakpoint
ALTER TABLE "operator_requests" DROP CONSTRAINT "operator_requests_subject_ck";--> statement-breakpoint
ALTER TABLE "facility_offboardings" ADD CONSTRAINT "facility_offboardings_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_offboardings" ADD CONSTRAINT "facility_offboardings_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_offboardings" ADD CONSTRAINT "facility_offboardings_director_confirmed_by_id_users_id_fk" FOREIGN KEY ("director_confirmed_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_offboardings" ADD CONSTRAINT "facility_offboardings_closed_by_id_users_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_notices" ADD CONSTRAINT "platform_notices_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_notices" ADD CONSTRAINT "platform_notices_withdrawn_by_id_users_id_fk" FOREIGN KEY ("withdrawn_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_change_requests" ADD CONSTRAINT "subscription_change_requests_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_change_requests" ADD CONSTRAINT "subscription_change_requests_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_change_requests" ADD CONSTRAINT "subscription_change_requests_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_change_requests" ADD CONSTRAINT "subscription_change_requests_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "facility_offboardings_open_uq" ON "facility_offboardings" USING btree ("facility_id") WHERE "facility_offboardings"."status" NOT IN ('CLOSED', 'WITHDRAWN');--> statement-breakpoint
CREATE INDEX "facility_offboardings_status_idx" ON "facility_offboardings" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "platform_notices_window_idx" ON "platform_notices" USING btree ("starts_at","ends_at");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_change_requests_pending_uq" ON "subscription_change_requests" USING btree ("subscription_id","kind") WHERE "subscription_change_requests"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "subscription_change_requests_status_idx" ON "subscription_change_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "subscription_change_requests_facility_idx" ON "subscription_change_requests" USING btree ("facility_id","created_at");--> statement-breakpoint
ALTER TABLE "operator_requests" ADD CONSTRAINT "operator_requests_subject_ck" CHECK (length(trim("operator_requests"."subject")) > 0 OR "operator_requests"."status" = 'RESOLVED');--> statement-breakpoint
-- A director's change request changes once: from PENDING to APPROVED, DECLINED or WITHDRAWN, with
-- who decided, when and the note (the CHECKs keep them together). Nothing else ever changes and it
-- is never deleted, so the queue keeps what was asked and what was decided. (Enum values compared
-- as text, as everywhere in this migration's functions.)
CREATE OR REPLACE FUNCTION subscription_change_requests_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'change requests cannot be deleted; withdraw or decline them instead'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status::text <> 'PENDING' OR NEW.status::text = 'PENDING'
     OR (to_jsonb(NEW) - 'status' - 'decided_by_id' - 'decided_at' - 'decision_note')
        IS DISTINCT FROM
        (to_jsonb(OLD) - 'status' - 'decided_by_id' - 'decided_at' - 'decision_note') THEN
    RAISE EXCEPTION 'a change request is decided once and then kept as it is'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER subscription_change_requests_guard
  BEFORE UPDATE OR DELETE ON "subscription_change_requests"
  FOR EACH ROW EXECUTE FUNCTION subscription_change_requests_guard();
--> statement-breakpoint
-- A published notice stays as it was published: a correction is a new notice. Later, only its
-- withdrawal (once, with who) and the time the reminder of a maintenance window went out (once)
-- are set. Never deleted: the list of past notices is the record of what users were told.
CREATE OR REPLACE FUNCTION platform_notices_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'notices cannot be deleted; withdraw them instead'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - 'withdrawn_at' - 'withdrawn_by_id' - 'reminder_sent_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'withdrawn_at' - 'withdrawn_by_id' - 'reminder_sent_at')
     OR (OLD.withdrawn_at IS NOT NULL
         AND (NEW.withdrawn_at, NEW.withdrawn_by_id)
             IS DISTINCT FROM (OLD.withdrawn_at, OLD.withdrawn_by_id))
     OR (OLD.reminder_sent_at IS NOT NULL
         AND NEW.reminder_sent_at IS DISTINCT FROM OLD.reminder_sent_at) THEN
    RAISE EXCEPTION 'a published notice cannot be changed; withdraw it and publish a new one'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER platform_notices_guard
  BEFORE UPDATE OR DELETE ON "platform_notices"
  FOR EACH ROW EXECUTE FUNCTION platform_notices_guard();
--> statement-breakpoint
-- The notice of the operator settings, if one is showing, becomes the first notice: its text as
-- the Albanian text, from now until the end that was set. The settings columns stay for one
-- release and are no longer read. (No author: who wrote it was not recorded.)
INSERT INTO "platform_notices" ("kind", "tone", "text_sq", "starts_at", "ends_at")
SELECT 'INFO',
       CASE WHEN s."notice_tone" = 'WARNING' THEN 'WARNING' ELSE 'INFO' END,
       left(trim(s."notice_text"), 300),
       now(),
       s."notice_until"
  FROM "platform_settings" s
 WHERE s."id" = 1
   AND length(trim(coalesce(s."notice_text", ''))) > 0
   AND (s."notice_until" IS NULL OR s."notice_until" > now());
--> statement-breakpoint
COMMENT ON COLUMN "platform_settings"."notice_text" IS 'Superseded by platform_notices (migration 0030); kept for one release, no longer read.';
--> statement-breakpoint
COMMENT ON COLUMN "platform_settings"."notice_tone" IS 'Superseded by platform_notices (migration 0030); kept for one release, no longer read.';
--> statement-breakpoint
COMMENT ON COLUMN "platform_settings"."notice_until" IS 'Superseded by platform_notices (migration 0030); kept for one release, no longer read.';
--> statement-breakpoint
-- Acceptances (of the terms and privacy notice by users, of the agreements by facilities) are the
-- proof and stay as recorded, but the network data that came with them – IP address and browser –
-- is removed after a period (retention category ACCEPTANCE_NETWORK, data minimisation). That is
-- the one change allowed: both set to NULL, nothing else. Never deleted.
CREATE OR REPLACE FUNCTION acceptances_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% cannot be deleted', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.ip IS NOT NULL OR NEW.user_agent IS NOT NULL
     OR (to_jsonb(NEW) - 'ip' - 'user_agent') IS DISTINCT FROM (to_jsonb(OLD) - 'ip' - 'user_agent') THEN
    RAISE EXCEPTION '% are kept as recorded; only their IP address and browser can be removed', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER "legal_acceptances_append_only" ON "legal_acceptances";
--> statement-breakpoint
CREATE TRIGGER legal_acceptances_guard
  BEFORE UPDATE OR DELETE ON "legal_acceptances"
  FOR EACH ROW EXECUTE FUNCTION acceptances_guard();
--> statement-breakpoint
DROP TRIGGER "organization_acceptances_append_only" ON "organization_acceptances";
--> statement-breakpoint
CREATE TRIGGER organization_acceptances_guard
  BEFORE UPDATE OR DELETE ON "organization_acceptances"
  FOR EACH ROW EXECUTE FUNCTION acceptances_guard();
--> statement-breakpoint
-- The messages of a request to the operator are never edited. Retention (OPERATOR_REQUESTS)
-- removes them years after the request was resolved – and blanks its subject, which the CHECK
-- above allows only for a resolved request – so a DELETE is allowed for the messages of a
-- resolved request only.
CREATE OR REPLACE FUNCTION operator_request_messages_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
       SELECT 1 FROM "operator_requests" r
        WHERE r."id" = OLD."request_id" AND r."status"::text = 'RESOLVED') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'messages of a request are kept as written; only retention removes those of a resolved request'
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER "operator_request_messages_append_only" ON "operator_request_messages";
--> statement-breakpoint
CREATE TRIGGER operator_request_messages_guard
  BEFORE UPDATE OR DELETE ON "operator_request_messages"
  FOR EACH ROW EXECUTE FUNCTION operator_request_messages_guard();