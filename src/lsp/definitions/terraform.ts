import type { LspServerDefinition } from "../types.ts";

const TERRAFORM_EXTENSIONS = [".tf", ".tfvars"];
const TERRAFORM_WORKSPACE_FILES = [".terraform.lock.hcl", "terraform.tfstate", "*.tf"];

export const terraform: LspServerDefinition = {
  id: "terraform",
  extensions: TERRAFORM_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findWorkspaceDirectoryForFile(file, TERRAFORM_WORKSPACE_FILES),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("terraform-ls", workspaceDirectory, ["serve"]),
};
