import { describe, expect, it } from "bun:test";
import path from "node:path";

import { parseOptions } from "../../src/options.ts";
import { DEFAULT_TOOL_DEFINITIONS, registerTools } from "../../src/tools/registry.ts";
import type { ToolDefinition } from "../../src/tools/tool.ts";
import { buildFakeDiagnostic } from "../fixtures/diagnostics.ts";
import { writeFakeProject } from "../fixtures/project.ts";
import { buildFakeDiagnosedFile, FakeOpencodeLspService } from "../fixtures/service.ts";
import { buildFakeWorkspaceSymbol } from "../fixtures/symbols.ts";
import { buildFakeToolApi, FAKE_TOOL_CONTEXT } from "../fixtures/tool-api.ts";

interface FakeToolsSetup {
  definitions?: readonly ToolDefinition[];
  permission?: object;
  rawOptions?: object;
}

async function registerFakeTools({
  definitions = DEFAULT_TOOL_DEFINITIONS,
  permission = {},
  rawOptions = {},
}: FakeToolsSetup = {}) {
  const projectDirectory = await writeFakeProject({ "src/a.ts": "", "src/b.ts": "" });
  const service = new FakeOpencodeLspService();
  const { toolApi, getRegisteredTools } = buildFakeToolApi();
  await registerTools(
    definitions,
    projectDirectory,
    parseOptions(rawOptions),
    toolApi,
    service.getService(),
    permission as never,
  );

  const sendToolRequest = async (toolName: string, input: object): Promise<string> => {
    const tool = getRegisteredTools().find(({ name }) => name === toolName)!;
    const result = await tool.execute(input as never, FAKE_TOOL_CONTEXT);
    return String(result.content);
  };

  return { projectDirectory, service, getRegisteredTools, sendToolRequest };
}

describe("registerTools", () => {
  it("registers the given tools with their input schema, options and descriptions", async () => {
    // Arrange
    const definitions = DEFAULT_TOOL_DEFINITIONS.filter(({ name }) =>
      ["lsp_hover", "lsp_document_symbols"].includes(name),
    );

    // Act
    const { getRegisteredTools } = await registerFakeTools({ definitions });

    // Assert
    const [hoverTool, documentSymbolsTool] = getRegisteredTools();
    expect(getRegisteredTools().map(({ name }) => name)).toEqual(["lsp_hover", "lsp_document_symbols"]);
    expect(hoverTool!.description).toContain("or `symbol` to look the symbol up by name.");
    expect(documentSymbolsTool!.description).not.toContain("`symbol`");
    expect(documentSymbolsTool!.description).toEndWith(
      "An error is returned when no language server handles the file type.",
    );
    expect(hoverTool!.options).toEqual({ codemode: false, permission: "lsp" });
  });

  it("skips the tools that are disabled in the options", async () => {
    // Act
    const { getRegisteredTools } = await registerFakeTools({
      rawOptions: { tools: { lsp_hover: { disabled: true } } },
    });

    // Assert
    const toolNames = getRegisteredTools().map(({ name }) => name);
    expect(toolNames).not.toContain("lsp_hover");
    expect(toolNames).toContain("lsp_definition");
  });

  it("asks for the lsp permission with the tool and file", async () => {
    // Arrange
    const permissionRequests: unknown[] = [];
    const permission = { assert: async (request: unknown) => void permissionRequests.push(request) };
    const { projectDirectory, sendToolRequest } = await registerFakeTools({ permission });

    // Act
    await sendToolRequest("lsp_document_symbols", { path: "src/a.ts" });

    // Assert
    expect(permissionRequests).toEqual([
      {
        sessionID: "session",
        agent: "agent",
        action: "lsp",
        resources: ["*"],
        save: ["*"],
        metadata: { tool: "lsp_document_symbols", path: path.join(projectDirectory, "src/a.ts") },
        source: { type: "tool", messageID: "message", id: "call" },
      },
    ]);
  });

  it("sends a 1-based position as a 0-based one", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = { status: "ok", results: [{ contents: "x" }] };

    // Act
    const content = await sendToolRequest("lsp_hover", { path: "src/a.ts", line: 3, character: 5 });

    // Assert
    expect(content).toBe(JSON.stringify([{ contents: "x" }], null, 2));
    expect(service.toolRequests).toEqual([
      {
        capability: "hoverProvider",
        input: { file: path.join(projectDirectory, "src/a.ts"), position: { line: 2, character: 4 } },
      },
    ]);
  });

  it("says no results were found", async () => {
    // Arrange
    const { sendToolRequest } = await registerFakeTools();

    // Act
    const content = await sendToolRequest("lsp_workspace_symbols", { path: "src/a.ts", query: "" });

    // Assert
    expect(content).toBe("No results found");
  });

  it("names where a symbol resolved to", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = {
      status: "ok",
      results: [],
      symbolLocation: { file: path.join(projectDirectory, "src/b.ts"), position: { line: 1, character: 16 } },
    };

    // Act
    const content = await sendToolRequest("lsp_hover", { path: "src/a.ts", symbol: "greet" });

    // Assert
    expect(content).toBe(`Resolved greet to ${path.join("src", "b.ts")}:2:17\n\nNo results found`);
    expect(service.toolRequests).toEqual([
      { capability: "hoverProvider", input: { file: path.join(projectDirectory, "src/a.ts"), symbol: "greet" } },
    ]);
  });

  it.each([
    ["a missing file", { path: "src/missing.ts", line: 1, character: 1 }, "File not found: "],
    [
      "neither symbol nor position",
      { path: "src/a.ts", line: 1 },
      "Pass either `symbol`, or both `line` and `character`.",
    ],
    ["a position below 1", { path: "src/a.ts", line: 0, character: 1 }, "`line` must be an integer of at least 1."],
    ["a path that is not a string", { path: 3 }, "`path` must be a string."],
  ])("rejects %s", async (_, input, expectedMessage) => {
    // Arrange
    const { sendToolRequest } = await registerFakeTools();

    // Act
    const request = sendToolRequest("lsp_hover", input);

    // Assert
    await expect(request).rejects.toThrow(expectedMessage);
  });

  it.each([
    [
      { status: "noSymbolServer" },
      "No running LSP server for this file can look symbols up by name. Pass line and character instead.",
    ],
    [
      { status: "symbolNotFound" },
      "No symbol named greet found. Check the spelling, or pass line and character instead.",
    ],
    [
      { status: "symbolNotAFile", uri: "jdt://Greet.class" },
      "greet is defined in jdt://Greet.class, which is not a file. Pass line and character instead.",
    ],
  ])("explains a symbol that does not resolve: %p", async (result, expectedMessage) => {
    // Arrange
    const { service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = result as never;

    // Act
    const request = sendToolRequest("lsp_hover", { path: "src/a.ts", symbol: "greet" });

    // Assert
    await expect(request).rejects.toThrow(expectedMessage);
  });

  it("lists at most 10 candidates of an ambiguous symbol with their container", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    const symbols = Array.from({ length: 12 }, (_, line) =>
      buildFakeWorkspaceSymbol("greet", `file://${projectDirectory}/src/a.ts`, line, "Greeter"),
    );
    service.toolRequestResult = { status: "symbolAmbiguous", symbols };

    // Act
    const request = sendToolRequest("lsp_hover", { path: "src/a.ts", symbol: "greet" });

    // Assert
    await expect(request).rejects.toThrow(
      "greet matches 12 symbols. Qualify it with its container or pass line and character:\n" +
        `- greet (in Greeter) at ${path.join("src", "a.ts")}:1:1\n`,
    );
    await expect(request).rejects.toThrow(
      `at ${path.join("src", "a.ts")}:10:1\n... and 2 more. Call lsp_workspace_symbols with query "greet" to page through all of them.`,
    );
  });

  it("pages workspace symbols and says how to read the next page", async () => {
    // Arrange
    const { service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = { status: "ok", results: Array.from({ length: 25 }, (_, index) => ({ index })) };

    // Act
    const firstPage = await sendToolRequest("lsp_workspace_symbols", { path: "src/a.ts", query: "" });
    const lastPage = await sendToolRequest("lsp_workspace_symbols", { path: "src/a.ts", query: "", offset: 20 });

    // Assert
    expect(firstPage).toContain('"index": 9');
    expect(firstPage).not.toContain('"index": 10');
    expect(firstPage).toEndWith("Showing 1-10 of 25 results. Call again with offset 10 for the next ones.");
    expect(lastPage).toContain('"index": 24');
    expect(lastPage).toEndWith("Showing 21-25 of 25 results.");
  });

  it("adds no page note when every workspace symbol fits", async () => {
    // Arrange
    const { service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = { status: "ok", results: [{ index: 0 }] };

    // Act
    const content = await sendToolRequest("lsp_workspace_symbols", { path: "src/a.ts", query: "" });

    // Assert
    expect(content).not.toContain("Showing");
  });

  it("pages the diagnostics of a file at the configured severity", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    const file = path.join(projectDirectory, "src/a.ts");
    const diagnostics = Array.from({ length: 60 }, (_, line) => buildFakeDiagnostic(`error ${line}`, 1, line));
    service.diagnosticsReport = { diagnosedFiles: [buildFakeDiagnosedFile({ file, diagnostics })], relatedFiles: [] };

    // Act
    const firstPage = await sendToolRequest("lsp_diagnostics", { path: "src/a.ts" });
    const secondPage = await sendToolRequest("lsp_diagnostics", { path: "src/a.ts", offset: 50, limit: 5 });

    // Assert
    expect(firstPage).toStartWith(`<diagnostics file="${file}">\nERROR [1:1] error 0\n`);
    expect(firstPage).not.toContain("error 50");
    expect(firstPage).toEndWith("Showing 1-50 of 60 errors. Call again with offset 50 for the next ones.");
    expect(secondPage).toContain("ERROR [51:1] error 50\n");
    expect(secondPage).not.toContain("error 55");
    expect(secondPage).toEndWith("Showing 51-55 of 60 errors. Call again with offset 55 for the next ones.");
    expect(service.diagnoseRequests[0]).toEqual({
      files: [file],
      options: { timeoutMs: 5000, shouldReportRelatedFiles: false },
    });
  });

  it("says a file has no diagnostics", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    const file = path.join(projectDirectory, "src/a.ts");
    service.diagnosticsReport = { diagnosedFiles: [buildFakeDiagnosedFile({ file })], relatedFiles: [] };

    // Act
    const content = await sendToolRequest("lsp_diagnostics", { path: "src/a.ts" });

    // Assert
    expect(content).toBe(`No LSP errors in ${path.join("src", "a.ts")}.`);
  });

  it("says a file has no diagnostics at the requested offset", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    const file = path.join(projectDirectory, "src/a.ts");
    const diagnostics = [buildFakeDiagnostic("Broken.", 1)];
    service.diagnosticsReport = { diagnosedFiles: [buildFakeDiagnosedFile({ file, diagnostics })], relatedFiles: [] };

    // Act
    const content = await sendToolRequest("lsp_diagnostics", { path: "src/a.ts", offset: 5 });

    // Assert
    expect(content).toBe(`No LSP errors at offset 5; ${path.join("src", "a.ts")} has 1.`);
  });

  it("reports that no server checks the file, naming the servers that are not available", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    service.diagnosticsReport = {
      diagnosedFiles: [
        buildFakeDiagnosedFile({
          file: path.join(projectDirectory, "src/a.ts"),
          runningServerIDs: [],
          unavailableServers: [{ serverID: "typescript", reason: "typescript-language-server not found" }],
        }),
      ],
      relatedFiles: [],
    };

    // Act
    const request = sendToolRequest("lsp_diagnostics", { path: "src/a.ts" });

    // Assert
    await expect(request).rejects.toThrow(
      "No LSP server available for this file type. Not available: typescript: typescript-language-server not found.",
    );
  });

  it("names the running and unavailable servers when none supports the request", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = {
      status: "unsupported",
      file: path.join(projectDirectory, "src/a.ts"),
      capability: "hoverProvider",
      runningServerIDs: ["eslint", "oxlint"],
      unavailableServers: [{ serverID: "typescript", reason: "typescript not found" }],
      failedServers: [],
    };

    // Act
    const request = sendToolRequest("lsp_hover", { path: "src/a.ts", line: 1, character: 1 });

    // Assert
    await expect(request).rejects.toThrow(
      "No running LSP server for this file supports hover (running: eslint, oxlint). Not available: typescript: typescript not found.",
    );
  });

  it("names the file a symbol resolved to when no server there supports the request", async () => {
    // Arrange
    const { projectDirectory, service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = {
      status: "unsupported",
      file: path.join(projectDirectory, "src/b.ts"),
      capability: "hoverProvider",
      runningServerIDs: [],
      unavailableServers: [],
      failedServers: [],
    };

    // Act
    const request = sendToolRequest("lsp_hover", { path: "src/a.ts", symbol: "greet" });

    // Assert
    await expect(request).rejects.toThrow(`No LSP server available for this file type. (${path.join("src", "b.ts")})`);
  });

  it("names every failed server when the request failed everywhere", async () => {
    // Arrange
    const { service, sendToolRequest } = await registerFakeTools();
    service.toolRequestResult = {
      status: "failed",
      failedServers: [
        { serverID: "eslint", reason: "timed out" },
        { serverID: "oxlint", reason: "crashed" },
      ],
    };

    // Act
    const request = sendToolRequest("lsp_document_symbols", { path: "src/a.ts" });

    // Assert
    await expect(request).rejects.toThrow("LSP request failed (eslint: timed out; oxlint: crashed).");
  });
});
