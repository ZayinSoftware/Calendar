ALTER TABLE "calendar_events" ADD COLUMN "published_draft" uuid;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN "published_scope" text;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_published_draft_check" CHECK (("calendar_events"."published_draft" is null) = ("calendar_events"."published_scope" is null));--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_published_scope_check" CHECK ("calendar_events"."published_scope" in ('this', 'following', 'all'));