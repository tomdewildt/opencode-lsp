import { describe, expect, it } from "bun:test";

import { registerSnapshot } from "../../src/tui/snapshot.ts";
import { FakeLspManager } from "../fixtures/manager.ts";
import { FakeOpencodeRpcApi } from "../fixtures/rpc-api.ts";

describe("registerSnapshot", () => {
  it("answers with workspace directories relative to the project and only JSON values", async () => {
    // Arrange
    const manager = new FakeLspManager();
    manager.serverStatuses = [
      { serverID: "typescript", workspaceDirectory: "/project", state: "ready" },
      { serverID: "gopls", workspaceDirectory: "/project/api", state: "failed", reason: "crashed 4 times" },
    ];
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(true, "/project", api.getApi(), manager.getManager());

    // Act
    const snapshot = await api.sendSnapshotRequest();

    // Assert
    expect(snapshot).toStrictEqual({
      isEnabled: true,
      servers: [
        { serverID: "typescript", workspaceDirectory: ".", state: "ready" },
        { serverID: "gopls", workspaceDirectory: "api", state: "failed" },
      ],
    });
  });

  it("answers that the plugin is disabled without listing servers", async () => {
    // Arrange
    const manager = new FakeLspManager();
    manager.serverStatuses = [{ serverID: "typescript", workspaceDirectory: "/project", state: "ready" }];
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(false, "/project", api.getApi(), manager.getManager());

    // Act
    const snapshot = await api.sendSnapshotRequest();

    // Assert
    expect(snapshot).toEqual({ isEnabled: false, servers: [] });
  });

  it("sends an updated snapshot when a server's status changes", async () => {
    // Arrange
    const manager = new FakeLspManager();
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(true, "/project", api.getApi(), manager.getManager());
    manager.serverStatuses = [{ serverID: "typescript", workspaceDirectory: "/project", state: "starting" }];

    // Act
    manager.recordStatusChange();

    // Assert
    expect(api.emittedSnapshots).toEqual([
      { isEnabled: true, servers: [{ serverID: "typescript", workspaceDirectory: ".", state: "starting" }] },
    ]);
  });
});
