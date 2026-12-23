import type { Diagnostic, DocumentUri, ServerCapabilities } from "vscode-languageserver-protocol";

import type { LspClient } from "./client.ts";
import type {
  LspClientExit,
  LspClientStarter,
  LspDiagnosticsListener,
  LspDocument,
  LspRequestSender,
  LspServerDefinition,
  LspServerResult,
  LspServerState,
  LspServerStatus,
} from "./types.ts";

// After a crash or a failed start, the server starts again on its next use once the delay passed. One delay per retry.
const SERVER_RETRY_DELAYS_MS: ReadonlyArray<number> = [0, 10_000, 60_000];
const SERVER_STATE_TRANSITIONS: Readonly<Record<LspServerState, Partial<Record<LspServerEvent, LspServerState>>>> = {
  idle: { launched: "starting", disposed: "stopped" },
  starting: {
    initialized: "ready",
    notFound: "unavailable",
    errored: "retrying",
    failureLimitReached: "failed",
    disposed: "stopped",
  },
  ready: { errored: "retrying", failureLimitReached: "failed", idleTimeoutReached: "idle", disposed: "stopped" },
  retrying: { launched: "starting", disposed: "stopped" },
  failed: { disposed: "stopped" },
  unavailable: { disposed: "stopped" },
  stopped: {},
};

type LspServerEvent =
  | "launched"
  | "initialized"
  | "notFound"
  | "errored"
  | "failureLimitReached"
  | "idleTimeoutReached"
  | "disposed";

export class LspServer {
  readonly serverID: string;
  readonly workspaceDirectory: string;
  readonly #clientStarter: LspClientStarter;
  readonly #definition: LspServerDefinition;
  readonly #diagnosticsListeners = new Set<LspDiagnosticsListener>();
  readonly #statusListeners = new Set<() => void>();

  #client: LspClient | undefined;
  #clientStartup: Promise<void> | undefined;
  #failureCount = 0;
  #lastUsedAt = 0;
  #reason: string | undefined;
  #retryAt = 0;
  #state: LspServerState = "idle";

  constructor(definition: LspServerDefinition, directory: string, clientStarter: LspClientStarter) {
    this.serverID = definition.id;
    this.workspaceDirectory = directory;
    this.#definition = definition;
    this.#clientStarter = clientStarter;
  }

  getStatus(): LspServerStatus {
    return {
      serverID: this.serverID,
      workspaceDirectory: this.workspaceDirectory,
      state: this.#state,
      reason: this.#reason,
    };
  }

  getDiagnosticsForUri(uri: DocumentUri): Array<Diagnostic> {
    return this.#client?.getDiagnosticsForUri(uri) ?? [];
  }

  isCapabilitySupported(capability: keyof ServerCapabilities): boolean {
    return this.#client?.isCapabilitySupported(capability) ?? false;
  }

  isIdle(now: number, idleTimeoutMs: number): boolean {
    return this.#state === "ready" && !this.#clientStartup && now - this.#lastUsedAt > idleTimeoutMs;
  }

  addDiagnosticsListener(listener: LspDiagnosticsListener): void {
    this.#diagnosticsListeners.add(listener);
  }

  removeDiagnosticsListener(listener: LspDiagnosticsListener): void {
    this.#diagnosticsListeners.delete(listener);
  }

  addStatusListener(listener: () => void): void {
    this.#statusListeners.add(listener);
  }

  sendRequest<T>(send: (sender: LspRequestSender) => Promise<T>): Promise<LspServerResult<T>> {
    return this.#sendToClient(send);
  }

  async start(now: number): Promise<LspServerResult<void>> {
    this.#lastUsedAt = now;

    if (this.#isStartAllowed(now)) {
      this.#clientStartup ??= this.#startClient().finally(() => {
        this.#clientStartup = undefined;
      });
    }
    await this.#clientStartup;

    return this.#buildResult(undefined);
  }

  async stop(): Promise<void> {
    const client = this.#client;
    if (!client) {
      return;
    }

    this.#client = undefined;
    this.#recordEvent("idleTimeoutReached");
    await client.dispose();
  }

  async syncDocument(document: LspDocument): Promise<LspServerResult<void>> {
    return this.#sendToClient((client) => client.syncDocument(document));
  }

  async waitForDiagnostics(uri: DocumentUri, deadline: number): Promise<LspServerResult<boolean>> {
    const result = await this.#sendToClient((client) => client.waitForDiagnostics(uri, deadline));
    // A server that crashed during the wait is reported with its crash, not as slow.
    if (result.status === "ok" && !this.#client) {
      return this.#buildResult(false);
    }
    return result;
  }

  async dispose(): Promise<void> {
    const client = this.#client;
    this.#client = undefined;
    this.#recordEvent("disposed");
    this.#statusListeners.clear();
    this.#diagnosticsListeners.clear();

    await client?.dispose();
  }

  #isStartAllowed(now: number): boolean {
    return this.#state === "idle" || (this.#state === "retrying" && now >= this.#retryAt);
  }

  #buildResult<T>(value: T): LspServerResult<T> {
    if (this.#state === "ready") {
      return { serverID: this.serverID, status: "ok", value };
    }
    return this.#buildFailure();
  }

  #buildFailure(): LspServerResult<never> {
    const reason = this.#reason ?? this.#state;
    if (this.#state === "retrying" || this.#state === "failed") {
      return { serverID: this.serverID, status: "failed", reason };
    }
    return { serverID: this.serverID, status: "unavailable", reason };
  }

  #formatErrorReason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  #formatRetry(retryDelayMs: number): string {
    const retryCount = `${this.#failureCount}/${SERVER_RETRY_DELAYS_MS.length}`;
    if (retryDelayMs === 0) {
      return `retrying on next use, ${retryCount}`;
    }
    return `retrying in ${retryDelayMs / 1000}s, ${retryCount}`;
  }

  async #startClient(): Promise<void> {
    this.#recordEvent("launched");

    try {
      const result = await this.#clientStarter(this.#definition, this.workspaceDirectory);
      if (result.status === "unavailable") {
        this.#recordEvent("notFound", result.reason);
        return;
      }

      const { client } = result;
      // A server that finished starting after the plugin was disposed would otherwise keep running.
      if (this.#state === "stopped") {
        await client.dispose();
        return;
      }

      this.#client = client;
      client.addDiagnosticsListener((uri, previous, current) => {
        for (const listener of this.#diagnosticsListeners) {
          listener(uri, previous, current);
        }
      });
      void client.exited.then((exit) => this.#recordClientExit(client, exit));
      this.#recordEvent("initialized");
    } catch (error) {
      this.#recordFailure(`failed to start: ${this.#formatErrorReason(error)}`, Date.now());
    }
  }

  #recordClientExit(client: LspClient, { isExpected }: LspClientExit): void {
    if (this.#client !== client || isExpected) {
      return;
    }

    this.#client = undefined;
    this.#recordFailure("crashed", Date.now());
  }

  #recordFailure(failure: string, now: number): void {
    this.#failureCount += 1;
    const retryDelayMs = SERVER_RETRY_DELAYS_MS[this.#failureCount - 1];
    if (retryDelayMs === undefined) {
      this.#recordEvent("failureLimitReached", `${failure} (gave up after ${this.#failureCount} failures)`);
      return;
    }

    this.#retryAt = now + retryDelayMs;
    this.#recordEvent("errored", `${failure} (${this.#formatRetry(retryDelayMs)})`);
  }

  #recordEvent(event: LspServerEvent, reason?: string): void {
    const nextState = SERVER_STATE_TRANSITIONS[this.#state][event];
    if (!nextState) {
      return;
    }

    this.#state = nextState;
    this.#reason = reason;
    for (const listener of this.#statusListeners) {
      listener();
    }
  }

  async #sendToClient<T>(send: (client: LspClient) => Promise<T>): Promise<LspServerResult<T>> {
    const client = this.#client;
    if (!client) {
      return this.#buildFailure();
    }

    try {
      return { serverID: this.serverID, status: "ok", value: await send(client) };
    } catch (error) {
      return { serverID: this.serverID, status: "failed", reason: this.#formatErrorReason(error) };
    }
  }
}
