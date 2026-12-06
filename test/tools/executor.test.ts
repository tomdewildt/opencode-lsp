import { afterEach, describe, expect, it } from "bun:test";
import path from "node:path";
import { RequestType } from "vscode-languageserver-protocol";
import { LspManager } from "../../src/lsp/manager.ts";
import type { ToolDefinition } from "../../src/tools/definitions/tool.ts";
import { executeTool, formatUnsupportedMessage } from "../../src/tools/executor.ts";
import { DEFAULT_TOOL_DEFINITIONS } from "../../src/tools/registry.ts";
import { createFakeProject } from "../fixtures/project.ts";
import { buildFakeServerDefinition } from "../fixtures/server.ts";
import { FAKE_TOOL_CONTEXT, FAKE_TOOL_PERMISSION } from "../fixtures/tool-api.ts";

const MANAGERS: LspManager[] = [];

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

async function createManager(contentByPath: Record<string, string>) {
  const projectDirectory = await createFakeProject(contentByPath);
  const manager = new LspManager(
    [buildFakeServerDefinition("push", [], [".ts"]), buildFakeServerDefinition("pull", [], [".py"])],
    projectDirectory,
    { idleTimeoutMs: 0, diagnosticsTimeoutMs: 500 },
  );
  MANAGERS.push(manager);
  return { manager, projectDirectory };
}

function runTool(toolDefinition: ToolDefinition, input: object, manager: LspManager, projectDirectory: string) {
  return executeTool(toolDefinition, input, FAKE_TOOL_CONTEXT, manager, projectDirectory, FAKE_TOOL_PERMISSION);
}

afterEach(async () => {
  await Promise.all(MANAGERS.splice(0).map((manager) => manager.dispose()));
});

describe("executeTool", () => {
  it("only asks the servers of the given file for workspace symbols", async () => {
    // Arrange
    const { manager, projectDirectory } = await createManager({ "main.ts": "a\n", "main.py": "a\n" });
    await manager.syncFileToServers(path.join(projectDirectory, "main.ts"), false);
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
