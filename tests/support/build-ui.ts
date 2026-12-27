import { buildModuleUi } from "@ekklesia/module-ui-build";
import { moduleDirectory } from "./files.js";

/**
 * Builds Calendar's browser artifact from source once, before any test runs. The tests that mount it
 * run at the same time, so none of them may write it, and none can pass against a leftover one.
 */
export default async function buildUi(): Promise<void> {
  const { artifacts } = await buildModuleUi({ moduleDirectory });
  if (artifacts.map(({ kind }) => kind).join() !== "ui") {
    throw new Error("Calendar has one browser artifact, for the Dashboard.");
  }
}
