import type { LspServerDefinition } from "../types.ts";

const PYRIGHT_EXTENSIONS = [".py", ".pyi"];
const PYRIGHT_WORKSPACE_FILES = [
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "requirements.txt",
  "Pipfile",
  "pyrightconfig.json",
];

export const pyright: LspServerDefinition = {
  id: "pyright",
  extensions: PYRIGHT_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findWorkspaceDirectoryForFile(file, PYRIGHT_WORKSPACE_FILES),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("pyright-langserver", workspaceDirectory, ["--stdio"]),
};
