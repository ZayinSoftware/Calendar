import { randomUUID } from "node:crypto";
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
import pg from "pg";

/**
 * A real PostgreSQL for this module's tests, empty except for this module's own migrations.
 *
 * `executor` speaks the Module Database ABI v1 as Core's does: every parameter and every value travels
 * as PostgreSQL's text, so dates, times, and JSON arrive as text and Drizzle decodes them.
 */
export interface TestDatabase {
  readonly executor: ModuleDatabaseExecutor;
  /** Runs SQL outside the module, to arrange or look at rows. */
  readonly sql: (text: string, values?: readonly unknown[]) => Promise<Record<string, unknown>[]>;
  readonly close: () => Promise<void>;
}

interface Result {
  readonly affected: number;
  readonly fields: readonly { readonly name: string; readonly dataTypeID: number }[];
  readonly rows: readonly unknown[];
}

type Query = (request: ModuleDatabaseQuery, values: readonly (string | null)[]) => Promise<Result>;
type InTransaction = <T>(callback: (query: Query) => Promise<T>) => Promise<T>;

const asText = (value: unknown): string => String(value);
/** `int8`, `json`, `jsonb`, `date`, `timestamp`, and `timestamptz`, which Core hands over as text. */
const TEXT_RESULTS = [20, 114, 3802, 1082, 1114, 1184];
const TEXT_PARAMETERS = [16, 20, 21, 23, 25, 114, 700, 701, 1082, 1083, 1114, 1184, 2950, 3802];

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

async function run(query: Query, request: ModuleDatabaseQuery) {
  const values = (request.values ?? []).map(parameterText);
  try {
    const { affected, fields, rows } = await query(request, values);
    return {
      command: request.text.trimStart().split(/\s/u, 1)[0]?.toUpperCase() ?? "",
      fields: fields.map((field) => ({ name: field.name, typeOid: field.dataTypeID })),
      rowCount: rows.length === 0 ? affected : rows.length,
      rows,
    };
  } catch (error) {
    const sqlState = (error as { code?: unknown }).code;
    throw new ModuleDatabaseError(
      "MODULE_DATABASE_QUERY_FAILED",
      typeof sqlState === "string" ? { sqlState } : undefined,
    );
  }
}

const executorOver = (query: Query, inTransaction: InTransaction) =>
  Object.freeze({
    abiVersion: 1 as const,
    query: (request: ModuleDatabaseQuery) => run(query, request),
    transaction: <T>(callback: (transaction: ModuleDatabaseTransaction) => Promise<T> | T) =>
      inTransaction(async (within) =>
        callback(
          Object.freeze({
            abiVersion: 1 as const,
            query: (request: ModuleDatabaseQuery) => run(within, request),
            savepoint: () => {
              throw new Error("Calendar opens no savepoints.");
            },
          }) as unknown as ModuleDatabaseTransaction,
        ),
      ),
  }) as unknown as ModuleDatabaseExecutor;

async function migrate(run: (statement: string) => Promise<unknown>): Promise<void> {
  const drizzle = new URL("../../drizzle/", import.meta.url);
  const journal = parseDrizzleMigrationJournal(
    JSON.parse(await readFile(new URL("meta/_journal.json", drizzle), "utf8")),
  );
  for (const { tag } of journal.entries) {
    const text = await readFile(new URL(`${tag}.sql`, drizzle), "utf8");
    for (const statement of text.split("--> statement-breakpoint")) {
      await run(statement);
    }
  }
}

/**
 * PGlite: PostgreSQL compiled to run inside Node, with no server and no Docker. It has one connection,
 * so it runs one transaction at a time. PGlite 0.5 is PostgreSQL 18, which Ekklesia runs; 0.6 is
 * PostgreSQL 19.
 */
export async function openTestDatabase(): Promise<TestDatabase> {
  const database = await PGlite.create();
  await migrate((statement) => database.query(statement));

  const parsers = Object.fromEntries(TEXT_RESULTS.map((type) => [type, asText]));
  const serializers = Object.fromEntries(TEXT_PARAMETERS.map((type) => [type, asText]));
  const queryOn =
    (on: PGlite | Transaction): Query =>
    async ({ rowMode = "object", text }, values) => {
      const { affectedRows, fields, rows } = await on.query(text, [...values], {
        parsers,
        rowMode,
        serializers,
      });
      return { affected: affectedRows ?? 0, fields, rows };
    };

  return {
    close: () => database.close(),
    executor: executorOver(queryOn(database), (callback) =>
      database.transaction((transaction) => callback(queryOn(transaction))),
    ),
    sql: async (text, values = []) =>
      (await database.query<Record<string, unknown>>(text, [...values])).rows,
  };
}

/** A database of its own on a PostgreSQL server, with a connection for everyone who asks at once. */
export async function openServerDatabase(server: string): Promise<TestDatabase> {
  const name = `calendar_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  await admin.query(`create database ${name}`);

  const url = new URL(server);
  url.pathname = name;
  const pool = new pg.Pool({ connectionString: url.href, max: 12 });
  await migrate((statement) => pool.query(statement));

  const types = {
    getTypeParser: ((type: number, format?: "binary" | "text") =>
      TEXT_RESULTS.includes(type)
        ? asText
        : format === "binary"
          ? pg.types.getTypeParser(type, format)
          : pg.types.getTypeParser(type, "text")) as typeof pg.types.getTypeParser,
  };
  const queryOn =
    (on: pg.Pool | pg.PoolClient): Query =>
    async ({ rowMode, text }, values) => {
      const { fields, rowCount, rows } = await on.query({
        text,
        types,
        values: [...values],
        ...(rowMode === "array" ? { rowMode } : {}),
      } as pg.QueryConfig);
      return { affected: rowCount ?? 0, fields, rows };
    };

  return {
    close: async () => {
      await pool.end();
      await admin.query(`drop database ${name}`);
      await admin.end();
    },
    executor: executorOver(queryOn(pool), async (callback) => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await callback(queryOn(client));
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    }),
    sql: async (text, values = []) => (await pool.query(text, [...values])).rows,
  };
}
