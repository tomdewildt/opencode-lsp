import type { LspServerDefinition } from "../types.ts";

const ANSIBLE_EXTENSIONS = [".yml", ".yaml"];
const ANSIBLE_WORKSPACE_FILES = ["ansible.cfg", "galaxy.yml"];

export const ansible: LspServerDefinition = {
  id: "ansible",
  extensions: ANSIBLE_EXTENSIONS,
  // Every .yml file is a candidate, so the server only starts for files inside a directory with an ansible.cfg or
  // galaxy.yml. Other YAML, like docker-compose files or CI workflows, does not start it.
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findMarkerDirectoryForFile(file, ANSIBLE_WORKSPACE_FILES),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("ansible-language-server", workspaceDirectory, ["--stdio"], {
      languageId: "ansible",
    }),
};
