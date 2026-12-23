import { describe, expect, it } from "bun:test";

import type { LspServerState } from "../../src/lsp/types.ts";
import type { TuiServerStatus } from "../../src/tui/rpc.ts";
import { registerSnapshot } from "../../src/tui/snapshot.ts";
import { FakeLspManager } from "../fixtures/manager.ts";
import { FakeOpencodeRpcApi } from "../fixtures/rpc-api.ts";

describe("registerSnapshot", () => {
  it("answers with one status per server and only JSON values", async () => {
    // Arrange
    const manager = new FakeLspManager();
    manager.serverStatuses = [
      { serverID: "typescript", workspaceDirectory: "/project", state: "ready" },
      { serverID: "gopls", workspaceDirectory: "/project/api", state: "failed", reason: "crashed 4 times" },
    ];
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(true, api.getApi(), manager.getManager());

    // Act
    const snapshot = await api.sendSnapshotRequest();

    // Assert
    expect(snapshot).toStrictEqual({
      isEnabled: true,
      servers: [
        { serverID: "typescript", status: "active" },
        { serverID: "gopls", status: "error" },
      ],
    });
  });

  it.each<[Array<LspServerState>, TuiServerStatus]>([
    [["ready", "idle"], "active"],
    [["starting", "stopped"], "active"],
    [["ready", "unavailable"], "unavailable"],
    [["unavailable", "retrying"], "error"],
    [["idle", "stopped"], "inactive"],
  ])("shows a server running in workspaces with states %p as %p", async (states, expectedStatus) => {
    // Arrange
    const manager = new FakeLspManager();
    manager.serverStatuses = states.map((state, index) => ({
      serverID: "typescript",
      workspaceDirectory: `/project/package-${index}`,
      state,
    }));
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(true, api.getApi(), manager.getManager());

    // Act
    const snapshot = await api.sendSnapshotRequest();

    // Assert
    expect(snapshot).toStrictEqual({ isEnabled: true, servers: [{ serverID: "typescript", status: expectedStatus }] });
  });

  it("answers that the plugin is disabled without listing servers", async () => {
    // Arrange
    const manager = new FakeLspManager();
    manager.serverStatuses = [{ serverID: "typescript", workspaceDirectory: "/project", state: "ready" }];
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(false, api.getApi(), manager.getManager());

    // Act
    const snapshot = await api.sendSnapshotRequest();

    // Assert
    expect(snapshot).toEqual({ isEnabled: false, servers: [] });
  });

  it("sends an updated snapshot when a server's status changes", async () => {
    // Arrange
    const manager = new FakeLspManager();
    const api = new FakeOpencodeRpcApi();
    await registerSnapshot(true, api.getApi(), manager.getManager());
    manager.serverStatuses = [{ serverID: "typescript", workspaceDirectory: "/project", state: "starting" }];

    // Act
    manager.recordStatusChange();

    // Assert
    expect(api.emittedSnapshots).toEqual([
      { isEnabled: true, servers: [{ serverID: "typescript", status: "active" }] },
    ]);
  });
});
