import { moduleDrizzleSchemaMetadata } from "@ekklesia/module-database/drizzle";
import { eventDates, eventDrafts, eventParts, events } from "./tables.js";

// The schema entrypoint Core loads: plain ownership and foreign-key metadata, and nothing else.
// The Drizzle table objects stay in `./tables.ts`, where this module's own code imports them.
export default moduleDrizzleSchemaMetadata("calendar", {
  events,
  eventParts,
  eventDates,
  eventDrafts,
});
