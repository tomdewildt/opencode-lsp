import type { Diagnostic, DocumentUri, ServerCapabilities } from "vscode-languageserver-protocol";

import { LspClient } from "../../src/lsp/client.ts";
import type {
  LspClientExit,
  LspClientStartResult,
  LspDiagnosticsListener,
  LspDocument,
  LspProtocolConfig,
  LspServerDefinition,
} from "../../src/lsp/types.ts";
import { FakeLspConnection } from "./connection.ts";

type FakeStartResult = "ok" | "unavailable" | "failed";

export const FAKE_WORKSPACE_DIRECTORY = "/project";
export const FAKE_FILE_URI = "file:///project/src/app.ts";

export class FakeLspClient {
  readonly diagnosticsByUri = new Map<DocumentUri, Array<Diagnostic>>();
  readonly exited: Promise<LspClientExit>;
  readonly syncedDocuments: Array<LspDocument> = [];
  readonly #diagnosticsListeners = new Set<LspDiagnosticsListener>();

  // oxlint-disable-next-line quality/no-unknown-returns
  answerRequest: (method: string, params: unknown) => Promise<unknown> = async () => {
    throw new Error("FakeLspClient does not answer requests");
  };
  capabilities: ServerCapabilities = { hoverProvider: true };
  isDisposed = false;
  isSettled = true;
  #resolveExited: (exit: LspClientExit) => void = () => undefined;

  constructor() {
    this.exited = new Promise((resolve) => {
      this.#resolveExited = resolve;
    });
  }

  getDiagnosticsForUri(uri: DocumentUri): Array<Diagnostic> {
    return this.diagnosticsByUri.get(uri) ?? [];
  }

  isCapabilitySupported(capability: keyof ServerCapabilities): boolean {
    return Boolean(this.capabilities[capability]);
  }

  addDiagnosticsListener(listener: LspDiagnosticsListener): void {
    this.#diagnosticsListeners.add(listener);
  }

  recordDiagnostics(uri: DocumentUri, diagnostics: Array<Diagnostic>): void {
    const previous = this.getDiagnosticsForUri(uri);
    this.diagnosticsByUri.set(uri, diagnostics);
    for (const listener of this.#diagnosticsListeners) {
      listener(uri, previous, diagnostics);
    }
  }

  sendExit(isExpected = false): void {
    this.#resolveExited({ isExpected });
  }

  async syncDocument(document: LspDocument): Promise<void> {
    this.syncedDocuments.push(document);
  }

  // oxlint-disable-next-line quality/no-unknown-returns
  sendRequest(type: { method: string }, params: unknown): Promise<unknown> {
    return this.answerRequest(type.method, params);
  }

  async waitForDiagnostics(_uri: DocumentUri, _deadline: number): Promise<boolean> {
    return this.isSettled;
  }

  async dispose(): Promise<void> {
    this.isDisposed = true;
    this.sendExit(true);
  }
}

export class FakeLspClientStarter {
  readonly clients: Array<FakeLspClient> = [];
  readonly startedServerIDs: Array<string> = [];

  nextResult: FakeStartResult = "ok";
  startGate: Promise<void> = Promise.resolve();

  readonly startClient = async (definition: LspServerDefinition): Promise<LspClientStartResult> => {
    this.startedServerIDs.push(definition.id);
    await this.startGate;

    if (this.nextResult === "unavailable") {
      return { status: "unavailable", reason: `${definition.id} not found` };
    }
    if (this.nextResult === "failed") {
      throw new Error("initialize failed");
    }

    const client = new FakeLspClient();
    this.clients.push(client);
    return { status: "ok", client: client as unknown as LspClient };
  };

  // The server records the exit asynchronously, after `exited` resolves.
  async sendCrash(): Promise<void> {
    this.clients.at(-1)?.sendExit();
    await Bun.sleep(0);
  }
}

export function buildFakeDocument(text: string, version = 0, overrides: Partial<LspDocument> = {}): LspDocument {
  return { requestedUri: FAKE_FILE_URI, resolvedUri: FAKE_FILE_URI, version, text, ...overrides };
}

export async function startFakeClient(
  capabilities: ServerCapabilities = {},
  config: LspProtocolConfig = {},
): Promise<{ client: LspClient; connection: FakeLspConnection }> {
  const connection = new FakeLspConnection({ initialize: () => ({ capabilities }) });
  const client = await LspClient.start(config, FAKE_WORKSPACE_DIRECTORY, connection);
  return { client, connection };
}
