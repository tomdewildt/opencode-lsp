import path from "node:path";

import type { LspServerDefinition } from "../types.ts";

const RUFF_EXTENSIONS = [".py", ".pyi"];
const RUFF_WORKSPACE_FILES = ["ruff.toml", ".ruff.toml"];
const RUFF_PYPROJECT_SECTION = /^\[tool\.ruff[\].]/m;

export const ruff: LspServerDefinition = {
  id: "ruff",
  extensions: RUFF_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findMatchingDirectory(path.dirname(file), async (directory) => {
      const markerResults = await Promise.all([
        ...RUFF_WORKSPACE_FILES.map((marker) => workspaceFinder.hasMarkerFile(directory, marker)),
        workspaceFinder.hasMarkerFileMatching(directory, "pyproject.toml", RUFF_PYPROJECT_SECTION),
      ]);
      return markerResults.includes(true);
    }),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("ruff", workspaceDirectory, ["server"]),
};
