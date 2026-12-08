import type { LspServerDefinition } from "../types.ts";

const CLOJURE_LSP_EXTENSIONS = [".clj", ".cljs", ".cljc", ".edn"];
const CLOJURE_LSP_WORKSPACE_FILES = ["deps.edn", "project.clj", "shadow-cljs.edn", "bb.edn", "build.boot"];

export const clojureLsp: LspServerDefinition = {
  id: "clojure-lsp",
  extensions: CLOJURE_LSP_EXTENSIONS,
  findWorkspaceDirectory: (file, workspaceFinder) =>
    workspaceFinder.findWorkspaceDirectoryForFile(file, CLOJURE_LSP_WORKSPACE_FILES),
  findLaunchConfig: (workspaceDirectory, binaryFinder) =>
    binaryFinder.findLaunchConfig("clojure-lsp", workspaceDirectory, ["listen"]),
};
