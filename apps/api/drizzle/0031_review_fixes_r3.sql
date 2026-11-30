-- Round-3 review fixes. A change request can be CLOSED by the system (no decider, a note) when
-- the subscription it was asked for ends, restarts or is ending; the checks compare the status as
-- text because the value is added in this same migration. An index for activation dates per
-- account (readiness). The patient list of an offboarding export moves into the database, so
-- the clean-up of the export directory can never separate it from the file.
ALTER TYPE "public"."subscription_change_status" ADD VALUE 'CLOSED';--> statement-breakpoint
CREATE TABLE "facility_offboarding_export_patients" (
	"offboarding_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	CONSTRAINT "facility_offboarding_export_patients_offboarding_id_patient_id_pk" PRIMARY KEY("offboarding_id","patient_id")
);
--> statement-breakpoint
ALTER TABLE "subscription_change_requests" DROP CONSTRAINT "subscription_change_requests_decision_ck";--> statement-breakpoint
ALTER TABLE "subscription_change_requests" DROP CONSTRAINT "subscription_change_requests_declined_ck";--> statement-breakpoint
ALTER TABLE "facility_offboarding_export_patients" ADD CONSTRAINT "facility_offboarding_export_patients_offboarding_id_facility_offboardings_id_fk" FOREIGN KEY ("offboarding_id") REFERENCES "public"."facility_offboardings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_offboarding_export_patients" ADD CONSTRAINT "facility_offboarding_export_patients_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "one_time_tokens_user_purpose_idx" ON "one_time_tokens" USING btree ("user_id","purpose");--> statement-breakpoint
ALTER TABLE "subscription_change_requests" ADD CONSTRAINT "subscription_change_requests_decision_ck" CHECK (("subscription_change_requests"."status" = 'PENDING') = ("subscription_change_requests"."decided_at" IS NULL) AND ("subscription_change_requests"."decided_by_id" IS NULL OR "subscription_change_requests"."decided_at" IS NOT NULL) AND ("subscription_change_requests"."decided_at" IS NULL OR "subscription_change_requests"."decided_by_id" IS NOT NULL OR "subscription_change_requests"."status"::text = 'CLOSED') AND ("subscription_change_requests"."decided_at" IS NOT NULL OR "subscription_change_requests"."decision_note" IS NULL));--> statement-breakpoint
ALTER TABLE "subscription_change_requests" ADD CONSTRAINT "subscription_change_requests_declined_ck" CHECK ("subscription_change_requests"."status"::text NOT IN ('DECLINED', 'CLOSED') OR length(trim(coalesce("subscription_change_requests"."decision_note", ''))) > 0);