import { describe, expect, it } from "bun:test";

import type { LspManager } from "../../src/lsp/manager.ts";
import type { LspServerStatus } from "../../src/lsp/types.ts";
import { registerSnapshot } from "../../src/tui/snapshot.ts";

class FakeLspManager {
  serverStatuses: Array<LspServerStatus> = [];
  readonly #statusListeners: Array<() => void> = [];

  getManager(): LspManager {
    return this as unknown as LspManager;
  }

  getServerStatuses(): Array<LspServerStatus> {
    return this.serverStatuses;
  }

  addServerStatusListener(listener: () => void): void {
    this.#statusListeners.push(listener);
  }

  recordStatusChange(): void {
    this.#statusListeners.forEach((listener) => listener());
  }
}

function buildFakeRpcApi() {
  const emittedSnapshots: Array<unknown> = [];
  // oxlint-disable-next-line quality/no-unknown-returns
  let answerSnapshot: (() => Promise<unknown>) | undefined;
  const rpcApi = {
    // oxlint-disable-next-line quality/no-unknown-returns
    register: async (_rpc: unknown, handlers: { snapshot: () => Promise<unknown> }) => {
      answerSnapshot = handlers.snapshot;
      return {
        events: { emit: async (_name: string, snapshot: unknown) => void emittedSnapshots.push(snapshot) },
        dispose: async () => undefined,
      };
    },
  };
  return { rpcApi: rpcApi as never, emittedSnapshots, sendSnapshotRequest: () => answerSnapshot?.() };
}

describe("registerSnapshot", () => {
  it("answers with workspace directories relative to the project and only JSON values", async () => {
    // Arrange
    const manager = new FakeLspManager();
    manager.serverStatuses = [
      { serverID: "typescript", workspaceDirectory: "/project", state: "ready" },
      { serverID: "gopls", workspaceDirectory: "/project/api", state: "failed", reason: "crashed 4 times" },
    ];
    const { rpcApi, sendSnapshotRequest } = buildFakeRpcApi();
    await registerSnapshot(true, "/project", rpcApi, manager.getManager());

    // Act
    const snapshot = await sendSnapshotRequest();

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
    const { rpcApi, sendSnapshotRequest } = buildFakeRpcApi();
    await registerSnapshot(false, "/project", rpcApi, manager.getManager());

    // Act
    const snapshot = await sendSnapshotRequest();

    // Assert
    expect(snapshot).toEqual({ isEnabled: false, servers: [] });
  });

  it("sends an updated snapshot when a server's status changes", async () => {
    // Arrange
    const manager = new FakeLspManager();
    const { rpcApi, emittedSnapshots } = buildFakeRpcApi();
    await registerSnapshot(true, "/project", rpcApi, manager.getManager());
    manager.serverStatuses = [{ serverID: "typescript", workspaceDirectory: "/project", state: "starting" }];

    // Act
    manager.recordStatusChange();

    // Assert
    expect(emittedSnapshots).toEqual([
      { isEnabled: true, servers: [{ serverID: "typescript", workspaceDirectory: ".", state: "starting" }] },
    ]);
  });
});
