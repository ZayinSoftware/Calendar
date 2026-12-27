import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { moduleManifestNavigation, parseModuleManifest } from "@ekklesia/module-sdk";
import {
  type ModuleUiApiClient,
  type ModuleUiHostContext,
  type ModuleUiNavigation,
  type ModuleUiUnmount,
  NO_MODULE_UI_CONTRIBUTIONS,
  parseModuleUiExport,
} from "@ekklesia/module-ui-sdk";
import { vi } from "vitest";
import { moduleFile } from "./files.js";

/** Calendar's browser artifact, which `build-ui.ts` has just built, mounted as a host mounts it. */

export const manifest = parseModuleManifest(
  JSON.parse(await readFile(moduleFile("ekklesia.module.json"), "utf8")) as unknown,
);

export const artifactPath = moduleFile(manifest.entrypoints.ui ?? "");
export const definition = parseModuleUiExport(
  (await import(pathToFileURL(artifactPath).href)) as unknown,
  manifest,
);

/** The host's side of navigation: the module asks, and the host moves. */
export function hostNavigation(initial: string) {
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
    link: (to) => ({
      href: `/calendar/${to}`,
      onClick: (event) => {
        event.preventDefault();
        goTo(to);
      },
    }),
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

/** happy-dom lays nothing out, so a test says how wide the page is. */
export function setWidth(pixels: number): void {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(pixels);
}

export interface MountOptions {
  readonly navigation?: ModuleUiNavigation;
  readonly permissions: readonly string[];
  readonly request: ModuleUiApiClient["request"];
}

let unmount: ModuleUiUnmount | undefined;

export async function mountCalendar(options: MountOptions): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  const context: ModuleUiHostContext = {
    api: { request: options.request },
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

/** Leaves the module, as going to another one does. */
export async function leaveCalendar(): Promise<void> {
  await unmount?.();
  unmount = undefined;
}

/** Leaves it, and clears away everything a test did to the page. */
export async function closeCalendar(): Promise<void> {
  await leaveCalendar();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.restoreAllMocks();
}

/** Lets React commit and settled promises run. */
export async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const nameOf = (element: Element): string =>
  element.getAttribute("aria-label") ?? element.textContent ?? "";

/** The first button, link, or menu item by its name. */
export function button(container: Element, name: RegExp): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>("button, a")].find((one) =>
    name.test(nameOf(one)),
  );
  if (found === undefined) {
    throw new Error(`No button ${name}`);
  }
  return found;
}

export async function press(container: Element, name: RegExp): Promise<void> {
  button(container, name).click();
  await settle();
}
