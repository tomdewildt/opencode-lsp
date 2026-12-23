import { afterEach, describe, expect, it } from "bun:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { buildFakeDiagnostic } from "../fixtures/diagnostics.ts";
import { buildFakeManager, disposeFakeManagers } from "../fixtures/manager.ts";

describe("LspManager", () => {
  afterEach(async () => {
    await disposeFakeManagers();
  });

  it("starts one server per definition and workspace", async () => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildFakeManager(["alpha", "beta"]);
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
    const { manager, projectDirectory } = await buildFakeManager();

    // Act
    await manager.startServersForFile(path.join(projectDirectory, "packages/web/app.ts"));
    await manager.startServersForFile(path.join(projectDirectory, "packages/api/app.ts"));

    // Assert
    expect(
      manager.getServerStatuses().map((status) => path.relative(projectDirectory, status.workspaceDirectory)),
    ).toEqual(["packages/api", "packages/web"]);
  });

  it.each([
    ["outside the project", "../elsewhere/main.ts"],
    ["no definition handles", "README.md"],
  ] as const)("starts no server for a file %s", async (_case, file) => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildFakeManager();

    // Act
    const servers = await manager.startServersForFile(path.resolve(projectDirectory, file));

    // Assert
    expect(servers).toEqual([]);
    expect(starter.startedServerIDs).toEqual([]);
  });

  it("sorts the server statuses by server and workspace", async () => {
    // Arrange
    const { manager, projectDirectory } = await buildFakeManager(["beta", "alpha"]);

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
    const { manager, projectDirectory } = await buildFakeManager();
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
    const { manager, starter, projectDirectory } = await buildFakeManager(["alpha", "beta"]);
    const file = path.join(projectDirectory, "main.ts");
    const uri = pathToFileURL(file).href;
    const diagnostic = buildFakeDiagnostic("x");
    const otherDiagnostic = { ...diagnostic, message: "y" };
    await manager.startServersForFile(file);
    starter.clients[0].recordDiagnostics(uri, [diagnostic]);
    starter.clients[1].recordDiagnostics(uri, [diagnostic, otherDiagnostic]);

    // Act
    const diagnostics = manager.getDiagnosticsForUri(uri);

    // Assert
    expect(diagnostics).toEqual([diagnostic, otherDiagnostic]);
  });

  it("disposes its servers and starts no new ones once disposed", async () => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildFakeManager();
    const file = path.join(projectDirectory, "main.ts");
    await manager.startServersForFile(file);

    // Act
    await manager.dispose();
    const servers = await manager.startServersForFile(file);

    // Assert
    expect(starter.clients[0].isDisposed).toBe(true);
    expect(servers).toEqual([]);
    expect(manager.getServerStatuses()).toEqual([]);
  });

  it("starts no server when it is disposed while finding the workspace", async () => {
    // Arrange
    const { promise: workspaceLookup, resolve: releaseWorkspaceLookup } = Promise.withResolvers<void>();
    const { manager, starter, projectDirectory } = await buildFakeManager(["alpha"], 0, async (_file, finder) => {
      await workspaceLookup;
      return finder.directory;
    });
    const startup = manager.startServersForFile(path.join(projectDirectory, "main.ts"));

    // Act
    await manager.dispose();
    releaseWorkspaceLookup();
    const servers = await startup;

    // Assert
    expect(servers).toEqual([]);
    expect(starter.startedServerIDs).toEqual([]);
    expect(manager.getServerStatuses()).toEqual([]);
  });

  it("stops a server that was not used for the idle timeout", async () => {
    // Arrange
    const { manager, starter, projectDirectory } = await buildFakeManager(["alpha"], 20);
    await manager.startServersForFile(path.join(projectDirectory, "main.ts"));

    // Act
    await Bun.sleep(100);

    // Assert
    expect(manager.getServerStatuses().map(({ state }) => state)).toEqual(["idle"]);
    expect(starter.clients[0].isDisposed).toBe(true);
  });
});
