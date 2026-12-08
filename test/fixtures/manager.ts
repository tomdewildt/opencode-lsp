import type { Diagnostic } from "vscode-languageserver-protocol";

import type { LegacyLspManager } from "../../src/lsp/legacy.ts";
import { LspManager } from "../../src/lsp/manager.ts";
import { LspServerRegistry } from "../../src/lsp/registry.ts";
import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { parseOptions } from "../../src/options.ts";
import { FakeLspClientStarter } from "./client.ts";
import { writeFakeProject } from "./project.ts";
import { buildFakeServerDefinition } from "./server.ts";

const FAKE_MANAGERS: LspManager[] = [];

export class FakeLspManager implements Pick<
  LegacyLspManager,
  "getDiagnostics" | "getDiagnosticsForFile" | "syncFileToServers"
> {
  diagnosticsByFile = new Map<string, Diagnostic[]>();
  diagnosticsAfterSync = new Map<string, Diagnostic[]>();

  getDiagnostics() {
    return new Map(this.diagnosticsByFile);
  }

  getDiagnosticsForFile(file: string) {
    return this.diagnosticsByFile.get(file) ?? [];
  }

  async syncFileToServers(): ReturnType<LegacyLspManager["syncFileToServers"]> {
    this.diagnosticsByFile = new Map(this.diagnosticsAfterSync);
    return { clients: [], unavailableServers: [], failures: [] };
  }
}

// Each package with a package.json is its own workspace.
export async function buildFakeManager(serverIDs: string[] = ["alpha"]) {
  const projectDirectory = await writeFakeProject({
    "main.ts": "",
    "packages/web/package.json": "{}",
    "packages/web/app.ts": "",
    "packages/api/package.json": "{}",
    "packages/api/app.ts": "",
  });
  const definitions = serverIDs.map((id) =>
    buildFakeServerDefinition(id, (file, finder) => finder.findWorkspaceDirectoryForFile(file, ["package.json"])),
  );
  const starter = new FakeLspClientStarter();
  const manager = new LspManager(
    0,
    new LspServerRegistry(definitions, parseOptions({})),
    new LspWorkspaceFinder(projectDirectory),
    starter.startClient,
  );
  FAKE_MANAGERS.push(manager);
  return { manager, starter, projectDirectory };
}

export async function disposeFakeManagers(): Promise<void> {
  await Promise.all(FAKE_MANAGERS.splice(0).map((manager) => manager.dispose()));
}
