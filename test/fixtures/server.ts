import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { LspServerDefinition } from "../../src/lsp/types.ts";

const FAKE_SERVER_BINARIES = [
  "ansible-language-server",
  "cargo-clippy",
  "clojure-lsp",
  "gopls",
  "pyright-langserver",
  "ruff",
  "rust-analyzer",
  "terraform-ls",
  "tflint",
  "ty",
  "typescript-language-server",
  "vscode-eslint-language-server",
];

// The script is started as its own process. Importing a value from it would start it inside the test process.
export const FAKE_SERVER_SCRIPT = path.join(import.meta.dir, "scripts", "run-server.ts");

export const FAKE_SERVER_DEFINITIONS: readonly LspServerDefinition[] = [
  {
    id: "pyright",
    extensions: [".py"],
    findWorkspaceDirectory: async () => "/project",
    findLaunchConfig: async () => ({
      status: "ok",
      process: { command: ["pyright-langserver", "--stdio"] },
      protocol: {
        initializationOptions: { mode: "default" },
        workspaceConfiguration: { python: { pythonPath: "/venv" } },
      },
    }),
  },
  {
    id: "ty",
    extensions: [".py"],
    disabledByDefault: true,
    replacesServerIDs: ["pyright"],
    findWorkspaceDirectory: async () => "/project",
    findLaunchConfig: async () => ({ status: "ok", process: { command: ["ty", "server"] }, protocol: {} }),
  },
  {
    id: "rust",
    extensions: [".rs"],
    findWorkspaceDirectory: async () => "/project",
    findLaunchConfig: async () => ({ status: "unavailable", reason: "rust-analyzer not found" }),
  },
];

export async function writeFakeServerBinDirectory(parentDirectory: string): Promise<string> {
  const directory = path.join(parentDirectory, "fake-bin");
  await mkdir(directory);
  for (const binary of FAKE_SERVER_BINARIES) {
    await writeFile(path.join(directory, binary), "#!/bin/sh\n", { mode: 0o755 });
  }
  // oxlint is detected by `--lsp` in its help output.
  await writeFile(path.join(directory, "oxlint"), "#!/bin/sh\necho --lsp\n", { mode: 0o755 });
  return directory;
}
