import type { LspServerDefinition } from "../types.ts";

const OXLINT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".astro", ".svelte"];
const OXLINT_WORKSPACE_FILES = [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts"];

export const oxlint: LspServerDefinition = {
  id: "oxlint",
  extensions: OXLINT_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findMarkerDirectoryForFile(file, OXLINT_WORKSPACE_FILES),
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
