import { defineModuleRuntime } from "@ekklesia/module-sdk";
import { MODULE_VERSION } from "../version.js";
import { registerRoutes } from "./routes.js";

export default defineModuleRuntime({
  database: { abi: 1 },
  id: "calendar",
  version: MODULE_VERSION,
  register({ http }) {
    registerRoutes(http);
  },
});
