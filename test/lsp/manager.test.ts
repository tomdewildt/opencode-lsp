import { afterEach, describe, expect, it } from "bun:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { LspManager } from "../../src/lsp/manager.ts";
import { LspServerRegistry } from "../../src/lsp/registry.ts";
import type { LspServerDefinition } from "../../src/lsp/types.ts";
import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { parseOptions } from "../../src/options.ts";
import { FakeLspClientStarter } from "../fixtures/client.ts";
import { buildFakeDiagnostic } from "../fixtures/diagnostics.ts";
import { writeFakeProject } from "../fixtures/project.ts";

const MANAGERS: LspManager[] = [];

// Each package with a package.json is its own workspace.
function buildFakeDefinition(id: string): LspServerDefinition {
  return {
    id,
    extensions: [".ts"],
    findWorkspaceDirectory: (file, finder) => finder.findWorkspaceDirectoryForFile(file, ["package.json"]),
    findLaunchConfig: async () => ({ status: "unavailable", reason: "not used" }),
  };
}

async function buildManager(serverIDs: string[] = ["alpha"]) {
  const projectDirectory = await writeFakeProject({
    "main.ts": "",
    "packages/web/package.json": "{}",
    "packages/web/app.ts": "",
    "packages/api/package.json": "{}",
    "packages/api/app.ts": "",
  });
  const starter = new FakeLspClientStarter();
  const manager = new LspManager(
    0,
    new LspServerRegistry(serverIDs.map(buildFakeDefinition), parseOptions({})),
    new LspWorkspaceFinder(projectDirectory),
    starter.startClient,
  );
  MANAGERS.push(manager);
  return { manager, starter, projectDirectory };
}

describe("LspManager", () => {
  afterEach(async () => {
    await Promise.all(MANAGERS.splice(0).map((manager) => manager.dispose()));
  });

  it("starts one server per definition and workspace", async () => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildManager(["alpha", "beta"]);
    const file = path.join(projectDirectory, "packages/web/app.ts");

    // Act
    const [firstServers, secondServers] = await Promise.all([
      manager.startServersForFile(file),
      manager.startServersForFile(file),
    ]);

    // Assert
    expect(starter.startedServerIDs.toSorted()).toEqual(["alpha", "beta"]);
    expect(secondServers).toEqual(firstServers);
  });

  it("starts another server for a file in another workspace", async () => {
    // Arrange
    const { manager, projectDirectory } = await buildManager();

    // Act
    await manager.startServersForFile(path.join(projectDirectory, "packages/web/app.ts"));
    await manager.startServersForFile(path.join(projectDirectory, "packages/api/app.ts"));

    // Assert
    expect(
      manager.getServerStatuses().map((status) => path.relative(projectDirectory, status.workspaceDirectory)),
    ).toEqual(["packages/api", "packages/web"]);
  });

  it("starts no server for a file outside the project", async () => {
    // Arrange
    const { manager, starter } = await buildManager();

    // Act
    const servers = await manager.startServersForFile("/elsewhere/main.ts");

    // Assert
    expect(servers).toEqual([]);
    expect(starter.startedServerIDs).toEqual([]);
  });

  it("starts no server for a file no definition handles", async () => {
    // Arrange
    const { manager, projectDirectory } = await buildManager();

    // Act
    const servers = await manager.startServersForFile(path.join(projectDirectory, "README.md"));

    // Assert
    expect(servers).toEqual([]);
  });

  it("sorts the server statuses by server and workspace", async () => {
    // Arrange
    const { manager, projectDirectory } = await buildManager(["beta", "alpha"]);

    // Act
    await manager.startServersForFile(path.join(projectDirectory, "main.ts"));

    // Assert
    expect(manager.getServerStatuses()).toEqual([
      { serverID: "alpha", workspaceDirectory: projectDirectory, state: "ready" },
      { serverID: "beta", workspaceDirectory: projectDirectory, state: "ready" },
    ]);
  });

  it("tells its status listeners when a server changes state", async () => {
    // Arrange
    const { manager, projectDirectory } = await buildManager();
    let statusChangeCount = 0;
    manager.addServerStatusListener(() => {
      statusChangeCount += 1;
    });

    // Act
    await manager.startServersForFile(path.join(projectDirectory, "main.ts"));

    // Assert
    expect(statusChangeCount).toBe(2);
  });

  it("returns a file's diagnostics once when several servers report them", async () => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildManager(["alpha", "beta"]);
    const file = path.join(projectDirectory, "main.ts");
    const uri = pathToFileURL(file).href;
    const diagnostic = buildFakeDiagnostic("x");
    const otherDiagnostic = { ...diagnostic, message: "y" };
    await manager.startServersForFile(file);
    starter.clients[0]!.recordDiagnostics(uri, [diagnostic]);
    starter.clients[1]!.recordDiagnostics(uri, [diagnostic, otherDiagnostic]);

    // Act
    const diagnostics = manager.getDiagnosticsForUri(uri);

    // Assert
    expect(diagnostics).toEqual([diagnostic, otherDiagnostic]);
  });

  it("disposes its servers and starts no new ones once disposed", async () => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildManager();
    const file = path.join(projectDirectory, "main.ts");
    await manager.startServersForFile(file);

    // Act
    await manager.dispose();
    const servers = await manager.startServersForFile(file);

    // Assert
    expect(starter.clients[0]!.isDisposed).toBe(true);
    expect(servers).toEqual([]);
    expect(manager.getServerStatuses()).toEqual([]);
  });
});
