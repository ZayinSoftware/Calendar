// @vitest-environment happy-dom
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { moduleManifestNavigation, parseModuleManifest } from "@ekklesia/module-sdk";
import { buildModuleUi } from "@ekklesia/module-ui-build";
import {
  type ModuleUiDefinition,
  type ModuleUiHostContext,
  type ModuleUiNavigation,
  type ModuleUiUnmount,
  NO_MODULE_UI_CONTRIBUTIONS,
  parseModuleUiExport,
} from "@ekklesia/module-ui-sdk";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

/**
 * Calendar's browser artifact, built from source here and mounted as a host mounts it. It is never
 * read from a checked-in or leftover file, so this test cannot pass against stale output.
 */

// `happy-dom` replaces the global `URL`, which `node:fs` refuses, so this file works in plain paths.
const moduleDirectory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

let artifactPath: string;
let definition: ModuleUiDefinition;
let unmount: ModuleUiUnmount | undefined;

const manifest = parseModuleManifest(
  JSON.parse(await readFile(path.join(moduleDirectory, "ekklesia.module.json"), "utf8")) as unknown,
);

/** The host's side of navigation: the module asks, and the host moves. */
function hostNavigation(initial: string) {
  const listeners = new Set<() => void>();
  const at = (to: string) => ({
    page: moduleManifestNavigation(manifest)?.pages.find((page) => to === page.path)?.id,
    path: to,
  });
  let location = at(initial);
  const goTo = (to: string): void => {
    location = at(to);
    for (const listener of [...listeners]) {
      listener();
    }
  };
  const navigation: ModuleUiNavigation = {
    link: (to) => ({ href: `/calendar/${to}`, onClick: () => goTo(to) }),
    location: () => location,
    navigate: goTo,
    settings: undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { goTo, navigation };
}

async function mount(options: {
  readonly navigation?: ModuleUiNavigation;
  readonly permissions: readonly string[];
}): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  const context: ModuleUiHostContext = {
    api: {
      request: () => Promise.reject(new Error("Nothing here makes a request yet.")),
    },
    contributions: NO_MODULE_UI_CONTRIBUTIONS,
    display: undefined,
    moduleId: manifest.id,
    ...(options.navigation === undefined ? {} : { navigation: options.navigation }),
    permissions: { has: (permission) => options.permissions.includes(permission) },
    principal: { kind: "anonymous" },
    realtime: { subscribe: () => ({ close: () => undefined }) },
  };
  const result = await definition.mount(container, context);
  unmount = typeof result === "function" ? result : undefined;
  await settle();
  return container;
}

/** Lets React commit and settled promises run. */
async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

beforeAll(async () => {
  const { artifacts } = await buildModuleUi({ moduleDirectory });
  expect(artifacts.map((artifact) => artifact.kind)).toEqual(["ui"]);
  artifactPath = artifacts[0]?.outputFile ?? "";
  definition = parseModuleUiExport(
    (await import(pathToFileURL(artifactPath).href)) as unknown,
    manifest,
  );
});

afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

describe("the built artifact", () => {
  it("is where the manifest says, with everything it needs inside", async () => {
    const artifact = await readFile(artifactPath, "utf8");

    expect(artifactPath).toBe(path.join(moduleDirectory, manifest.entrypoints.ui ?? ""));
    // A top-level import by name would need a host that serves that package.
    expect(artifact).not.toMatch(/^import\s.*from\s*["'][^.]/mu);
    expect(artifact).not.toContain("process.env.NODE_ENV");
    // The host turns a relative path into an address. Calendar never writes one itself.
    expect(artifact).not.toContain("/api/v1/modules");
  });

  it("carries its stylesheet, and uses the shared theme without declaring any of it", () => {
    expect(definition.styles).toContain(".calendar-page");
    expect(definition.styles).toContain(".ek-page-header");
    expect(definition.styles).not.toMatch(/--ekklesia-[a-z0-9-]+\s*:/u);
  });
});

describe("Calendar in the Dashboard", () => {
  it("draws the page its host says is open", async () => {
    const { goTo, navigation } = hostNavigation("");
    const container = await mount({ navigation, permissions: ["calendar.events.read"] });
    const heading = () => container.querySelector("h1")?.textContent;

    expect(heading()).toBe("Month");
    goTo("events");
    await settle();
    expect(heading()).toBe("Events");
    // Calendar never moves the browser itself.
    expect(window.location.pathname).toBe("/");
  });

  it("opens on Month in a host without pages, and leaves nothing behind", async () => {
    const container = await mount({ permissions: ["calendar.events.read"] });
    expect(container.querySelector("h1")?.textContent).toBe("Month");

    await unmount?.();
    unmount = undefined;
    expect(container.textContent).toBe("");
  });

  it("says so when the person has no access", async () => {
    const container = await mount({ permissions: [] });
    expect(container.textContent).toContain("You don't have access to the calendar");
  });
});
