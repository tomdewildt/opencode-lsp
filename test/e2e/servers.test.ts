import { afterAll, describe, expect, it } from "bun:test";
import path from "node:path";

import { E2E_BIN_DIRECTORIES, E2E_LEGACY_NODE_MODULES, E2E_NODE_MODULES } from "./environment.ts";
import { disposePlugins, sendHoverRequest, sendToolRequest, startPlugin } from "./fixtures/plugin.ts";
import type { TestCase } from "./fixtures/plugin.ts";
import { waitForNoDescendantProcesses } from "./fixtures/processes.ts";
import { writeFakeProject } from "./fixtures/project.ts";

process.env.PATH = [...E2E_BIN_DIRECTORIES, process.env.PATH].join(path.delimiter);

const TEST_CASES: Array<TestCase> = [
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

afterAll(disposePlugins);

const FAKE_PROJECTS = await Promise.all(TEST_CASES.map(writeFakeProject));

describe("language servers", () => {
  for (const { testCase, projectDirectory, file, unavailableReason } of FAKE_PROJECTS) {
    const skippedNote = unavailableReason ? ` (skipped: ${unavailableReason})` : "";

    it.skipIf(unavailableReason !== undefined)(
      `${testCase.testName} reports diagnostics and answers requests${skippedNote}`,
      async () => {
        // Arrange
        const { sendHookEvent, registeredTools } = await startPlugin(testCase, projectDirectory);

        // Act
        const reportText = String(
          await sendHookEvent({ tool: "edit", input: { path: file }, result: { output: {}, content: "" } }),
        );

        // Assert
        expect(reportText).not.toContain("are incomplete");
        if (testCase.expectedDiagnosticMessage !== undefined) {
          expect(reportText.toLowerCase()).toContain(testCase.expectedDiagnosticMessage.toLowerCase());
        }
        if (testCase.absentDiagnosticMessage !== undefined) {
          expect(reportText.toLowerCase()).not.toContain(testCase.absentDiagnosticMessage.toLowerCase());
        }

        // Act
        const hoverText = await sendHoverRequest(testCase, file, registeredTools);
        const documentSymbolsText = await sendToolRequest("lsp_document_symbols", { path: file }, registeredTools);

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

describe("plugin dispose", () => {
  it(
    "leaves no server processes running",
    async () => {
      // Act
      await disposePlugins();

      // Assert
      expect(await waitForNoDescendantProcesses()).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
