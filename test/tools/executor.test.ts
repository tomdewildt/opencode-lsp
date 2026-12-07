import { afterEach, describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { RequestType, SymbolKind } from "vscode-languageserver-protocol";

import { LspDocumentStore } from "../../src/lsp/documents.ts";
import { LegacyLspManager } from "../../src/lsp/legacy.ts";
import { LspManager } from "../../src/lsp/manager.ts";
import { LspServerRegistry } from "../../src/lsp/registry.ts";
import type { LspServerDefinition } from "../../src/lsp/types.ts";
import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { parseOptions } from "../../src/options.ts";
import { OpencodeLspService } from "../../src/service.ts";
import type { ToolDefinition } from "../../src/tools/definitions/tool.ts";
import { executeTool, formatUnsupportedMessage } from "../../src/tools/executor.ts";
import { DEFAULT_TOOL_DEFINITIONS } from "../../src/tools/registry.ts";
import { FakeLspClientStarter } from "../fixtures/client.ts";
import { writeFakeProject } from "../fixtures/project.ts";
import { FAKE_TOOL_CONTEXT } from "../fixtures/tool-api.ts";

const MANAGERS: LegacyLspManager[] = [];

const FAILING_TOOL_DEFINITION: ToolDefinition = {
  name: "fake_failing",
  capability: "hoverProvider",
  description: "Sends a request the fake server does not know.",
  kind: "file",
  request: (client) => client.sendRequest(new RequestType<null, unknown, void>("fake/unknown"), null),
};

function getToolDefinition(name: string): ToolDefinition {
  return DEFAULT_TOOL_DEFINITIONS.find((toolDefinition) => toolDefinition.name === name)!;
}

function buildFakeDefinition(id: string, extension: string): LspServerDefinition {
  return {
    id,
    extensions: [extension],
    findWorkspaceDirectory: async (_file, finder) => finder.directory,
    findLaunchConfig: async () => ({ status: "unavailable", reason: "started by the fake starter" }),
  };
}

async function createManager(contentByPath: Record<string, string>) {
  const projectDirectory = await writeFakeProject(contentByPath);
  const starter = new FakeLspClientStarter();
  const definitions = [buildFakeDefinition("fake-push", ".ts"), buildFakeDefinition("fake-pull", ".py")];
  const lspManager = new LspManager(
    0,
    new LspServerRegistry(definitions, parseOptions({})),
    new LspWorkspaceFinder(projectDirectory),
    starter.startClient,
  );
  const documents = new LspDocumentStore(
    async (file) => file,
    (file) => readFile(file, "utf8"),
  );
  const service = new OpencodeLspService(lspManager, documents);
  const manager = new LegacyLspManager(projectDirectory, 500, lspManager, documents, service);
  MANAGERS.push(manager);
  return { manager, projectDirectory, starter };
}

function runTool(toolDefinition: ToolDefinition, input: object, manager: LegacyLspManager, projectDirectory: string) {
  return executeTool(toolDefinition, input, FAKE_TOOL_CONTEXT, manager, projectDirectory, {} as never);
}

afterEach(async () => {
  await Promise.all(MANAGERS.splice(0).map((manager) => manager.dispose()));
});

describe("executeTool", () => {
  it("only asks the servers of the given file for workspace symbols", async () => {
    // Arrange
    const { manager, projectDirectory, starter } = await createManager({ "main.ts": "a\n", "main.py": "a\n" });
    for (const file of ["main.ts", "main.py"]) {
      await manager.syncFileToServers(path.join(projectDirectory, file), false);
    }
    starter.clients.forEach((client, index) => {
      const uri = pathToFileURL(path.join(projectDirectory, index === 0 ? "main.ts" : "main.py")).href;
      const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
      client.capabilities = { workspaceSymbolProvider: true };
      client.answerRequest = async () => [{ name: "a", kind: SymbolKind.Variable, location: { uri, range } }];
    });
    const workspaceSymbols = getToolDefinition("lsp_workspace_symbols");

    // Act
    const toolResult = await runTool(workspaceSymbols, { path: "main.py", query: "" }, manager, projectDirectory);

    // Assert
    expect(String(toolResult.content)).toContain("main.py");
    expect(String(toolResult.content)).not.toContain("main.ts");
  });

  it("reports a failed request instead of an empty result", async () => {
    // Arrange
    const { manager, projectDirectory } = await createManager({ "main.ts": "a\n" });

    // Act
    const toolResult = runTool(FAILING_TOOL_DEFINITION, { path: "main.ts" }, manager, projectDirectory);

    // Assert
    await expect(toolResult).rejects.toThrow("LSP request failed (fake-push: ");
  });
});

describe("formatUnsupportedMessage", () => {
  it("names the running servers when none of them support the feature", () => {
    // Act
    const unsupportedMessage = formatUnsupportedMessage(
      "hoverProvider",
      [{ serverID: "oxlint" }],
      [{ serverID: "typescript", reason: "typescript not installed in project" }],
    );

    // Assert
    expect(unsupportedMessage).toBe(
      "No running LSP server for this file supports hover (running: oxlint). Not available: typescript: typescript not installed in project.",
    );
  });

  it("says no server is available when nothing runs for the file", () => {
    // Act
    const unsupportedMessage = formatUnsupportedMessage("definitionProvider", [], []);

    // Assert
    expect(unsupportedMessage).toBe("No LSP server available for this file type.");
  });
});
