import { readFile } from "node:fs/promises";
import {
  ModuleDatabaseError,
  type ModuleDatabaseExecutor,
  type ModuleDatabaseParameter,
  type ModuleDatabaseQuery,
  type ModuleDatabaseTransaction,
} from "@ekklesia/module-database";
import { parseDrizzleMigrationJournal } from "@ekklesia/module-sdk";
import { PGlite, type Transaction } from "@electric-sql/pglite";

/**
 * A real PostgreSQL for this module's tests: PGlite, PostgreSQL compiled to run inside Node, with no
 * server and no Docker. Each database is empty, in memory, and has this module's own migrations. PGlite
 * 0.5 is PostgreSQL 18, which Ekklesia runs; 0.6 is PostgreSQL 19.
 *
 * `executor` speaks the Module Database ABI v1 as Core's does: every parameter and every value travels
 * as PostgreSQL's text, so dates, times, and JSON arrive as text and Drizzle decodes them. It runs one
 * transaction at a time. Two people saving at once is proven against a running Ekklesia instead.
 */
export interface TestDatabase {
  readonly executor: ModuleDatabaseExecutor;
  /** Runs SQL outside the module, to arrange or look at rows. */
  readonly sql: (text: string, values?: readonly unknown[]) => Promise<Record<string, unknown>[]>;
  readonly close: () => Promise<void>;
}

const asText = (value: unknown): string => String(value);
/** `int8`, `json`, `jsonb`, `date`, `timestamp`, and `timestamptz`, which Core hands over as text. */
const TEXT_RESULTS = [20, 114, 3802, 1082, 1114, 1184];
const TEXT_PARAMETERS = [16, 20, 21, 23, 25, 114, 700, 701, 1082, 1083, 1114, 1184, 2950, 3802];
const parsers = Object.fromEntries(TEXT_RESULTS.map((type) => [type, asText]));
const serializers = Object.fromEntries(TEXT_PARAMETERS.map((type) => [type, asText]));

function parameterText(value: ModuleDatabaseParameter): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value === "object") {
    // Core refuses a Date or a plain object, and so does this. Arrays and bytes are part of the ABI,
    // but Calendar uses neither.
    throw new ModuleDatabaseError("MODULE_DATABASE_PARAMETER_INVALID");
  }
  return String(value);
}

async function run(on: PGlite | Transaction, request: ModuleDatabaseQuery) {
  const rowMode = request.rowMode ?? "object";
  try {
    const result = await on.query<Record<string, never>>(
      request.text,
      (request.values ?? []).map(parameterText),
      { parsers, rowMode, serializers },
    );
    return {
      command: request.text.trimStart().split(/\s/u, 1)[0]?.toUpperCase() ?? "",
      fields: result.fields.map((field) => ({ name: field.name, typeOid: field.dataTypeID })),
      rowCount: result.rows.length === 0 ? (result.affectedRows ?? 0) : result.rows.length,
      rows: result.rows,
    };
  } catch (error) {
    const sqlState = (error as { code?: unknown }).code;
    throw new ModuleDatabaseError(
      "MODULE_DATABASE_QUERY_FAILED",
      typeof sqlState === "string" ? { sqlState } : undefined,
    );
  }
}

export async function openTestDatabase(): Promise<TestDatabase> {
  const database = await PGlite.create();
  const drizzle = new URL("../../drizzle/", import.meta.url);
  const journal = parseDrizzleMigrationJournal(
    JSON.parse(await readFile(new URL("meta/_journal.json", drizzle), "utf8")),
  );
  for (const { tag } of journal.entries) {
    const text = await readFile(new URL(`${tag}.sql`, drizzle), "utf8");
    for (const statement of text.split("--> statement-breakpoint")) {
      await database.query(statement);
    }
  }

  const executor = Object.freeze({
    abiVersion: 1 as const,
    query: (request: ModuleDatabaseQuery) => run(database, request),
    transaction: <T>(callback: (transaction: ModuleDatabaseTransaction) => Promise<T> | T) =>
      database.transaction(async (transaction) =>
        callback(
          Object.freeze({
            abiVersion: 1 as const,
            query: (request: ModuleDatabaseQuery) => run(transaction, request),
            savepoint: () => {
              throw new Error("Calendar opens no savepoints.");
            },
          }) as unknown as ModuleDatabaseTransaction,
        ),
      ),
  }) as unknown as ModuleDatabaseExecutor;

  return {
    close: () => database.close(),
    executor,
    sql: async (text, values = []) =>
      (await database.query<Record<string, unknown>>(text, [...values])).rows,
  };
}
