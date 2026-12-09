import path from "node:path";

import type { LspServerDefinition } from "../types.ts";

const RUFF_EXTENSIONS = [".py", ".pyi"];
const RUFF_WORKSPACE_FILES = ["ruff.toml", ".ruff.toml"];
// Matches a [tool.ruff] section as well as ruff in any dependency list: ruff runs on its default rules without one.
const RUFF_PYPROJECT_MENTION = /\bruff\b/;

export const ruff: LspServerDefinition = {
  id: "ruff",
  extensions: RUFF_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findMatchingDirectory(path.dirname(file), async (directory) => {
      const markerResults = await Promise.all([
        workspaceFinder.hasMarkerFile(directory, RUFF_WORKSPACE_FILES),
        workspaceFinder.hasMarkerFileMatching(directory, "pyproject.toml", RUFF_PYPROJECT_MENTION),
      ]);
      return markerResults.includes(true);
    }),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("ruff", workspaceDirectory, ["server"]),
};
