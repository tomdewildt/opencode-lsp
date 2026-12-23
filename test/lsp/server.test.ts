import { describe, expect, it } from "bun:test";

import { buildFakeServer } from "../fixtures/server.ts";

const URI = "file:///project/main.ts";
const DOCUMENT = { requestedUri: URI, resolvedUri: URI, version: 0, text: "const a = 1;\n" };

describe("LspServer", () => {
  it("is ready once its client started", async () => {
    // Arrange
    const { server } = buildFakeServer();

    // Act
    const result = await server.start(0);

    // Assert
    expect(result).toEqual({ serverID: "fake", status: "ok", value: undefined });
    expect(server.getStatus()).toEqual({ serverID: "fake", workspaceDirectory: "/project", state: "ready" });
  });

  it("starts one client for concurrent starts", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();

    // Act
    await Promise.all([server.start(0), server.start(0)]);

    // Assert
    expect(starter.startedServerIDs).toEqual(["fake"]);
  });

  it("stays unavailable when its binary is not found", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    starter.nextResult = "unavailable";
    await server.start(0);
    starter.nextResult = "ok";

    // Act
    await server.start(1);

    // Assert
    expect(starter.startedServerIDs).toEqual(["fake"]);
    expect(server.getStatus()).toMatchObject({ state: "unavailable", reason: "fake not found" });
  });

  it("retries a failed start on next use", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    starter.nextResult = "failed";
    await server.start(Date.now());
    const failedStatus = server.getStatus();
    starter.nextResult = "ok";

    // Act
    await server.start(Date.now());

    // Assert
    expect(failedStatus).toMatchObject({
      state: "retrying",
      reason: "failed to start: initialize failed (retrying on next use, 1/3)",
    });
    expect(server.getStatus().state).toBe("ready");
    expect(starter.startedServerIDs).toEqual(["fake", "fake"]);
  });

  it("waits longer before each further retry", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    starter.nextResult = "failed";
    await server.start(Date.now());
    await server.start(Date.now());
    starter.nextResult = "ok";

    // Act
    const resultBeforeDelay = await server.start(Date.now() + 5000);
    const startsBeforeDelay = starter.startedServerIDs.length;
    await server.start(Date.now() + 10_000);

    // Assert
    expect(resultBeforeDelay).toEqual({
      serverID: "fake",
      status: "failed",
      reason: "failed to start: initialize failed (retrying in 10s, 2/3)",
    });
    expect(startsBeforeDelay).toBe(2);
    expect(server.getStatus().state).toBe("ready");
  });

  it("restarts on next use after a crash", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    await server.start(Date.now());
    await starter.sendCrash();
    const crashedStatus = server.getStatus();

    // Act
    await server.start(Date.now());

    // Assert
    expect(crashedStatus).toMatchObject({ state: "retrying", reason: "crashed (retrying on next use, 1/3)" });
    expect(server.getStatus().state).toBe("ready");
    expect(starter.clients).toHaveLength(2);
  });

  it("gives up after the fourth failure, crashes and failed starts alike", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    const startAfterEveryDelay = (failure: number) => server.start(Date.now() + failure * 60_000);

    // Act
    for (let crash = 0; crash < 3; crash += 1) {
      await startAfterEveryDelay(crash);
      await starter.sendCrash();
    }
    starter.nextResult = "failed";
    await startAfterEveryDelay(3);
    starter.nextResult = "ok";
    await startAfterEveryDelay(4);

    // Assert
    expect(server.getStatus()).toMatchObject({
      state: "failed",
      reason: "failed to start: initialize failed (gave up after 4 failures)",
    });
    expect(starter.startedServerIDs).toHaveLength(4);
  });

  it.each([
    [1000, 500, true],
    [1000, 1000, false],
  ])(
    "is idle when last used more than the timeout ago (now %d, timeout %d → %p)",
    async (now, timeout, isExpectedIdle) => {
      // Arrange
      const { server } = buildFakeServer();
      await server.start(0);

      // Act
      const isIdle = server.isIdle(now, timeout);

      // Assert
      expect(isIdle).toBe(isExpectedIdle);
    },
  );

  it("starts a new client after it was stopped", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    await server.start(0);
    await server.stop();
    const stoppedState = server.getStatus().state;

    // Act
    await server.start(1);

    // Assert
    expect(stoppedState).toBe("idle");
    expect(starter.clients[0].isDisposed).toBe(true);
    expect(server.getStatus().state).toBe("ready");
  });

  it("disposes a client that finished starting after the server was disposed", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    const { promise: startGate, resolve: releaseStart } = Promise.withResolvers<void>();
    starter.startGate = startGate;
    const startup = server.start(0);

    // Act
    await server.dispose();
    releaseStart();
    await startup;

    // Assert
    expect(starter.clients[0].isDisposed).toBe(true);
    expect(server.getStatus().state).toBe("stopped");
  });

  it("reports a crash during the diagnostics wait as failed", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    await server.start(0);
    const client = starter.clients[0];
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
      reason: "crashed (retrying on next use, 1/3)",
    });
  });

  it("reports a request that throws as failed", async () => {
    // Arrange
    const { server } = buildFakeServer();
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
    const { starter, server } = buildFakeServer();
    await server.start(0);

    // Act
    const result = await server.syncDocument(DOCUMENT);

    // Assert
    expect(result.status).toBe("ok");
    expect(starter.clients[0].syncedDocuments).toEqual([DOCUMENT]);
  });

  it("reports why it cannot sync a document before it started", async () => {
    // Arrange
    const { server } = buildFakeServer();

    // Act
    const result = await server.syncDocument(DOCUMENT);

    // Assert
    expect(result).toEqual({ serverID: "fake", status: "unavailable", reason: "idle" });
  });

  it("tells its status listeners about every state change", async () => {
    // Arrange
    const { server } = buildFakeServer();
    const states: Array<string> = [];
    server.addStatusListener(() => states.push(server.getStatus().state));

    // Act
    await server.start(0);
    await server.stop();

    // Assert
    expect(states).toEqual(["starting", "ready", "idle"]);
  });

  it("passes its client's diagnostics changes on to its listeners", async () => {
    // Arrange
    const { starter, server } = buildFakeServer();
    const changedUris: Array<string> = [];
    server.addDiagnosticsListener((uri) => changedUris.push(uri));
    await server.start(0);

    // Act
    starter.clients[0].recordDiagnostics(URI, []);

    // Assert
    expect(changedUris).toEqual([URI]);
  });
});
