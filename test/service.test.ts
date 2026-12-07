import { describe, expect, it } from "bun:test";

import {
  DocumentSymbolRequest,
  HoverRequest,
  ReferencesRequest,
  type TextDocumentPositionParams,
} from "vscode-languageserver-protocol";

import { LspDocumentStore } from "../src/lsp/documents.ts";
import { LspManager } from "../src/lsp/manager.ts";
import { LspServerRegistry } from "../src/lsp/registry.ts";
import type { LspRequestSender, LspServerDefinition } from "../src/lsp/types.ts";
import { LspWorkspaceFinder } from "../src/lsp/workspace.ts";
import { parseOptions } from "../src/options.ts";
import { OpencodeLspService } from "../src/service.ts";
import { FakeLspClientStarter } from "./fixtures/client.ts";
import { buildFakeDiagnostic } from "./fixtures/diagnostics.ts";
import { buildFakeWorkspaceSymbol } from "./fixtures/symbols.ts";

const PROJECT_DIRECTORY = "/project";
const FILE = "/project/src/a.ts";
const FILE_URI = "file:///project/src/a.ts";

const sendHoverRequest = (params: TextDocumentPositionParams, sender: LspRequestSender) =>
  sender.sendRequest(HoverRequest.type, params);

function buildFakeDefinition(id: string): LspServerDefinition {
  return {
    id,
    extensions: [".ts"],
    findWorkspaceDirectory: async (_file, finder) => finder.directory,
    findLaunchConfig: async () => ({ status: "unavailable", reason: "started by the fake starter" }),
  };
}

function buildService(serverIDs: readonly string[] = ["first"], textByFile = new Map([[FILE, "const a = 1;"]])) {
  const starter = new FakeLspClientStarter();
  const manager = new LspManager(
    0,
    new LspServerRegistry(serverIDs.map(buildFakeDefinition), parseOptions({})),
    new LspWorkspaceFinder(PROJECT_DIRECTORY),
    starter.startClient,
  );
  const documents = new LspDocumentStore(
    async (file) => file,
    async (file) => textByFile.get(file) ?? "",
  );
  return { starter, service: new OpencodeLspService(manager, documents) };
}

describe("OpencodeLspService", () => {
  it("diagnoses a file with the diagnostics of every server and no failed servers once they settle", async () => {
    // Arrange
    const { starter, service } = buildService(["first", "second"]);
    await service.syncFiles([FILE]);
    starter.clients[0]!.diagnosticsByUri.set(FILE_URI, [buildFakeDiagnostic("First.", 1)]);
    starter.clients[1]!.diagnosticsByUri.set(FILE_URI, [buildFakeDiagnostic("Second.", 1)]);

    // Act
    const report = await service.diagnoseFiles([FILE], { timeoutMs: 1000, shouldReportRelatedFiles: false });

    // Assert
    expect(report.diagnosedFiles).toHaveLength(1);
    expect(report.diagnosedFiles[0]!.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      "First.",
      "Second.",
    ]);
    expect(report.diagnosedFiles[0]!.failedServers).toEqual([]);
  });

  it("reports a server that did not settle before the timeout", async () => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    starter.clients[0]!.isSettled = false;

    // Act
    const report = await service.diagnoseFiles([FILE], { timeoutMs: 5000, shouldReportRelatedFiles: false });

    // Assert
    expect(report.diagnosedFiles[0]!.failedServers).toEqual([
      { serverID: "first", reason: "did not respond within 5s" },
    ]);
  });

  it.each([
    ["does not report a server that is not installed", "unavailable" as const, []],
    ["reports a server that failed to start", "failed" as const, [{ serverID: "first", reason: "initialize failed" }]],
  ])("%s when diagnosing", async (_, startResult, expectedFailures) => {
    // Arrange
    const { starter, service } = buildService();
    starter.nextResult = startResult;

    // Act
    const report = await service.diagnoseFiles([FILE], { timeoutMs: 1000, shouldReportRelatedFiles: false });

    // Assert
    expect(report.diagnosedFiles[0]!.failedServers).toEqual(expectedFailures);
  });

  it("collects related files whose diagnostics changed during the wait, keeping their first previous diagnostics", async () => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    const client = starter.clients[0]!;
    client.waitForDiagnostics = async () => {
      client.recordDiagnostics("file:///project/src/b.ts", [buildFakeDiagnostic("Old.", 1)]);
      client.recordDiagnostics("file:///project/src/b.ts", [buildFakeDiagnostic("New.", 1)]);
      client.recordDiagnostics(FILE_URI, [buildFakeDiagnostic("Edited file.", 1)]);
      return true;
    };

    // Act
    const report = await service.diagnoseFiles([FILE], { timeoutMs: 1000, shouldReportRelatedFiles: true });

    // Assert
    expect(report.relatedFiles).toEqual([
      { file: "/project/src/b.ts", previousDiagnostics: [], currentDiagnostics: [buildFakeDiagnostic("New.", 1)] },
    ]);
  });

  it("collects no related files unless asked", async () => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    const client = starter.clients[0]!;
    client.waitForDiagnostics = async () => {
      client.recordDiagnostics("file:///project/src/b.ts", [buildFakeDiagnostic("New.", 1)]);
      return true;
    };

    // Act
    const report = await service.diagnoseFiles([FILE], { timeoutMs: 1000, shouldReportRelatedFiles: false });

    // Assert
    expect(report.relatedFiles).toEqual([]);
  });

  it("sends a position request for a symbol to its name in the file that defines it", async () => {
    // Arrange
    const textByFile = new Map([
      [FILE, ""],
      ["/project/src/b.ts", "\nexport function greet() {}\n"],
    ]);
    const { starter, service } = buildService(["first"], textByFile);
    await service.syncFiles([FILE]);
    const client = starter.clients[0]!;
    client.capabilities = { workspaceSymbolProvider: true, hoverProvider: true };
    const hoverRequests: unknown[] = [];
    client.answerRequest = async (method, params) => {
      if (method === "workspace/symbol") {
        return [buildFakeWorkspaceSymbol("greet", "file:///project/src/b.ts", 1)];
      }
      hoverRequests.push(params);
      return { contents: "greet" };
    };

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, symbol: "greet" },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toEqual({
      status: "ok",
      results: [{ contents: "greet" }],
      symbolLocation: { file: "/project/src/b.ts", position: { line: 1, character: 16 } },
    });
    expect(hoverRequests).toEqual([
      { textDocument: { uri: "file:///project/src/b.ts" }, position: { line: 1, character: 16 } },
    ]);
  });

  it.each([
    ["symbolNotFound", []],
    [
      "symbolAmbiguous",
      [
        buildFakeWorkspaceSymbol("greet", "file:///project/src/b.ts", 1),
        buildFakeWorkspaceSymbol("greet", "file:///project/src/c.ts", 4),
      ],
    ],
    ["symbolNotAFile", [buildFakeWorkspaceSymbol("greet", "jdt://contents/Greet.class", 1)]],
  ])("reports a symbol lookup as %s", async (expectedStatus, symbols) => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    starter.clients[0]!.capabilities = { workspaceSymbolProvider: true, hoverProvider: true };
    starter.clients[0]!.answerRequest = async () => symbols;

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, symbol: "greet" },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result.status as string).toBe(expectedStatus);
  });

  it("reports a position request for a symbol without a server that looks symbols up", async () => {
    // Arrange
    const { service } = buildService();

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, symbol: "greet" },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toEqual({ status: "noSymbolServer" });
  });

  it("checks the requested file supports the request before looking a symbol up", async () => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    const client = starter.clients[0]!;
    client.capabilities = { workspaceSymbolProvider: true };
    const sentMethods: string[] = [];
    client.answerRequest = async (method) => void sentMethods.push(method);

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, symbol: "greet" },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toEqual({
      status: "unsupported",
      file: FILE,
      capability: "hoverProvider",
      runningServerIDs: ["first"],
      unavailableServers: [],
      failedServers: [],
    });
    expect(sentMethods).toEqual([]);
  });

  it("names the servers that are not available when none runs", async () => {
    // Arrange
    const { starter, service } = buildService();
    starter.nextResult = "unavailable";

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, symbol: "greet" },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toEqual({
      status: "unsupported",
      file: FILE,
      capability: "hoverProvider",
      runningServerIDs: [],
      unavailableServers: [{ serverID: "first", reason: "first not found" }],
      failedServers: [],
    });
  });

  it("sends a file request with the synced file's text document", async () => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    const client = starter.clients[0]!;
    client.capabilities = { documentSymbolProvider: true };
    client.answerRequest = async (_method, params) => [params];

    // Act
    const result = await service.sendFileRequest(FILE, "documentSymbolProvider", (textDocument, sender) =>
      sender.sendRequest(DocumentSymbolRequest.type, { textDocument }),
    );

    // Assert
    expect(result).toEqual({ status: "ok", results: [{ textDocument: { uri: FILE_URI } }] });
  });

  it("sends a position request to every capable server and merges their results", async () => {
    // Arrange
    const { starter, service } = buildService(["first", "second", "third"]);
    await service.syncFiles([FILE]);
    const requests: unknown[] = [];
    starter.clients.forEach((client, index) => {
      client.capabilities = index === 2 ? {} : { referencesProvider: true };
      client.answerRequest = async (_method, params) => {
        requests.push(params);
        return index === 0 ? [{ uri: "a" }, { uri: "b" }] : null;
      };
    });

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, position: { line: 1, character: 2 } },
      "referencesProvider",
      (params, sender) =>
        sender.sendRequest(ReferencesRequest.type, { ...params, context: { includeDeclaration: true } }),
    );

    // Assert
    expect(result).toEqual({ status: "ok", results: [{ uri: "a" }, { uri: "b" }] });
    expect(requests).toEqual([
      { textDocument: { uri: FILE_URI }, position: { line: 1, character: 2 }, context: { includeDeclaration: true } },
      { textDocument: { uri: FILE_URI }, position: { line: 1, character: 2 }, context: { includeDeclaration: true } },
    ]);
  });

  it("names the running servers when none supports the request", async () => {
    // Arrange
    const { starter, service } = buildService();
    await service.syncFiles([FILE]);
    starter.clients[0]!.capabilities = {};

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, position: { line: 0, character: 0 } },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toEqual({
      status: "unsupported",
      file: FILE,
      capability: "hoverProvider",
      runningServerIDs: ["first"],
      unavailableServers: [],
      failedServers: [],
    });
  });

  it("reports a failed request when every server fails", async () => {
    // Arrange
    const { service } = buildService();

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, position: { line: 0, character: 0 } },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toEqual({
      status: "failed",
      failedServers: [{ serverID: "first", reason: "FakeLspClient does not answer requests" }],
    });
  });

  it("asks the server that found a symbol about a file outside the project", async () => {
    // Arrange
    const libraryFile = "/library/greet.ts";
    const { starter, service } = buildService(
      ["first"],
      new Map([
        [FILE, ""],
        [libraryFile, "export function greet() {}"],
      ]),
    );
    await service.syncFiles([FILE]);
    const client = starter.clients[0]!;
    client.capabilities = { workspaceSymbolProvider: true, hoverProvider: true };
    client.answerRequest = async (method) =>
      method === "workspace/symbol"
        ? [buildFakeWorkspaceSymbol("greet", "file:///library/greet.ts", 0)]
        : { contents: "greet" };

    // Act
    const result = await service.sendPositionRequest(
      { file: FILE, symbol: "greet" },
      "hoverProvider",
      sendHoverRequest,
    );

    // Assert
    expect(result).toMatchObject({ status: "ok", results: [{ contents: "greet" }] });
    expect(client.syncedDocuments.at(-1)?.requestedUri).toBe("file:///library/greet.ts");
  });
});
