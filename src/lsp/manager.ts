import type { Diagnostic, DocumentUri } from "vscode-languageserver-protocol";

import { LspDiagnostics } from "./diagnostics.ts";
import type { LspServerRegistry } from "./registry.ts";
import { LspServer } from "./server.ts";
import type { LspClientStarter, LspServerDefinition, LspServerStatus } from "./types.ts";
import type { LspWorkspaceFinder } from "./workspace.ts";

const SERVER_IDLE_CHECK_MAX_INTERVAL_MS = 60_000;

export class LspManager {
  readonly #clientStarter: LspClientStarter;
  readonly #idleTimeoutMs: number;
  readonly #registry: LspServerRegistry;
  readonly #serverStatusListeners = new Set<() => void>();
  readonly #serversByKey = new Map<string, LspServer>();
  readonly #workspaceFinder: LspWorkspaceFinder;

  #idleCheckTimer: ReturnType<typeof setInterval> | undefined;
  #isDisposed = false;

  constructor(
    idleTimeoutMs: number,
    registry: LspServerRegistry,
    workspaceFinder: LspWorkspaceFinder,
    clientStarter: LspClientStarter,
  ) {
    this.#idleTimeoutMs = idleTimeoutMs;
    this.#registry = registry;
    this.#workspaceFinder = workspaceFinder;
    this.#clientStarter = clientStarter;
  }

  getServerStatuses(): Array<LspServerStatus> {
    return this.#getServers()
      .map((server) => server.getStatus())
      .toSorted(
        (first, second) =>
          first.serverID.localeCompare(second.serverID) ||
          first.workspaceDirectory.localeCompare(second.workspaceDirectory),
      );
  }

  getDiagnosticsForUri(uri: DocumentUri): Array<Diagnostic> {
    const diagnostics = this.#getServers().flatMap((server) => server.getDiagnosticsForUri(uri));
    return LspDiagnostics.buildUniqueDiagnostics(diagnostics);
  }

  addServerStatusListener(listener: () => void): void {
    this.#serverStatusListeners.add(listener);
  }

  async startServersForFile(file: string): Promise<Array<LspServer>> {
    if (!this.#workspaceFinder.isFileInProjectDirectory(file)) {
      return [];
    }

    const definitions = this.#registry.getDefinitionsForFile(file);
    const directories = await Promise.all(
      definitions.map((definition) => definition.findWorkspaceDirectory(file, this.#workspaceFinder)),
    );
    // Checked after the lookup, because the manager can be disposed while it runs.
    if (this.#isDisposed) {
      return [];
    }
    this.#startIdleCheckTimer();

    const servers: Array<LspServer> = [];
    for (const [index, definition] of definitions.entries()) {
      const directory = directories[index];
      if (directory) {
        servers.push(this.#addServer(definition, directory));
      }
    }

    const now = Date.now();
    await Promise.all(servers.map((server) => server.start(now)));
    return servers;
  }

  async dispose(): Promise<void> {
    this.#isDisposed = true;
    clearInterval(this.#idleCheckTimer);
    this.#serverStatusListeners.clear();

    await Promise.all(this.#getServers().map((server) => server.dispose()));
    this.#serversByKey.clear();
  }

  #getServers(): Array<LspServer> {
    return [...this.#serversByKey.values()];
  }

  #getServerKey(definition: LspServerDefinition, directory: string): string {
    return `${definition.id}\0${directory}`;
  }

  #startIdleCheckTimer(): void {
    if (this.#idleTimeoutMs <= 0 || this.#idleCheckTimer) {
      return;
    }
    const intervalMs = Math.min(SERVER_IDLE_CHECK_MAX_INTERVAL_MS, this.#idleTimeoutMs);
    this.#idleCheckTimer = setInterval(() => void this.#stopIdleServers(Date.now()), intervalMs);
  }

  async #stopIdleServers(now: number): Promise<void> {
    const idleServers = this.#getServers().filter((server) => server.isIdle(now, this.#idleTimeoutMs));
    await Promise.all(idleServers.map((server) => server.stop()));
  }

  #addServer(definition: LspServerDefinition, directory: string): LspServer {
    const key = this.#getServerKey(definition, directory);
    const existing = this.#serversByKey.get(key);
    if (existing) {
      return existing;
    }

    const server = new LspServer(definition, directory, this.#clientStarter);
    server.addStatusListener(() => {
      for (const listener of this.#serverStatusListeners) {
        listener();
      }
    });
    this.#serversByKey.set(key, server);
    return server;
  }
}
