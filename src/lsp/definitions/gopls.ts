import type { LspServerDefinition } from "../types.ts";

const GOPLS_EXTENSIONS = [".go"];
const GOPLS_WORKSPACE_FILES = ["go.work", "go.mod", "go.sum"];

export const gopls: LspServerDefinition = {
  id: "gopls",
  extensions: GOPLS_EXTENSIONS,
  // A go.work further up wins over the nearest go.mod: it joins several modules into one workspace.
  findWorkspaceDirectory: async (file, workspaceFinder) =>
    (await workspaceFinder.findMarkerDirectoryForFile(file, ["go.work"])) ??
    workspaceFinder.findWorkspaceDirectoryForFile(file, GOPLS_WORKSPACE_FILES),
  // Staticcheck is on by default. gopls runs it a second after a change (`diagnosticsDelay`), which is after the
  // diagnostics wait so the delay is dropped.
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("gopls", workspaceDirectory, [], {
      initializationOptions: { staticcheck: true, diagnosticsDelay: "0s" },
    }),
};
