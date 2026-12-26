CREATE TABLE "calendar_event_dates" (
	"event_id" uuid NOT NULL,
	"original_date" date NOT NULL,
	"date" date,
	"all_day" boolean,
	"start_time" time(0),
	"minutes" integer,
	"name" text,
	"place" text,
	"visibility" text,
	"details" text,
	"cancelled" boolean,
	"deleted_in" integer,
	CONSTRAINT "calendar_event_dates_pk" PRIMARY KEY("event_id","original_date"),
	CONSTRAINT "calendar_event_dates_time_check" CHECK (case when "calendar_event_dates"."all_day" is null then "calendar_event_dates"."start_time" is null and "calendar_event_dates"."minutes" is null when "calendar_event_dates"."all_day" then "calendar_event_dates"."start_time" is null and "calendar_event_dates"."minutes" is not null and "calendar_event_dates"."minutes" > 0 and "calendar_event_dates"."minutes" % 1440 = 0 else "calendar_event_dates"."start_time" is not null and "calendar_event_dates"."minutes" is not null and "calendar_event_dates"."minutes" between 0 and 1439 end),
	CONSTRAINT "calendar_event_dates_name_check" CHECK (length(btrim("calendar_event_dates"."name")) > 0),
	CONSTRAINT "calendar_event_dates_visibility_check" CHECK ("calendar_event_dates"."visibility" in ('public', 'internal'))
);
--> statement-breakpoint
CREATE TABLE "calendar_event_drafts" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"version" uuid NOT NULL,
	"from_date" date,
	"from_revision" integer,
	"changes" jsonb NOT NULL,
	"ready" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_drafts_from_check" CHECK (("calendar_event_drafts"."from_date" is null) = ("calendar_event_drafts"."from_revision" is null)),
	CONSTRAINT "calendar_event_drafts_changes_check" CHECK (jsonb_typeof("calendar_event_drafts"."changes") = 'object')
);
--> statement-breakpoint
CREATE TABLE "calendar_event_parts" (
	"event_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"last_date" date,
	"rule" text,
	"all_day" boolean NOT NULL,
	"start_time" time(0),
	"minutes" integer NOT NULL,
	"name" text NOT NULL,
	"place" text NOT NULL,
	"visibility" text NOT NULL,
	"details" text NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"deleted_in" integer,
	CONSTRAINT "calendar_event_parts_key" UNIQUE NULLS NOT DISTINCT("event_id","start_date","deleted_in"),
	CONSTRAINT "calendar_event_parts_dates_check" CHECK ("calendar_event_parts"."last_date" >= "calendar_event_parts"."start_date"),
	CONSTRAINT "calendar_event_parts_rule_check" CHECK ("calendar_event_parts"."rule" is not null or ("calendar_event_parts"."last_date" is not null and "calendar_event_parts"."last_date" = "calendar_event_parts"."start_date")),
	CONSTRAINT "calendar_event_parts_time_check" CHECK (case when "calendar_event_parts"."all_day" then "calendar_event_parts"."start_time" is null and "calendar_event_parts"."minutes" > 0 and "calendar_event_parts"."minutes" % 1440 = 0 else "calendar_event_parts"."start_time" is not null and "calendar_event_parts"."minutes" between 0 and 1439 end),
	CONSTRAINT "calendar_event_parts_name_check" CHECK (length(btrim("calendar_event_parts"."name")) > 0),
	CONSTRAINT "calendar_event_parts_visibility_check" CHECK ("calendar_event_parts"."visibility" in ('public', 'internal'))
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"first_day" date,
	"last_day" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "calendar_events_state_check" CHECK ("calendar_events"."state" in ('draft', 'published', 'deleted')),
	CONSTRAINT "calendar_events_revision_check" CHECK ("calendar_events"."revision" > 0),
	CONSTRAINT "calendar_events_published_check" CHECK ("calendar_events"."state" <> 'published' or ("calendar_events"."published_at" is not null and "calendar_events"."first_day" is not null)),
	CONSTRAINT "calendar_events_draft_check" CHECK ("calendar_events"."state" <> 'draft' or "calendar_events"."published_at" is null),
	CONSTRAINT "calendar_events_deleted_check" CHECK (("calendar_events"."state" = 'deleted') = ("calendar_events"."deleted_at" is not null)),
	CONSTRAINT "calendar_events_days_check" CHECK ("calendar_events"."last_day" >= "calendar_events"."first_day")
);
--> statement-breakpoint
ALTER TABLE "calendar_event_dates" ADD CONSTRAINT "calendar_event_dates_event_id_calendar_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."calendar_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_drafts" ADD CONSTRAINT "calendar_event_drafts_event_id_calendar_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."calendar_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_parts" ADD CONSTRAINT "calendar_event_parts_event_id_calendar_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."calendar_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_events_days_idx" ON "calendar_events" USING btree ("state","last_day","first_day");