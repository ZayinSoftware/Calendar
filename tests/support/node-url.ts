import { URL } from "node:url";

/** `happy-dom` replaces the global `URL`, which `node:fs` refuses. A test that needs both a page and a
 * database imports this before the database. */
globalThis.URL = URL as typeof globalThis.URL;
