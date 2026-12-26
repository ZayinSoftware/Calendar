import { defineModuleUi } from "@ekklesia/module-ui-sdk";
import { EKKLESIA_UI_STYLESHEET } from "@ekklesia/ui";
import { createRoot } from "react-dom/client";
import { MODULE_VERSION } from "../version.js";
import { CalendarApp } from "./CalendarApp.js";
import ownStyles from "./styles.css";

/**
 * The compiled UI entrypoint: `pnpm build` bundles this file, and everything it imports, into the one
 * browser artifact the manifest declares as `entrypoints.ui`.
 *
 * `id` and `version` must match the manifest, because a host verifies both before it mounts anything.
 * `styles` is the artifact's whole stylesheet, the shared elements' rules and then Calendar's own; the
 * host installs it in this artifact's isolated root.
 */
export default defineModuleUi({
  id: "calendar",
  version: MODULE_VERSION,
  styles: `${EKKLESIA_UI_STYLESHEET}\n${ownStyles}`,
  mount(container, context) {
    const root = createRoot(container);
    root.render(<CalendarApp context={context} />);
    return () => root.unmount();
  },
});
