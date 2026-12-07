import type { Diagnostic, DocumentUri, ServerCapabilities } from "vscode-languageserver-protocol";

import type { LspClient } from "../../src/lsp/client.ts";
import type {
  LspClientExit,
  LspClientStartResult,
  LspDiagnosticsListener,
  LspDocument,
  LspServerDefinition,
} from "../../src/lsp/types.ts";

type FakeStartResult = "ok" | "unavailable" | "failed";

export class FakeLspClient {
  readonly diagnosticsByUri = new Map<DocumentUri, Diagnostic[]>();
  readonly exited: Promise<LspClientExit>;
  readonly syncedDocuments: LspDocument[] = [];
  readonly #diagnosticsListeners = new Set<LspDiagnosticsListener>();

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

  getDiagnosticsForUri(uri: DocumentUri): Diagnostic[] {
    return this.diagnosticsByUri.get(uri) ?? [];
  }

  isCapabilitySupported(capability: keyof ServerCapabilities): boolean {
    return Boolean(this.capabilities[capability]);
  }

  addDiagnosticsListener(listener: LspDiagnosticsListener): void {
    this.#diagnosticsListeners.add(listener);
  }

  recordDiagnostics(uri: DocumentUri, diagnostics: Diagnostic[]): void {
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
  readonly clients: FakeLspClient[] = [];
  readonly startedServerIDs: string[] = [];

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
}
