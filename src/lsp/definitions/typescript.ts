import path from "node:path";

import type { LspServerDefinition } from "../types.ts";

const TYPESCRIPT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];
const TYPESCRIPT_WORKSPACE_FILES = ["package-lock.json", "bun.lockb", "bun.lock", "pnpm-lock.yaml", "yarn.lock"];

export const typescript: LspServerDefinition = {
  id: "typescript",
  extensions: TYPESCRIPT_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findWorkspaceDirectoryForFile(file, TYPESCRIPT_WORKSPACE_FILES),
  async findLaunchConfig(workspaceDirectory, binaryFinder) {
    const manifest = await binaryFinder.findNodeModule(workspaceDirectory, path.join("typescript", "package.json"));

    // TypeScript 7 is the native compiler: it ships its own language server and no tsserver.js.
    const packageJson: unknown = manifest ? await Bun.file(manifest).json() : undefined;
    const version =
      typeof packageJson === "object" && packageJson !== null && "version" in packageJson
        ? packageJson.version
        : undefined;
    if (manifest && typeof version === "string" && Number.parseInt(version, 10) >= 7) {
      const tsc = path.join(path.dirname(manifest), "bin", "tsc");
      return { status: "ok", process: { command: [tsc, "--lsp", "--stdio"] }, protocol: {} };
    }

    const tsserver = manifest && path.join(path.dirname(manifest), "lib", "tsserver.js");
    if (!tsserver || !(await Bun.file(tsserver).exists())) {
      return { status: "unavailable", reason: "typescript not installed in project" };
    }

    return binaryFinder.findLaunchConfig("typescript-language-server", workspaceDirectory, ["--stdio"], {
      initializationOptions: { tsserver: { path: tsserver } },
    });
  },
};
