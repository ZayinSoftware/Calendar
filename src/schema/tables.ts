import { createModuleTable } from "@ekklesia/module-database/drizzle";
import { text, uuid } from "drizzle-orm/pg-core";

const moduleTable = createModuleTable("calendar");

export const records = moduleTable("records", {
  id: uuid("id").primaryKey(),
  value: text("value").notNull(),
});
