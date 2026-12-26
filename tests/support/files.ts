import path from "node:path";
import { fileURLToPath } from "node:url";

/** In plain paths: in a browser environment Vite turns `new URL(…, import.meta.url)` into an address. */
export const moduleDirectory = path.resolve(fileURLToPath(import.meta.url), "../../..");
export const moduleFile = (name: string): string => path.join(moduleDirectory, name);
