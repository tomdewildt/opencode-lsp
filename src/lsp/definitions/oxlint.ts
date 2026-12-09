import path from "node:path";

import type { LspServerDefinition } from "../types.ts";

const OXLINT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".astro", ".svelte"];
const OXLINT_WORKSPACE_FILES = [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts"];

export const oxlint: LspServerDefinition = {
  id: "oxlint",
  extensions: OXLINT_EXTENSIONS,
  // oxlint runs on its default rules without a config file, so depending on it counts as using it.
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findMatchingDirectory(path.dirname(file), async (directory) => {
      const markerResults = await Promise.all([
        workspaceFinder.hasMarkerFile(directory, OXLINT_WORKSPACE_FILES),
        workspaceFinder.hasPackageJsonDependency(directory, "oxlint"),
      ]);
      return markerResults.includes(true);
    }),
  async findLaunchConfig(workspaceDirectory, binaryFinder) {
    const binary = await binaryFinder.findBinary("oxlint", workspaceDirectory);
    if (binary && (await binaryFinder.isCliFlagSupported(binary, "--lsp"))) {
      return { status: "ok", process: { command: [binary, "--lsp"] }, protocol: {} };
    }

    // Older oxlint releases ship the server as a separate binary.
    const legacyLaunchConfig = await binaryFinder.findLaunchConfig("oxc_language_server", workspaceDirectory);
    return legacyLaunchConfig.status === "ok"
      ? legacyLaunchConfig
      : { status: "unavailable", reason: "oxlint not found" };
  },
};
