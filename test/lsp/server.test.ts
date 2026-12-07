import { describe, expect, it } from "bun:test";

import { LspServer } from "../../src/lsp/server.ts";
import type { LspServerDefinition } from "../../src/lsp/types.ts";
import { FakeLspClientStarter } from "../fixtures/client.ts";

const URI = "file:///project/main.ts";
const DOCUMENT = { requestedUri: URI, resolvedUri: URI, version: 0, text: "const a = 1;\n" };
const DEFINITION: LspServerDefinition = {
  id: "fake",
  extensions: [".ts"],
  findWorkspaceDirectory: async () => "/project",
  findLaunchConfig: async () => ({ status: "unavailable", reason: "not used" }),
};

function buildServer() {
  const starter = new FakeLspClientStarter();
  const server = new LspServer(DEFINITION, "/project", starter.startClient);
  return { starter, server };
}

// The server records the exit asynchronously, after `exited` resolves.
async function sendCrash(starter: FakeLspClientStarter): Promise<void> {
  starter.clients.at(-1)!.sendExit();
  await Bun.sleep(0);
}

describe("LspServer", () => {
  it("is ready once its client started", async () => {
    // Arrange
    const { server } = buildServer();

    // Act
    const result = await server.start(0);

    // Assert
    expect(result).toEqual({ serverID: "fake", status: "ok", value: undefined });
    expect(server.getStatus()).toEqual({ serverID: "fake", workspaceDirectory: "/project", state: "ready" });
  });

  it("starts one client for concurrent starts", async () => {
    // Arrange
    const { starter, server } = buildServer();

    // Act
    await Promise.all([server.start(0), server.start(0)]);

    // Assert
    expect(starter.startedServerIDs).toEqual(["fake"]);
  });

  it.each([
    ["unavailable", "unavailable", "fake not found"],
    ["failed", "failed", "initialize failed"],
  ] as const)("after a start result of %s, stays %s", async (nextResult, expectedState, expectedReason) => {
    // Arrange
    const { starter, server } = buildServer();
    starter.nextResult = nextResult;
    await server.start(0);
    starter.nextResult = "ok";

    // Act
    await server.start(1);

    // Assert
    expect(starter.startedServerIDs).toEqual(["fake"]);
    expect(server.getStatus()).toMatchObject({ state: expectedState, reason: expectedReason });
  });

  it("restarts on next use after a crash", async () => {
    // Arrange
    const { starter, server } = buildServer();
    await server.start(0);
    await sendCrash(starter);
    const crashedStatus = server.getStatus();

    // Act
    await server.start(1);

    // Assert
    expect(crashedStatus).toMatchObject({ state: "crashed", reason: "crashed, restarting on next use (1/3)" });
    expect(server.getStatus().state).toBe("ready");
    expect(starter.clients).toHaveLength(2);
  });

  it("gives up after the fourth crash", async () => {
    // Arrange
    const { starter, server } = buildServer();

    // Act
    for (let crash = 0; crash < 4; crash += 1) {
      await server.start(crash);
      await sendCrash(starter);
    }
    await server.start(4);

    // Assert
    expect(server.getStatus()).toMatchObject({ state: "failed", reason: "crashed 4 times" });
    expect(starter.clients).toHaveLength(4);
  });

  it.each([
    [1000, 500, true],
    [1000, 1000, false],
  ])(
    "is idle when last used more than the timeout ago (now %d, timeout %d → %p)",
    async (now, timeout, isExpectedIdle) => {
      // Arrange
      const { server } = buildServer();
      await server.start(0);

      // Act
      const isIdle = server.isIdle(now, timeout);

      // Assert
      expect(isIdle).toBe(isExpectedIdle);
    },
  );

  it("starts a new client after it was stopped", async () => {
    // Arrange
    const { starter, server } = buildServer();
    await server.start(0);
    await server.stop();
    const stoppedState = server.getStatus().state;

    // Act
    await server.start(1);

    // Assert
    expect(stoppedState).toBe("idle");
    expect(starter.clients[0]!.isDisposed).toBe(true);
    expect(server.getStatus().state).toBe("ready");
  });

  it("disposes a client that finished starting after the server was disposed", async () => {
    // Arrange
    const { starter, server } = buildServer();
    let releaseStart = () => {};
    starter.startGate = new Promise((resolve) => {
      releaseStart = resolve;
    });
    const startup = server.start(0);

    // Act
    await server.dispose();
    releaseStart();
    await startup;

    // Assert
    expect(starter.clients[0]!.isDisposed).toBe(true);
    expect(server.getStatus().state).toBe("stopped");
  });

  it("reports a crash during the diagnostics wait as failed", async () => {
    // Arrange
    const { starter, server } = buildServer();
    await server.start(0);
    const client = starter.clients[0]!;
    client.waitForDiagnostics = async () => {
      client.sendExit();
      await Bun.sleep(0);
      return true;
    };

    // Act
    const result = await server.waitForDiagnostics(URI, 1000);

    // Assert
    expect(result).toEqual({
      serverID: "fake",
      status: "failed",
      reason: "crashed, restarting on next use (1/3)",
    });
  });

  it("reports a request that throws as failed", async () => {
    // Arrange
    const { server } = buildServer();
    await server.start(0);

    // Act
    const result = await server.sendRequest(async () => {
      throw new Error("request timed out");
    });

    // Assert
    expect(result).toEqual({ serverID: "fake", status: "failed", reason: "request timed out" });
  });

  it("sends documents to its client", async () => {
    // Arrange
    const { starter, server } = buildServer();
    await server.start(0);

    // Act
    const result = await server.syncDocument(DOCUMENT);

    // Assert
    expect(result.status).toBe("ok");
    expect(starter.clients[0]!.syncedDocuments).toEqual([DOCUMENT]);
  });

  it("reports why it cannot sync a document before it started", async () => {
    // Arrange
    const { server } = buildServer();

    // Act
    const result = await server.syncDocument(DOCUMENT);

    // Assert
    expect(result).toEqual({ serverID: "fake", status: "unavailable", reason: "idle" });
  });

  it("tells its status listeners about every state change", async () => {
    // Arrange
    const { server } = buildServer();
    const states: string[] = [];
    server.addStatusListener(() => states.push(server.getStatus().state));

    // Act
    await server.start(0);
    await server.stop();

    // Assert
    expect(states).toEqual(["starting", "ready", "idle"]);
  });

  it("passes its client's diagnostics changes on to its listeners", async () => {
    // Arrange
    const { starter, server } = buildServer();
    const changedUris: string[] = [];
    server.addDiagnosticsListener((uri) => changedUris.push(uri));
    await server.start(0);

    // Act
    starter.clients[0]!.recordDiagnostics(URI, []);

    // Assert
    expect(changedUris).toEqual([URI]);
  });
});
