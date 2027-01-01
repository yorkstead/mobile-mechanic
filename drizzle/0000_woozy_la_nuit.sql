CREATE TYPE "public"."audit_actor_type" AS ENUM('mechanic', 'customer_token', 'webhook', 'system');--> statement-breakpoint
CREATE TYPE "public"."theme_mode" AS ENUM('layered', 'full');--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"actor_type" "audit_actor_type" NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"request_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"business_name" text NOT NULL,
	"app_name" text DEFAULT 'Mobile Mechanic OS' NOT NULL,
	"badge_label" text DEFAULT 'MOBILE MECHANIC' NOT NULL,
	"phone" text,
	"email" text,
	"service_area_text" text,
	"timezone" text DEFAULT 'America/Denver' NOT NULL,
	"theme_mode" "theme_mode" DEFAULT 'layered' NOT NULL,
	"brand_primary" text,
	"brand_accent" text,
	"logo_url" text,
	"default_labor_rate_cents" integer DEFAULT 12500 NOT NULL,
	"default_labor_cost_rate_cents" integer DEFAULT 4500 NOT NULL,
	"default_diagnostic_fee_cents" integer DEFAULT 9500 NOT NULL,
	"credit_diagnostic_toward_repair" boolean DEFAULT true NOT NULL,
	"default_travel_fee_cents" integer DEFAULT 0 NOT NULL,
	"travel_cost_per_job_cents" integer DEFAULT 0 NOT NULL,
	"default_tax_rate_bps" integer DEFAULT 0 NOT NULL,
	"tax_parts_enabled" boolean DEFAULT true NOT NULL,
	"tax_labor_enabled" boolean DEFAULT false NOT NULL,
	"slot_interval_minutes" integer DEFAULT 30 NOT NULL,
	"buffer_minutes" integer DEFAULT 30 NOT NULL,
	"booking_horizon_days" integer DEFAULT 30 NOT NULL,
	"min_notice_hours" integer DEFAULT 12 NOT NULL,
	"is_default_tenant" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_labor_rate_non_negative" CHECK ("tenants"."default_labor_rate_cents" >= 0),
	CONSTRAINT "tenants_labor_cost_rate_non_negative" CHECK ("tenants"."default_labor_cost_rate_cents" >= 0),
	CONSTRAINT "tenants_diagnostic_fee_non_negative" CHECK ("tenants"."default_diagnostic_fee_cents" >= 0),
	CONSTRAINT "tenants_travel_fee_non_negative" CHECK ("tenants"."default_travel_fee_cents" >= 0),
	CONSTRAINT "tenants_travel_cost_non_negative" CHECK ("tenants"."travel_cost_per_job_cents" >= 0),
	CONSTRAINT "tenants_tax_rate_bps_bounds" CHECK ("tenants"."default_tax_rate_bps" >= 0 AND "tenants"."default_tax_rate_bps" <= 10000),
	CONSTRAINT "tenants_slot_interval_positive" CHECK ("tenants"."slot_interval_minutes" > 0),
	CONSTRAINT "tenants_buffer_minutes_non_negative" CHECK ("tenants"."buffer_minutes" >= 0),
	CONSTRAINT "tenants_booking_horizon_positive" CHECK ("tenants"."booking_horizon_days" > 0),
	CONSTRAINT "tenants_min_notice_non_negative" CHECK ("tenants"."min_notice_hours" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_tenant_entity_idx" ON "audit_events" USING btree ("tenant_id","entity_type","entity_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_events_tenant_occurred_idx" ON "audit_events" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tenants_slug_unique" ON "tenants" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "tenants_single_default_unique" ON "tenants" USING btree ("is_default_tenant") WHERE "tenants"."is_default_tenant" = true;