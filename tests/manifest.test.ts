import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  moduleManifestNavigation,
  parseDrizzleMigrationJournal,
  parseModuleManifest,
  parseModuleMigrationPolicy,
} from "@ekklesia/module-sdk";
import { describe, expect, it } from "vitest";
import moduleSchema from "../src/schema/index.js";

/** What Calendar declares to Ekklesia. `identity.test.ts` checks that every file agrees on its id and
 * version. */

const read = (relative: string) => readFile(new URL(`../${relative}`, import.meta.url));

async function readJson(relative: string): Promise<unknown> {
  return JSON.parse((await read(relative)).toString("utf8")) as unknown;
}

const manifest = parseModuleManifest(await readJson("ekklesia.module.json"));

describe("manifest", () => {
  it("declares three permissions, each including the one before", () => {
    const permission = (id: string, implies: readonly string[]) =>
      expect.objectContaining({ baseline: "restricted", id, implies, protection: "internal" });

    expect(manifest.permissions).toEqual([
      permission("calendar.events.read", []),
      permission("calendar.events.write", ["calendar.events.read"]),
      permission("calendar.events.publish", ["calendar.events.write"]),
    ]);
  });

  it("opens on Month and lists Events beside it", () => {
    expect(moduleManifestNavigation(manifest)).toEqual({
      icon: "calendar-days",
      landingIcon: "calendar-days",
      landingLabel: "Month",
      pages: [{ icon: "list-checks", id: "events", label: "Events", path: "events" }],
    });
  });

  it("asks for the church's time zone and nothing else", () => {
    expect(manifest.configuration).toEqual([
      expect.objectContaining({ default: "America/Chicago", key: "timezone", type: "string" }),
    ]);
  });

  it("needs a database, and no storage, other module, or display", () => {
    expect(manifest.database).toEqual({ abi: 1 });
    expect(manifest.storage.buckets).toEqual([]);
    expect(manifest.capabilities).toEqual([]);
    expect(manifest.contributions).toEqual([]);
    expect(manifest.entrypoints.display).toBeUndefined();
  });
});

describe("migrations", () => {
  it("has one policy entry for each generated migration", async () => {
    const journal = parseDrizzleMigrationJournal(await readJson("drizzle/meta/_journal.json"));
    const policy = parseModuleMigrationPolicy(await readJson("drizzle/meta/_ekklesia.json"));

    expect(journal.entries.map((entry) => entry.tag)).toEqual(["0000_initial"]);
    expect(policy.entries).toMatchObject([{ destructive: { mode: "none" }, tag: "0000_initial" }]);
  });

  it("never changes a migration once it is written", async () => {
    const checksum = createHash("sha256")
      .update(await read("drizzle/0000_initial.sql"))
      .digest("hex");

    // A schema change is a new migration, never an edit to this one.
    expect(checksum).toBe("51dbad7d81ff1860c71fd8a7977ac676a7cedd46b603a70ec7c9962e10bed8dc");
  });
});

describe("schema metadata", () => {
  it("names Calendar's tables, with everything belonging to one event", () => {
    const foreignKeys = [{ table: "calendar_events" }];

    expect(moduleSchema.tables).toEqual([
      { foreignKeys, name: "calendar_event_dates" },
      { foreignKeys, name: "calendar_event_drafts" },
      { foreignKeys, name: "calendar_event_parts" },
      { foreignKeys: [], name: "calendar_events" },
    ]);
  });
});
