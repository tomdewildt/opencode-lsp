import { describe, expect, it } from "bun:test";

import {
  DocumentDiagnosticReportKind,
  HoverRequest,
  LSPErrorCodes,
  ResponseError,
  TextDocumentSyncKind,
} from "vscode-languageserver-protocol";

import { LspClient } from "../../src/lsp/client.ts";
import { buildFakeDocument, FAKE_FILE_URI, FAKE_WORKSPACE_DIRECTORY, startFakeClient } from "../fixtures/client.ts";
import { FakeLspConnection } from "../fixtures/connection.ts";
import { buildFakeDiagnostic } from "../fixtures/diagnostics.ts";

describe("LspClient", () => {
  it("sends initialize with the workspace folder and the initialization options", async () => {
    // Act
    const { connection } = await startFakeClient({}, { initializationOptions: { mode: "strict" } });

    // Assert
    const [initializeRequest] = connection.sentRequests;
    expect(initializeRequest).toMatchObject({
      method: "initialize",
      params: {
        rootUri: "file:///project",
        workspaceFolders: [{ name: "workspace", uri: "file:///project" }],
        initializationOptions: { mode: "strict" },
      },
    });
    expect(connection.getSentMethods()).toEqual(["initialized"]);
  });

  it("reports the capabilities the server advertised", async () => {
    // Act
    const { client } = await startFakeClient({ hoverProvider: true });

    // Assert
    expect(client.isCapabilitySupported("hoverProvider")).toBe(true);
    expect(client.isCapabilitySupported("definitionProvider")).toBe(false);
  });

  it("rejects the start and disposes the connection when the server exits during initialize", async () => {
    // Arrange
    const connection = new FakeLspConnection({ initialize: () => new Promise(() => {}) });
    connection.sendExit(1);

    // Act
    const start = LspClient.start({}, FAKE_WORKSPACE_DIRECTORY, connection);

    // Assert
    await expect(start).rejects.toThrow("exited with code 1");
    expect(connection.isDisposed()).toBe(true);
  });

  it("opens a document, then changes it with a higher version", async () => {
    // Arrange
    const { client, connection } = await startFakeClient({ textDocumentSync: TextDocumentSyncKind.Full });

    // Act
    await client.syncDocument(buildFakeDocument("a"));
    await client.syncDocument(buildFakeDocument("b", 0));

    // Assert
    const [, openNotification, changeNotification] = connection.sentNotifications;
    expect(openNotification).toEqual({
      method: "textDocument/didOpen",
      params: { textDocument: { uri: FAKE_FILE_URI, languageId: "typescript", version: 0, text: "a" } },
    });
    expect(changeNotification).toEqual({
      method: "textDocument/didChange",
      params: { textDocument: { uri: FAKE_FILE_URI, version: 1 }, contentChanges: [{ text: "b" }] },
    });
  });

  it("sends a change that replaces the whole old text to a server that asked for incremental changes", async () => {
    // Arrange
    const { client, connection } = await startFakeClient({ textDocumentSync: TextDocumentSyncKind.Incremental });
    await client.syncDocument(buildFakeDocument("one\ntwo"));

    // Act
    await client.syncDocument(buildFakeDocument("three", 1));

    // Assert
    expect(connection.sentNotifications.at(-1)?.params).toEqual({
      textDocument: { uri: FAKE_FILE_URI, version: 1 },
      contentChanges: [{ range: { start: { line: 0, character: 0 }, end: { line: 1, character: 3 } }, text: "three" }],
    });
  });

  it("sends nothing when the content did not change", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    await client.syncDocument(buildFakeDocument("a"));

    // Act
    await client.syncDocument(buildFakeDocument("a", 1));

    // Assert
    expect(connection.getSentMethods()).toEqual(["initialized", "textDocument/didOpen"]);
  });

  it("opens a document once and changes it after when it is synced concurrently", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();

    // Act
    await Promise.all([client.syncDocument(buildFakeDocument("a")), client.syncDocument(buildFakeDocument("b"))]);

    // Assert
    expect(connection.getSentMethods()).toEqual(["initialized", "textDocument/didOpen", "textDocument/didChange"]);
  });

  it("sends a save after the content to a server that runs its checks on save", async () => {
    // Arrange
    const { client, connection } = await startFakeClient({ textDocumentSync: { save: { includeText: true } } });

    // Act
    await client.syncDocument(buildFakeDocument("a"));

    // Assert
    expect(connection.sentNotifications.at(-1)).toEqual({
      method: "textDocument/didSave",
      params: { textDocument: { uri: FAKE_FILE_URI }, text: "a" },
    });
  });

  it("notifies watched file changes only for files a registered watcher matches", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    await connection.sendServerRequest("client/registerCapability", {
      registrations: [
        {
          id: "watch",
          method: "workspace/didChangeWatchedFiles",
          registerOptions: { watchers: [{ globPattern: "**/*.ts" }] },
        },
      ],
    });

    // Act
    await client.syncDocument(buildFakeDocument("a"));
    await client.syncDocument(buildFakeDocument("b"));
    await client.syncDocument(buildFakeDocument("c", 0, { requestedUri: "file:///project/README.md" }));

    // Assert
    expect(connection.getSentMethods()).toEqual([
      "initialized",
      "workspace/didChangeWatchedFiles",
      "textDocument/didOpen",
      "workspace/didChangeWatchedFiles",
      "textDocument/didChange",
      "textDocument/didOpen",
    ]);
    expect(connection.sentNotifications[1]?.params).toEqual({ changes: [{ uri: FAKE_FILE_URI, type: 1 }] });
    expect(connection.sentNotifications[3]?.params).toEqual({ changes: [{ uri: FAKE_FILE_URI, type: 2 }] });
  });

  it("stops notifying watched file changes after the watcher is unregistered", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    const watchRegistration = { id: "watch", method: "workspace/didChangeWatchedFiles" };
    await connection.sendServerRequest("client/registerCapability", {
      registrations: [{ ...watchRegistration, registerOptions: { watchers: [{ globPattern: "**/*.ts" }] } }],
    });
    await connection.sendServerRequest("client/unregisterCapability", { unregisterations: [watchRegistration] });

    // Act
    await client.syncDocument(buildFakeDocument("a"));

    // Assert
    expect(connection.getSentMethods()).toEqual(["initialized", "textDocument/didOpen"]);
  });

  it("records pushed diagnostics and tells listeners what changed", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    const notifiedChanges: Array<unknown> = [];
    client.addDiagnosticsListener((uri, previous, current) => notifiedChanges.push({ uri, previous, current }));

    // Act
    connection.sendServerNotification("textDocument/publishDiagnostics", {
      uri: FAKE_FILE_URI,
      diagnostics: [buildFakeDiagnostic("broken")],
    });

    // Assert
    expect(client.getDiagnosticsForUri(FAKE_FILE_URI)).toEqual([buildFakeDiagnostic("broken")]);
    expect(notifiedChanges).toEqual([{ uri: FAKE_FILE_URI, previous: [], current: [buildFakeDiagnostic("broken")] }]);
  });

  it("records diagnostics a server pushes under the resolved path of a symlinked file", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    await client.syncDocument(buildFakeDocument("a", 0, { resolvedUri: "file:///resolved/src/app.ts" }));

    // Act
    connection.sendServerNotification("textDocument/publishDiagnostics", {
      uri: "file:///resolved/src/app.ts",
      diagnostics: [buildFakeDiagnostic("broken")],
    });

    // Assert
    expect(client.getDiagnosticsForUri(FAKE_FILE_URI)).toEqual([buildFakeDiagnostic("broken")]);
  });

  it("drops diagnostics pushed before the first open", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    connection.sendServerNotification("textDocument/publishDiagnostics", {
      uri: FAKE_FILE_URI,
      diagnostics: [buildFakeDiagnostic("stale")],
    });

    // Act
    await client.syncDocument(buildFakeDocument("a"));

    // Assert
    expect(client.getDiagnosticsForUri(FAKE_FILE_URI)).toEqual([]);
  });

  it("waits until the diagnostics for the synced version are pushed", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    await client.syncDocument(buildFakeDocument("a", 4));
    setTimeout(
      () =>
        connection.sendServerNotification("textDocument/publishDiagnostics", {
          uri: FAKE_FILE_URI,
          version: 4,
          diagnostics: [buildFakeDiagnostic("broken")],
        }),
      20,
    );

    // Act
    const isSettled = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 1000);

    // Assert
    expect(isSettled).toBe(true);
    expect(client.getDiagnosticsForUri(FAKE_FILE_URI)).toEqual([buildFakeDiagnostic("broken")]);
  });

  it("waits for the diagnostics of many files at once without a process warning", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    const uris = Array.from({ length: 12 }, (_, index) => `file:///project/src/file-${index}.ts`);
    await Promise.all(uris.map((uri) => client.syncDocument(buildFakeDocument("a", 0, { requestedUri: uri }))));
    const warnings: Array<Error> = [];
    const recordWarning = (warning: Error) => warnings.push(warning);
    process.on("warning", recordWarning);
    setTimeout(() => {
      for (const uri of uris) {
        connection.sendServerNotification("textDocument/publishDiagnostics", { uri, version: 0, diagnostics: [] });
      }
    }, 20);

    // Act
    const settledResults = await Promise.all(uris.map((uri) => client.waitForDiagnostics(uri, Date.now() + 1000)));
    await Bun.sleep(0);
    process.off("warning", recordWarning);

    // Assert
    expect(settledResults.every(Boolean)).toBe(true);
    expect(warnings).toEqual([]);
  });

  it("does not settle on diagnostics pushed for an older version", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    await client.syncDocument(buildFakeDocument("a", 4));
    connection.sendServerNotification("textDocument/publishDiagnostics", {
      uri: FAKE_FILE_URI,
      version: 3,
      diagnostics: [buildFakeDiagnostic("old")],
    });

    // Act
    const isSettled = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 250);

    // Assert
    expect(isSettled).toBe(false);
  });

  it("gives up at the deadline when the server stays silent", async () => {
    // Arrange
    const { client } = await startFakeClient();
    await client.syncDocument(buildFakeDocument("a"));

    // Act
    const isSettled = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 100);

    // Assert
    expect(isSettled).toBe(false);
  });

  it("does not settle before the check the server runs on save has ended", async () => {
    // Arrange
    const { client, connection } = await startFakeClient({}, { diagnosticsProgressTokenPrefix: "fake/check" });
    await client.syncDocument(buildFakeDocument("a"));
    connection.sendServerNotification("textDocument/publishDiagnostics", {
      uri: FAKE_FILE_URI,
      diagnostics: [buildFakeDiagnostic("early")],
    });

    // Act
    const isSettledBeforeCheck = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 250);
    connection.sendServerNotification("$/progress", { token: "fake/check/0", value: { kind: "begin" } });
    connection.sendServerNotification("$/progress", { token: "fake/check/0", value: { kind: "end" } });
    const isSettledAfterCheck = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 1000);

    // Assert
    expect(isSettledBeforeCheck).toBe(false);
    expect(isSettledAfterCheck).toBe(true);
  });

  it("pulls diagnostics and settles on a pull answered after the server went quiet", async () => {
    // Arrange
    const { client, connection } = await startFakeClient({
      diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false },
    });
    connection.addAnswer("textDocument/diagnostic", () => ({
      kind: DocumentDiagnosticReportKind.Full,
      items: [buildFakeDiagnostic("pulled")],
    }));
    await client.syncDocument(buildFakeDocument("a"));

    // Act
    const isSettled = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 1000);

    // Assert
    expect(isSettled).toBe(true);
    expect(client.getDiagnosticsForUri(FAKE_FILE_URI)).toEqual([buildFakeDiagnostic("pulled")]);
    const pullRequests = connection.sentRequests.filter((request) => request.method === "textDocument/diagnostic");
    expect(pullRequests.length).toBe(2);
  });

  it("pulls every identifier the server registered", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    connection.addAnswer("textDocument/diagnostic", (params) => ({
      kind: DocumentDiagnosticReportKind.Full,
      items: [buildFakeDiagnostic(`from ${(params as { identifier?: string }).identifier ?? "default"}`)],
    }));
    await connection.sendServerRequest("client/registerCapability", {
      registrations: [
        {
          id: "pull",
          method: "textDocument/diagnostic",
          registerOptions: { identifier: "lint", interFileDependencies: false, workspaceDiagnostics: false },
        },
      ],
    });
    await client.syncDocument(buildFakeDocument("a"));

    // Act
    await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 1000);

    // Assert
    expect(client.getDiagnosticsForUri(FAKE_FILE_URI).map((diagnostic) => diagnostic.message)).toEqual([
      "from default",
      "from lint",
    ]);
  });

  it("does not settle for a document that was never synced", async () => {
    // Arrange
    const { client } = await startFakeClient();

    // Act
    const isSettled = await client.waitForDiagnostics(FAKE_FILE_URI, Date.now() + 1000);

    // Assert
    expect(isSettled).toBe(false);
  });

  it("answers configuration requests from the workspace configuration, with an empty object for unknown sections", async () => {
    // Arrange
    const { connection } = await startFakeClient(
      {},
      { workspaceConfiguration: { python: { analysis: { mode: "strict" } } } },
    );

    // Act
    const configuration = await connection.sendServerRequest("workspace/configuration", {
      items: [{ section: "python.analysis" }, { section: "python.missing" }, {}],
    });

    // Assert
    expect(configuration).toEqual([{ mode: "strict" }, {}, { python: { analysis: { mode: "strict" } } }]);
  });

  it("retries a request while the server reports content modified", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    let hoverCount = 0;
    connection.addAnswer("textDocument/hover", () => {
      hoverCount += 1;
      if (hoverCount <= 2) {
        throw new ResponseError(LSPErrorCodes.ContentModified, "content modified");
      }
      return { contents: "hovered" };
    });

    // Act
    const hover = await client.sendRequest(HoverRequest.type, {
      textDocument: { uri: FAKE_FILE_URI },
      position: { line: 0, character: 0 },
    });

    // Assert
    expect(hover).toEqual({ contents: "hovered" });
    expect(hoverCount).toBe(3);
  });

  it("rejects a request the server answers with another error", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();
    connection.addAnswer("textDocument/hover", () => {
      throw new ResponseError(LSPErrorCodes.RequestFailed, "broken");
    });

    // Act
    const hover = client.sendRequest(HoverRequest.type, {
      textDocument: { uri: FAKE_FILE_URI },
      position: { line: 0, character: 0 },
    });

    // Assert
    await expect(hover).rejects.toThrow("broken");
  });

  it("sends shutdown and exit on dispose and reports the exit as expected", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();

    // Act
    await client.dispose();

    // Assert
    expect(connection.sentRequests.map((request) => request.method)).toEqual(["initialize", "shutdown"]);
    expect(connection.getSentMethods()).toEqual(["initialized", "exit"]);
    expect(connection.isDisposed()).toBe(true);
    expect(await client.exited).toEqual({ isExpected: true });
  });

  it("reports an exit it did not ask for as unexpected", async () => {
    // Arrange
    const { client, connection } = await startFakeClient();

    // Act
    connection.sendExit(1);

    // Assert
    expect(await client.exited).toEqual({ isExpected: false });
  });
});
