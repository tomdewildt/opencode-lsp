import { fileURLToPath, pathToFileURL } from "node:url";

import type {
  Diagnostic,
  DocumentUri,
  Position,
  ServerCapabilities,
  TextDocumentIdentifier,
  TextDocumentPositionParams,
} from "vscode-languageserver-protocol";
import { WorkspaceSymbolRequest } from "vscode-languageserver-protocol";

import type { LspDocumentStore } from "./lsp/documents.ts";
import type { LspManager } from "./lsp/manager.ts";
import type { LspServer } from "./lsp/server.ts";
import type { LspWorkspaceSymbol } from "./lsp/symbols.ts";
import { LspSymbolQuery } from "./lsp/symbols.ts";
import type { LspDiagnosticsListener, LspDocument, LspRequestSender, LspServerResult } from "./lsp/types.ts";

export interface DiagnoseFilesOptions {
  timeoutMs: number;
  shouldReportRelatedFiles: boolean;
}

export interface DiagnosedFile {
  file: string;
  diagnostics: Array<Diagnostic>;
  runningServerIDs: Array<string>;
  failedServers: Array<ServerFailure>;
  unavailableServers: Array<ServerUnavailable>;
}

export interface RelatedFile {
  file: string;
  previousDiagnostics: ReadonlyArray<Diagnostic>;
  currentDiagnostics: ReadonlyArray<Diagnostic>;
}

export interface DiagnosticsReport {
  diagnosedFiles: Array<DiagnosedFile>;
  relatedFiles: Array<RelatedFile>;
}

export type PositionRequestInput = { file: string; position: Position } | { file: string; symbol: string };

export type ToolRequestResult =
  | { status: "ok"; results: Array<unknown>; symbolLocation?: SymbolLocation }
  | {
      status: "unsupported";
      file: string;
      capability: keyof ServerCapabilities;
      runningServerIDs: Array<string>;
      failedServers: Array<ServerFailure>;
      unavailableServers: Array<ServerUnavailable>;
    }
  | { status: "failed"; failedServers: Array<ServerFailure> }
  | { status: "noSymbolServer" }
  | { status: "symbolNotFound" }
  | { status: "symbolAmbiguous"; symbols: Array<LspWorkspaceSymbol> }
  | { status: "symbolNotAFile"; uri: string };

export interface ServerFailure {
  serverID: string;
  reason: string;
}

export interface ServerUnavailable {
  serverID: string;
  reason: string;
}

interface SyncedFile {
  document: LspDocument;
  runningServers: Array<LspServer>;
  failedServers: Array<ServerFailure>;
  unavailableServers: Array<ServerUnavailable>;
}

interface SymbolLocation {
  file: string;
  position: Position;
}

type SymbolResolution =
  | (SymbolLocation & { status: "found"; symbolServer: LspServer })
  | Extract<ToolRequestResult, { status: "noSymbolServer" | "symbolNotFound" | "symbolAmbiguous" | "symbolNotAFile" }>;

export class OpencodeLspService {
  readonly #documents: LspDocumentStore;
  readonly #manager: LspManager;

  constructor(manager: LspManager, documents: LspDocumentStore) {
    this.#manager = manager;
    this.#documents = documents;
  }

  async diagnoseFiles(files: ReadonlyArray<string>, options: DiagnoseFilesOptions): Promise<DiagnosticsReport> {
    const deadline = Date.now() + options.timeoutMs;
    const relatedFilesByUri = new Map<DocumentUri, Omit<RelatedFile, "file">>();
    const recordDiagnostics: LspDiagnosticsListener = (uri, previous, current) => {
      relatedFilesByUri.set(uri, {
        previousDiagnostics: relatedFilesByUri.get(uri)?.previousDiagnostics ?? previous,
        currentDiagnostics: current,
      });
    };

    const listenedServers = new Set<LspServer>();
    try {
      const diagnosedFiles = await Promise.all(
        files.map(async (file) => {
          // The listener is added before the sync, so it also hears the pushes the sync triggers.
          const servers = await this.#manager.startServersForFile(file);
          if (options.shouldReportRelatedFiles) {
            for (const server of servers) {
              listenedServers.add(server);
              server.addDiagnosticsListener(recordDiagnostics);
            }
          }

          const syncedFile = await this.#syncDocument(file, servers);
          return this.#waitForDiagnosedFile(file, syncedFile, deadline, options.timeoutMs);
        }),
      );

      return { diagnosedFiles, relatedFiles: this.#buildRelatedFiles(files, relatedFilesByUri) };
    } finally {
      for (const server of listenedServers) {
        server.removeDiagnosticsListener(recordDiagnostics);
      }
    }
  }

  async syncFiles(files: ReadonlyArray<string>): Promise<void> {
    await Promise.all(files.map((file) => this.#syncFile(file)));
  }

  async sendFileRequest(
    file: string,
    capability: keyof ServerCapabilities,
    // oxlint-disable-next-line quality/no-unknown-returns
    sendRequest: (textDocument: TextDocumentIdentifier, sender: LspRequestSender) => Promise<unknown>,
  ): Promise<ToolRequestResult> {
    const syncedFile = await this.#syncFile(file);
    const textDocument = { uri: syncedFile.document.requestedUri };

    return this.#sendRequestToServers(file, syncedFile, capability, (sender) => sendRequest(textDocument, sender));
  }

  async sendPositionRequest(
    input: PositionRequestInput,
    capability: keyof ServerCapabilities,
    // oxlint-disable-next-line quality/no-unknown-returns
    sendRequest: (params: TextDocumentPositionParams, sender: LspRequestSender) => Promise<unknown>,
  ): Promise<ToolRequestResult> {
    const requestedFile = await this.#syncFile(input.file);
    if ("position" in input) {
      const params = { textDocument: { uri: requestedFile.document.requestedUri }, position: input.position };
      return this.#sendRequestToServers(input.file, requestedFile, capability, (sender) => sendRequest(params, sender));
    }
    if (!this.#hasCapableServer(capability, requestedFile.runningServers)) {
      return this.#buildUnsupportedResult(input.file, capability, requestedFile);
    }

    const resolution = await this.#resolveSymbolLocation(input.symbol, requestedFile.runningServers);
    if (resolution.status !== "found") {
      return resolution;
    }

    const { file, position, symbolServer } = resolution;
    const symbolFile = await this.#syncFile(file);
    // A file outside the project (a library, the standard library) is asked to the server that found the symbol.
    if (symbolFile.runningServers.length === 0) {
      await symbolServer.syncDocument(symbolFile.document);
      symbolFile.runningServers = [symbolServer];
    }

    const params = { textDocument: { uri: symbolFile.document.requestedUri }, position };
    const result = await this.#sendRequestToServers(file, symbolFile, capability, (sender) =>
      sendRequest(params, sender),
    );
    if (result.status !== "ok") {
      return result;
    }
    return { ...result, symbolLocation: { file, position } };
  }

  #hasCapableServer(capability: keyof ServerCapabilities, servers: ReadonlyArray<LspServer>): boolean {
    return servers.some((server) => server.isCapabilitySupported(capability));
  }

  #buildRelatedFiles(
    diagnosedFiles: ReadonlyArray<string>,
    relatedFilesByUri: ReadonlyMap<DocumentUri, Omit<RelatedFile, "file">>,
  ): Array<RelatedFile> {
    const diagnosedUris = new Set(diagnosedFiles.map((file) => pathToFileURL(file).href));

    return relatedFilesByUri
      .entries()
      .filter(([uri]) => !diagnosedUris.has(uri))
      .map(([uri, diagnostics]) => ({ file: fileURLToPath(uri), ...diagnostics }))
      .toArray();
  }

  #buildServerFailure(result: Exclude<LspServerResult<unknown>, { status: "ok" }>): ServerFailure {
    return { serverID: result.serverID, reason: result.reason };
  }

  #buildUnsupportedResult(
    file: string,
    capability: keyof ServerCapabilities,
    { runningServers, unavailableServers, failedServers }: SyncedFile,
  ): ToolRequestResult {
    return {
      status: "unsupported",
      file,
      capability,
      runningServerIDs: runningServers.map((server) => server.serverID),
      unavailableServers,
      failedServers,
    };
  }

  async #resolveSymbolLocation(symbol: string, servers: ReadonlyArray<LspServer>): Promise<SymbolResolution> {
    const symbolServers = servers.filter((server) => server.isCapabilitySupported("workspaceSymbolProvider"));
    if (symbolServers.length === 0) {
      return { status: "noSymbolServer" };
    }

    const query = LspSymbolQuery.parse(symbol);
    const symbolsPerServer = await Promise.all(
      symbolServers.map((server) => this.#sendWorkspaceSymbolRequest(query.name, server)),
    );

    const matches = query.findMatchingSymbols(symbolsPerServer.flat());
    const [match] = matches;
    if (!match) {
      return { status: "symbolNotFound" };
    }
    if (matches.length > 1) {
      return { status: "symbolAmbiguous", symbols: matches };
    }

    const { uri } = match.location;
    if (!uri.startsWith("file://")) {
      return { status: "symbolNotAFile", uri };
    }

    const range = LspSymbolQuery.getSymbolRange(match);
    if (!range) {
      return { status: "symbolNotFound" };
    }

    const file = fileURLToPath(uri);
    const { text } = await this.#documents.readDocument(file);
    const position = query.findSymbolNamePosition(text, range);
    const symbolServer = symbolServers[symbolsPerServer.findIndex((symbols) => symbols.includes(match))];

    return { status: "found", file, position, symbolServer };
  }

  async #sendRequestToServers(
    file: string,
    syncedFile: SyncedFile,
    capability: keyof ServerCapabilities,
    // oxlint-disable-next-line quality/no-unknown-returns
    sendRequest: (sender: LspRequestSender) => Promise<unknown>,
  ): Promise<ToolRequestResult> {
    const capableServers = syncedFile.runningServers.filter((server) => server.isCapabilitySupported(capability));
    if (capableServers.length === 0) {
      return this.#buildUnsupportedResult(file, capability, syncedFile);
    }
    const results = await Promise.all(capableServers.map((server) => server.sendRequest(sendRequest)));

    const failedServers = results
      .filter((result) => result.status !== "ok")
      .map((result) => this.#buildServerFailure(result));
    if (failedServers.length === results.length) {
      return { status: "failed", failedServers };
    }

    const values = results
      .filter((result) => result.status === "ok")
      .flatMap((result) => result.value)
      .filter((value) => value !== null && value !== undefined);
    return { status: "ok", results: values };
  }

  async #sendWorkspaceSymbolRequest(name: string, server: LspServer): Promise<Array<LspWorkspaceSymbol>> {
    const result = await server.sendRequest((sender) =>
      sender.sendRequest(WorkspaceSymbolRequest.type, { query: name }),
    );
    if (result.status !== "ok") {
      return [];
    }
    return result.value ?? [];
  }

  async #syncDocument(file: string, servers: ReadonlyArray<LspServer>): Promise<SyncedFile> {
    const document = await this.#documents.readDocument(file);
    const results = await Promise.all(servers.map((server) => server.syncDocument(document)));

    const runningServers = servers.filter((_, index) => results[index].status === "ok");
    const unavailableServers = results
      .filter((result) => result.status === "unavailable")
      .map((result) => this.#buildServerFailure(result));
    const failedServers = results
      .filter((result) => result.status === "failed")
      .map((result) => this.#buildServerFailure(result));

    return { document, runningServers, unavailableServers, failedServers };
  }

  async #syncFile(file: string): Promise<SyncedFile> {
    const servers = await this.#manager.startServersForFile(file);
    return this.#syncDocument(file, servers);
  }

  async #waitForDiagnosedFile(
    file: string,
    { document, runningServers, unavailableServers, failedServers }: SyncedFile,
    deadline: number,
    timeoutMs: number,
  ): Promise<DiagnosedFile> {
    const results = await Promise.all(
      runningServers.map((server) => server.waitForDiagnostics(document.requestedUri, deadline)),
    );

    const failures: Array<ServerFailure> = [];
    for (const result of results) {
      if (result.status !== "ok") {
        failures.push(this.#buildServerFailure(result));
      } else if (!result.value) {
        failures.push({ serverID: result.serverID, reason: `did not respond within ${timeoutMs / 1000}s` });
      }
    }

    return {
      file,
      runningServerIDs: runningServers.map((server) => server.serverID),
      unavailableServers,
      diagnostics: this.#manager.getDiagnosticsForUri(document.requestedUri),
      failedServers: [...failures, ...failedServers],
    };
  }
}
