import { describe, expect, it } from "bun:test";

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
});
