import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";

import type { CancellationToken, MessageConnection } from "vscode-jsonrpc/node";
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from "vscode-jsonrpc/node";

import type { LspProcessConfig } from "./types.ts";

const PROCESS_EXIT_TIMEOUT_MS = 1000;
// Windows has no process groups, so there only the server process itself is killed.
const IS_PROCESS_GROUP_SUPPORTED = process.platform !== "win32";

export interface LspConnection {
  readonly exited: Promise<LspConnectionExit>;
  sendNotification(method: string, params?: unknown): Promise<void>;
  sendRequest<R>(method: string, params?: unknown, token?: CancellationToken): Promise<R>;
  onNotification<P>(method: string, handler: (params: P) => void): void;
  // oxlint-disable-next-line quality/no-unknown-returns
  onRequest<P>(method: string, handler: (params: P) => unknown): void;
  dispose(): Promise<void>;
}

export interface LspConnectionExit {
  code: number | null;
}

export class LspProcessConnection implements LspConnection {
  readonly #subprocess: ChildProcessWithoutNullStreams;
  readonly exited: Promise<LspConnectionExit>;
  readonly #connection: MessageConnection;

  static async start(config: LspProcessConfig, directory: string): Promise<LspProcessConnection> {
    const [command, ...args] = config.command;
    // Its own process group holds every process the server starts, so they can be killed with it.
    const subprocess = spawn(command, args, {
      cwd: directory,
      env: { ...process.env, ...config.env },
      stdio: "pipe",
      detached: IS_PROCESS_GROUP_SUPPORTED,
      windowsHide: true,
    });
    subprocess.stderr.resume();

    const connection = new LspProcessConnection(subprocess);
    await new Promise<void>((resolve, reject) => {
      subprocess.once("spawn", resolve);
      subprocess.once("error", reject);
    });
    return connection;
  }

  private constructor(subprocess: ChildProcessWithoutNullStreams) {
    this.#subprocess = subprocess;
    this.exited = new Promise((resolve) => {
      subprocess.once("exit", (code) => {
        // Processes the server started outlive it, also when it crashed.
        this.#killProcessGroup();
        resolve({ code });
      });
    });

    this.#connection = createMessageConnection(
      new StreamMessageReader(subprocess.stdout),
      new StreamMessageWriter(subprocess.stdin),
    );
    this.#connection.listen();
  }

  sendNotification(method: string, params?: unknown): Promise<void> {
    if (params === undefined) {
      return this.#connection.sendNotification(method);
    }
    return this.#connection.sendNotification(method, params);
  }

  sendRequest<R>(method: string, params?: unknown, token?: CancellationToken): Promise<R> {
    const args: Array<unknown> = [];
    if (params !== undefined) {
      args.push(params);
    }
    if (token) {
      args.push(token);
    }
    return this.#connection.sendRequest<R>(method, ...args);
  }

  onNotification<P>(method: string, handler: (params: P) => void): void {
    this.#connection.onNotification(method, (params: P) => handler(params));
  }

  // oxlint-disable-next-line quality/no-unknown-returns
  onRequest<P>(method: string, handler: (params: P) => unknown): void {
    this.#connection.onRequest(method, (params: P) => handler(params));
  }

  async dispose(): Promise<void> {
    this.#connection.end();
    this.#connection.dispose();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), PROCESS_EXIT_TIMEOUT_MS);
    });
    const result = await Promise.race([this.exited, timeout]);
    clearTimeout(timer);

    if (result === "timeout") {
      this.#killProcessGroup();
    }
  }

  #killProcessGroup(): void {
    if (!IS_PROCESS_GROUP_SUPPORTED || this.#subprocess.pid === undefined) {
      this.#subprocess.kill("SIGKILL");
      return;
    }

    try {
      process.kill(-this.#subprocess.pid, "SIGKILL");
    } catch {
      // Every process in the group already exited.
    }
  }
}
