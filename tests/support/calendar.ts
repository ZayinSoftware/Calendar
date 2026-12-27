import { readFile } from "node:fs/promises";
import type { ModuleDatabaseExecutor } from "@ekklesia/module-database";
import {
  ANONYMOUS_PRINCIPAL,
  createModuleAuthorizationRecorder,
  EMPTY_MODULE_STORAGE,
  type ModuleConfiguration,
  type ModuleRouteDefinitionInput,
  parseModuleManifest,
} from "@ekklesia/module-sdk";
import moduleRuntime from "../../src/server/index.js";
import { moduleFile } from "./files.js";

export type Level = "nobody" | "read" | "write" | "publish";

const manifest = parseModuleManifest(
  JSON.parse(await readFile(moduleFile("ekklesia.module.json"), "utf8")),
);

/** Everything a permission includes, as the manifest declares it and the platform reads it. */
function permissionsOf(level: Level): ReadonlySet<string> {
  const held = new Set<string>();
  const add = (id: string): void => {
    held.add(id);
    for (const permission of manifest.permissions) {
      if (permission.id === id && "implies" in permission) {
        (permission.implies as readonly string[]).forEach(add);
      }
    }
  };
  if (level !== "nobody") {
    add(`calendar.events.${level}`);
  }
  return held;
}

const configuration = (timezone: string): ModuleConfiguration => ({
  get: (key) => (key === "timezone" ? timezone : undefined),
  getBoolean: () => undefined,
  getEnum: () => undefined,
  getInteger: () => undefined,
  getSecret: () => undefined,
  getString: (key) => (key === "timezone" ? timezone : undefined),
  getUrl: () => undefined,
  has: (key) => key === "timezone",
  keys: () => ["timezone"],
});

export interface Answer<T> {
  readonly status: number;
  readonly body: T;
}

export type Ask = <T = Record<string, unknown>>(
  level: Level,
  method: "DELETE" | "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
) => Promise<Answer<T>>;

/**
 * Calendar's routes behind a stand-in for the platform's gate: it finds the route, checks the route's
 * declared permission and body size, and only then calls the handler.
 */
export async function openCalendar(
  database: ModuleDatabaseExecutor,
  timezone = "America/Chicago",
): Promise<{ readonly ask: Ask; readonly routes: readonly ModuleRouteDefinitionInput[] }> {
  const routes: ModuleRouteDefinitionInput[] = [];
  const config = configuration(timezone);
  await moduleRuntime.register?.({
    capabilities: { provide: () => undefined, resolve: () => undefined },
    config,
    http: { route: (definition) => void routes.push(definition) },
    moduleId: "calendar",
    realtime: { channel: () => undefined },
  });

  const ask: Ask = async (level, method, path, body) => {
    const url = new URL(path, "http://localhost/");
    const segments = url.pathname.split("/");
    const route = routes.find((candidate) => {
      const pattern = candidate.path.split("/");
      return (
        candidate.method === method &&
        pattern.length === segments.length &&
        pattern.every((part, index) => part.startsWith(":") || part === segments[index])
      );
    });
    if (route === undefined) {
      throw new Error(`No route for ${method} ${path}`);
    }
    if (!permissionsOf(level).has(route.permission)) {
      return { body: {} as never, status: 403 };
    }
    const text = body === undefined ? undefined : JSON.stringify(body);
    if (Buffer.byteLength(text ?? "") > route.maxBodyBytes) {
      return { body: {} as never, status: 413 };
    }
    const response = await route.handler(
      new Request(url, { method, ...(text === undefined ? {} : { body: text }) }),
      {
        authorization: createModuleAuthorizationRecorder({}).authorization,
        config,
        moduleId: "calendar",
        params: Object.fromEntries(
          route.path
            .split("/")
            .flatMap((part, index) =>
              part.startsWith(":") ? [[part.slice(1), segments[index] ?? ""]] : [],
            ),
        ),
        principal: ANONYMOUS_PRINCIPAL,
        realtime: { publish: () => undefined },
        services: { database },
        storage: EMPTY_MODULE_STORAGE,
      },
    );
    return { body: (await response.json()) as never, status: response.status };
  };
  return { ask, routes };
}
