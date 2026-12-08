import type { LspServerDefinition } from "../types.ts";

const TY_EXTENSIONS = [".py", ".pyi"];
const TY_WORKSPACE_FILES = [
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "requirements.txt",
  "Pipfile",
  "pyrightconfig.json",
  "ty.toml",
];

export const ty: LspServerDefinition = {
  id: "ty",
  extensions: TY_EXTENSIONS,
  disabledByDefault: true,
  replacesServerIDs: ["pyright"],
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findWorkspaceDirectoryForFile(file, TY_WORKSPACE_FILES),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("ty", workspaceDirectory, ["server"]),
};
