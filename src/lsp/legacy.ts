import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { Diagnostic, DocumentUri, RequestType, ServerCapabilities } from "vscode-languageserver-protocol";

import type { OpencodeLspService } from "../service.ts";
import type { PluginSnapshot, ServerState } from "../shared.ts";
import type { LspDocumentStore } from "./documents.ts";
import type { LspManager } from "./manager.ts";
import type { LspServer } from "./server.ts";
import type { LspServerState } from "./types.ts";

// Temporary: the manager and client API the tools, hooks and sidebar still call, on top of the new LSP layer.
// It goes away once they move to the service.

export interface ServerFailure {
  serverID: string;
  reason: string;
}

export interface SyncFileToServersResult {
  clients: LegacyLspClient[];
  unavailableServers: ServerFailure[];
  failures: ServerFailure[];
}

const LEGACY_STATE_BY_STATE: Readonly<Record<LspServerState, ServerState>> = {
  idle: "idle",
  starting: "starting",
  ready: "connected",
  crashed: "error",
  failed: "error",
  unavailable: "unavailable",
  stopped: "idle",
};

export class LegacyLspClient {
  readonly serverID: string;
  readonly #documents: LspDocumentStore;
  readonly #server: LspServer;

  constructor(server: LspServer, documents: LspDocumentStore) {
    this.serverID = server.serverID;
    this.#server = server;
    this.#documents = documents;
  }

  hasCapability(capability: keyof ServerCapabilities): boolean {
    return this.#server.isCapabilitySupported(capability);
  }

  async sendRequest<Params, Result>(
    type: RequestType<Params, Result, unknown>,
    params: Params,
  ): Promise<Result | null> {
    const result = await this.#server.sendRequest((sender) => sender.sendRequest(type, params as never));
    if (result.status !== "ok") {
      throw new Error(result.reason);
    }
    return result.value as Result | null;
  }

  async syncFile(file: string, _text: string, _waitForDiagnostics: boolean): Promise<boolean> {
    await this.#server.syncDocument(await this.#documents.readDocument(file));
    return true;
  }
}

export class LegacyLspManager {
  readonly #clientsByServer = new WeakMap<LspServer, LegacyLspClient>();
  readonly #diagnosticsByUri = new Map<DocumentUri, Diagnostic[]>();
  readonly #diagnosticsTimeoutMs: number;
  readonly #documents: LspDocumentStore;
  readonly #manager: LspManager;
  readonly #projectDirectory: string;
  readonly #service: OpencodeLspService;

  constructor(
    projectDirectory: string,
    diagnosticsTimeoutMs: number,
    manager: LspManager,
    documents: LspDocumentStore,
    service: OpencodeLspService,
  ) {
    this.#projectDirectory = projectDirectory;
    this.#diagnosticsTimeoutMs = diagnosticsTimeoutMs;
    this.#manager = manager;
    this.#documents = documents;
    this.#service = service;
  }

  getDiagnostics(): Map<string, Diagnostic[]> {
    return new Map([...this.#diagnosticsByUri].map(([uri, diagnostics]) => [fileURLToPath(uri), diagnostics]));
  }

  getDiagnosticsForFile(file: string): Diagnostic[] {
    return this.#manager.getDiagnosticsForUri(pathToFileURL(file).href);
  }

  getPluginSnapshot(): PluginSnapshot {
    return {
      enabled: true,
      servers: this.#manager.getServerStatuses().map((status) => ({
        id: status.serverID,
        workspaceDirectory: path.relative(this.#projectDirectory, status.workspaceDirectory) || ".",
        state: LEGACY_STATE_BY_STATE[status.state],
        ...(status.reason ? { reason: status.reason } : {}),
      })),
    };
  }

  addServerChangeListener(listener: () => void): void {
    this.#manager.addServerStatusListener(listener);
  }

  async syncFileToServers(file: string, waitForDiagnostics: boolean): Promise<SyncFileToServersResult> {
    const failures = waitForDiagnostics ? await this.#diagnoseFile(file) : await this.#syncFile(file);
    const servers = await this.#manager.startServersForFile(file);
    const statuses = servers.map((server) => server.getStatus());

    return {
      clients: servers
        .filter((_, index) => statuses[index]!.state === "ready")
        .map((server) => this.#getClient(server)),
      unavailableServers: statuses
        .filter((status) => status.state === "unavailable")
        .map((status) => ({ serverID: status.serverID, reason: status.reason ?? status.state })),
      failures,
    };
  }

  async dispose(): Promise<void> {
    await this.#manager.dispose();
  }

  async #diagnoseFile(file: string): Promise<ServerFailure[]> {
    const options = { timeoutMs: this.#diagnosticsTimeoutMs, shouldReportRelatedFiles: false };
    const { diagnosedFiles } = await this.#service.diagnoseFiles([file], options);
    return diagnosedFiles[0]?.failedServers ?? [];
  }

  #getClient(server: LspServer): LegacyLspClient {
    let client = this.#clientsByServer.get(server);
    if (!client) {
      client = new LegacyLspClient(server, this.#documents);
      this.#clientsByServer.set(server, client);
      server.addDiagnosticsListener((uri, _previous, current) => this.#diagnosticsByUri.set(uri, [...current]));
    }
    return client;
  }

  async #syncFile(file: string): Promise<ServerFailure[]> {
    await this.#service.syncFiles([file]);
    return [];
  }
}
