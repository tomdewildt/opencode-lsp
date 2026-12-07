import type { LspServerDefinition } from "../types.ts";

const TFLINT_EXTENSIONS = [".tf", ".tfvars"];
const TFLINT_WORKSPACE_FILES = [".tflint.hcl"];

export const tflint: LspServerDefinition = {
  id: "tflint",
  extensions: TFLINT_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findMarkerDirectoryForFile(file, TFLINT_WORKSPACE_FILES),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("tflint", workspaceDirectory, ["--langserver"]),
};
