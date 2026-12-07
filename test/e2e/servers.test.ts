import { afterAll, describe, expect, it } from "bun:test";
import path from "node:path";

import { TextDocument } from "vscode-languageserver-textdocument";

import { DEFAULT_SERVER_DEFINITIONS } from "../../src/lsp/registry.ts";
import plugin from "../../src/server.ts";
import type { OpencodeTool } from "../../src/types.ts";
import { buildFakeToolApi, FAKE_TOOL_CONTEXT } from "../fixtures/tool-api.ts";
import { E2E_BIN_DIRECTORIES, E2E_LEGACY_NODE_MODULES, E2E_NODE_MODULES } from "./environment.ts";
import { writeFakeProject } from "./fixtures/project.ts";

process.env.PATH = [...E2E_BIN_DIRECTORIES, process.env.PATH].join(path.delimiter);

export interface TestCase {
  testName: string;
  serverID: string;
  filePath: string;
  fixtureName?: string;
  expectedDiagnosticMessage?: string;
  absentDiagnosticMessage?: string;
  symbolName?: string;
  isSymbolLookupByPosition?: boolean;
  nodeModulesDirectory?: string;
  pluginOptions?: object;
}

const DIAGNOSTICS_TIMEOUT_MS = 30_000;
const PLUGIN_CLEANUPS: (() => Promise<void> | void)[] = [];
const TEST_CASES: TestCase[] = [
  {
    testName: "ansible",
    serverID: "ansible",
    filePath: "playbooks/site.yml",
    expectedDiagnosticMessage: "should be named",
  },
  {
    testName: "clojure-lsp",
    serverID: "clojure-lsp",
    filePath: "src/app/core.clj",
    expectedDiagnosticMessage: "missing-value",
    symbolName: "greet",
  },
  {
    testName: "eslint",
    serverID: "eslint",
    filePath: "main.js",
    expectedDiagnosticMessage: "unused",
    nodeModulesDirectory: E2E_NODE_MODULES,
  },
  {
    testName: "gopls",
    serverID: "gopls",
    filePath: "main.go",
    expectedDiagnosticMessage: "cannot use",
    symbolName: "Greet",
  },
  {
    testName: "gopls-staticcheck",
    serverID: "gopls",
    filePath: "main.go",
    expectedDiagnosticMessage: "return value is ignored",
  },
  {
    testName: "gopls-staticcheck-off",
    serverID: "gopls",
    filePath: "main.go",
    fixtureName: "gopls-staticcheck",
    absentDiagnosticMessage: "return value is ignored",
    pluginOptions: { servers: { gopls: { options: { staticcheck: false } } } },
  },
  {
    testName: "oxlint",
    serverID: "oxlint",
    filePath: "main.js",
    expectedDiagnosticMessage: "debugger",
    nodeModulesDirectory: E2E_NODE_MODULES,
  },
  {
    testName: "pyright",
    serverID: "pyright",
    filePath: "main.py",
    expectedDiagnosticMessage: "not assignable",
    symbolName: "greet",
  },
  {
    testName: "ruff",
    serverID: "ruff",
    filePath: "main.py",
    expectedDiagnosticMessage: "imported but unused",
  },
  {
    testName: "rust",
    serverID: "rust",
    filePath: "src/main.rs",
    expectedDiagnosticMessage: "missing_value",
    symbolName: "greet",
  },
  {
    testName: "rust-clippy",
    serverID: "rust",
    filePath: "src/main.rs",
    expectedDiagnosticMessage: "equal expressions",
  },
  {
    testName: "rust-clippy-off",
    serverID: "rust",
    filePath: "src/main.rs",
    fixtureName: "rust-clippy",
    absentDiagnosticMessage: "equal expressions",
    pluginOptions: { servers: { rust: { options: { check: { command: "check" } } } } },
  },
  {
    testName: "terraform",
    serverID: "terraform",
    filePath: "main.tf",
    symbolName: "greeting",
    isSymbolLookupByPosition: true,
  },
  {
    testName: "tflint",
    serverID: "tflint",
    filePath: "main.tf",
    expectedDiagnosticMessage: "declared but not used",
  },
  {
    testName: "ty",
    serverID: "ty",
    filePath: "main.py",
    expectedDiagnosticMessage: "not assignable",
    symbolName: "greet",
    pluginOptions: { servers: { ty: {} } },
  },
  {
    testName: "typescript",
    serverID: "typescript",
    filePath: "main.ts",
    expectedDiagnosticMessage: "not assignable",
    symbolName: "greet",
    nodeModulesDirectory: E2E_NODE_MODULES,
  },
  {
    testName: "typescript-legacy",
    serverID: "typescript",
    filePath: "main.ts",
    expectedDiagnosticMessage: "not assignable",
    symbolName: "greet",
    nodeModulesDirectory: E2E_LEGACY_NODE_MODULES,
  },
];
const TEST_TIMEOUT_MS = 120_000;

// Only the test case's server runs, so another server's diagnostics or failures can't decide the outcome.
function buildPluginOptions({ serverID, pluginOptions }: TestCase): object {
  const testServerOverrides = (pluginOptions as { servers?: Record<string, object> } | undefined)?.servers ?? {};
  const otherServerOverrides = Object.fromEntries(
    DEFAULT_SERVER_DEFINITIONS.filter(({ id }) => id !== serverID).map(({ id }) => [id, { disabled: true }]),
  );
  return {
    severity: "hint",
    diagnosticsTimeout: DIAGNOSTICS_TIMEOUT_MS,
    servers: { ...otherServerOverrides, [serverID]: {}, ...testServerOverrides },
  };
}

async function startPlugin(testCase: TestCase, projectDirectory: string) {
  const { toolApi, sendHookEvent, getRegisteredTools } = buildFakeToolApi();
  const rpcApi = {
    register: async () => ({ events: { emit: async () => undefined }, dispose: async () => undefined }),
  };
  const cleanup = await plugin.setup({
    location: { directory: projectDirectory },
    options: buildPluginOptions(testCase),
    permission: {},
    rpc: rpcApi,
    tool: toolApi,
  } as never);
  if (cleanup) {
    PLUGIN_CLEANUPS.push(cleanup);
  }
  return { sendHookEvent, getRegisteredTools };
}

// Returns undefined when the server does not support the request, so the case skips what its server can't do.
async function sendToolRequest(toolName: string, input: object, tools: OpencodeTool[]): Promise<string | undefined> {
  const tool = tools.find(({ name }) => name === toolName)!;
  try {
    const result = await tool.execute(input as never, FAKE_TOOL_CONTEXT);
    return String(result.content);
  } catch (error) {
    if (
      error instanceof Error &&
      /^No running LSP server for this file (supports|can look symbols up)/.test(error.message)
    ) {
      return undefined;
    }
    throw error;
  }
}

// A server that can't look symbols up by name is asked at the symbol's position instead.
async function sendHoverRequest(
  { symbolName, isSymbolLookupByPosition }: TestCase,
  file: string,
  tools: OpencodeTool[],
): Promise<string | undefined> {
  if (!symbolName) {
    return undefined;
  }
  if (!isSymbolLookupByPosition) {
    const text = await sendToolRequest("lsp_hover", { path: file, symbol: symbolName }, tools);
    if (text !== undefined) {
      return text;
    }
  }

  const position = findToolInputPosition(await Bun.file(file).text(), symbolName);
  return sendToolRequest("lsp_hover", { path: file, ...position }, tools);
}

function findToolInputPosition(text: string, symbolName: string) {
  const { line, character } = TextDocument.create("", "", 0, text).positionAt(text.indexOf(symbolName));
  return { line: line + 1, character: character + 1 };
}

afterAll(async () => {
  await Promise.all(PLUGIN_CLEANUPS.map((cleanup) => cleanup()));
});

describe("language servers", async () => {
  for (const { testCase, projectDirectory, file, unavailableReason } of await Promise.all(
    TEST_CASES.map(writeFakeProject),
  )) {
    const skippedNote = unavailableReason ? ` (skipped: ${unavailableReason})` : "";

    it.skipIf(unavailableReason !== undefined)(
      `${testCase.testName} reports diagnostics and answers requests${skippedNote}`,
      async () => {
        // Arrange
        const { sendHookEvent, getRegisteredTools } = await startPlugin(testCase, projectDirectory);

        // Act
        const reportText = await sendHookEvent({
          tool: "edit",
          input: { path: file },
          result: { output: {}, content: "" },
        });

        // Assert
        expect(reportText).not.toContain("are incomplete");
        if (testCase.expectedDiagnosticMessage !== undefined) {
          expect(reportText.toLowerCase()).toContain(testCase.expectedDiagnosticMessage.toLowerCase());
        }
        if (testCase.absentDiagnosticMessage !== undefined) {
          expect(reportText.toLowerCase()).not.toContain(testCase.absentDiagnosticMessage.toLowerCase());
        }

        // Act
        const tools = getRegisteredTools();
        const hoverText = await sendHoverRequest(testCase, file, tools);
        const documentSymbolsText = await sendToolRequest("lsp_document_symbols", { path: file }, tools);

        // Assert
        if (hoverText !== undefined) {
          expect(hoverText).not.toContain("No results found");
        }
        if (documentSymbolsText !== undefined) {
          expect(documentSymbolsText).not.toBe("No results found");
        }
      },
      TEST_TIMEOUT_MS,
    );
  }
});
