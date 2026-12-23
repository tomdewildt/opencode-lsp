import { describe, expect, it } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { InitializeRequest, ShutdownRequest } from "vscode-languageserver-protocol";
import type { InitializeResult } from "vscode-languageserver-protocol";

import { LspProcessConnection } from "../../src/lsp/connection.ts";
import { startFakeServerConnection } from "../fixtures/server.ts";

describe("LspProcessConnection", () => {
  it("sends a request to the spawned process and returns its answer", async () => {
    // Arrange
    const connection = await startFakeServerConnection("answer");

    // Act
    const initializeResult = await connection.sendRequest<InitializeResult>(InitializeRequest.method, {
      processId: null,
      rootUri: null,
      capabilities: {},
    });

    // Assert
    expect(initializeResult.capabilities.textDocumentSync).toBe(1);
    await connection.dispose();
  });

  it("sends a request without params", async () => {
    // Arrange
    const connection = await startFakeServerConnection("answer");

    // Act
    const shutdownResult = await connection.sendRequest(ShutdownRequest.method);

    // Assert
    expect(shutdownResult).toBeNull();
    await connection.dispose();
  });

  it("resolves exited with the exit code when the process exits early", async () => {
    // Arrange
    const connection = await startFakeServerConnection("die");

    // Act
    const exit = await connection.exited;

    // Assert
    expect(exit).toEqual({ code: 3 });
  });

  it("rejects the start when the command does not exist", async () => {
    // Act
    const start = LspProcessConnection.start({ command: ["/nonexistent/fake-lsp"] }, import.meta.dir);

    // Assert
    await expect(start).rejects.toThrow();
  });

  it("ends the process on dispose", async () => {
    // Arrange
    const connection = await startFakeServerConnection("answer");

    // Act
    await connection.dispose();

    // Assert
    expect(await connection.exited).toEqual({ code: 0 });
  });

  it("kills a process that does not exit on dispose", async () => {
    // Arrange
    const connection = await startFakeServerConnection("hang");

    // Act
    await connection.dispose();

    // Assert
    expect(await connection.exited).toEqual({ code: null });
  });

  it.each(["answer", "hang"] as const)(
    "kills the child processes of a server that exits on dispose (%s)",
    async (mode) => {
      // Arrange
      const childPidFile = path.join(await mkdtemp(path.join(tmpdir(), "opencode-lsp-child-")), "pid");
      const connection = await startFakeServerConnection(mode, { FAKE_CHILD_PID_FILE: childPidFile });
      const childPid = await waitForChildPid(childPidFile);

      // Act
      await connection.dispose();

      // Assert
      expect(await waitForProcessExit(childPid)).toBe(true);
    },
  );
});

async function waitForChildPid(childPidFile: string): Promise<number> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const pid = await readFile(childPidFile, "utf8").catch(() => "");
    if (pid) {
      return Number(pid);
    }
    await Bun.sleep(20);
  }
  throw new Error("the fake server did not start its child process");
}

async function waitForProcessExit(pid: number): Promise<boolean> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (!isProcessRunning(pid)) {
      return true;
    }
    await Bun.sleep(20);
  }
  process.kill(pid, "SIGKILL");
  return false;
}

function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
