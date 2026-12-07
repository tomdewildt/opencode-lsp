import { describe, expect, it } from "bun:test";

import type { Diagnostic } from "vscode-languageserver-protocol";

import { DEFAULT_HOOK_DEFINITIONS, registerHooks } from "../../src/hooks/registry.ts";
import { parseOptions } from "../../src/options.ts";
import type { RelatedFile } from "../../src/service.ts";
import { buildFakeDiagnostic } from "../fixtures/diagnostics.ts";
import { buildFakeDiagnosedFile, FakeOpencodeLspService } from "../fixtures/service.ts";
import { buildFakeToolApi } from "../fixtures/tool-api.ts";

const PROJECT_DIRECTORY = "/project";

function buildDiagnostics(count: number): Diagnostic[] {
  return Array.from({ length: count }, (_, index) => buildFakeDiagnostic(`error ${index}`, 1, index));
}

function buildRelatedFile(file: string, diagnosticCount: number, previousDiagnosticCount = 0): RelatedFile {
  return {
    file,
    previousDiagnostics: buildDiagnostics(previousDiagnosticCount),
    currentDiagnostics: buildDiagnostics(diagnosticCount),
  };
}

async function registerFakeHooks(rawOptions: unknown = {}) {
  const service = new FakeOpencodeLspService();
  const { toolApi, sendHookEvent } = buildFakeToolApi();
  await registerHooks(
    DEFAULT_HOOK_DEFINITIONS,
    PROJECT_DIRECTORY,
    parseOptions(rawOptions),
    toolApi,
    service.getService(),
  );
  return { service, sendHookEvent };
}

describe("registerHooks", () => {
  it("formats the edited file's errors and leaves out its warnings", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [
        buildFakeDiagnosedFile({
          diagnostics: [buildFakeDiagnostic("Cannot find name 'x'.", 1, 2), buildFakeDiagnostic("Unused variable.", 2)],
        }),
      ],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "Edited." },
    });

    // Assert
    expect(content).toBe(
      "Edited.\n\nLSP errors detected in this file, please fix:\n" +
        `<diagnostics file="/project/src/a.ts">\nERROR [3:1] Cannot find name 'x'.\n</diagnostics>`,
    );
    expect(service.diagnoseRequests).toEqual([
      { files: ["/project/src/a.ts"], options: { timeoutMs: 5000, shouldReportRelatedFiles: false } },
    ]);
  });

  it("includes warnings and says diagnostics when the threshold is warning", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks({ severity: "warning" });
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: [buildFakeDiagnostic("Unused.", 2)] })],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain("LSP diagnostics detected in this file");
    expect(content).toContain("WARN [1:1] Unused.");
  });

  it("treats diagnostics without severity as errors", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: [buildFakeDiagnostic("Broken.")] })],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain("ERROR [1:1] Broken.");
  });

  it("caps a file at 20 diagnostics and says how to read the rest", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: buildDiagnostics(23) })],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain("error 19");
    expect(content).not.toContain("error 20");
    expect(content).toContain(
      '... and 3 more. Call lsp_diagnostics with path "/project/src/a.ts" and offset 20 to read them.\n</diagnostics>',
    );
  });

  it("only counts the rest when the diagnostics tool is disabled", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks({ tools: { lsp_diagnostics: { disabled: true } } });
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: buildDiagnostics(23) })],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain("... and 3 more.\n</diagnostics>");
    expect(content).not.toContain("lsp_diagnostics");
  });

  it("notes each server whose diagnostics are incomplete", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [
        buildFakeDiagnosedFile({
          failedServers: [
            { serverID: "typescript", reason: "did not respond within 5s" },
            { serverID: "pyright", reason: "crashed 4 times" },
          ],
        }),
      ],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toBe(
      "\n\nLSP diagnostics for src/a.ts are incomplete (typescript: did not respond within 5s). Re-check later or run the project's type checker." +
        "\n\nLSP diagnostics for src/a.ts are incomplete (pyright: crashed 4 times). Re-check later or run the project's type checker.",
    );
  });

  it("gives every file of a patch its own heading and skips deleted files", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [
        buildFakeDiagnosedFile({ file: "/project/a.ts", diagnostics: [buildFakeDiagnostic("A.", 1)] }),
        buildFakeDiagnosedFile({ file: "/project/b.ts", diagnostics: [buildFakeDiagnostic("B.", 1)] }),
      ],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "patch",
      input: {},
      result: {
        output: {},
        content: "",
        metadata: {
          files: [
            { file: "a.ts", status: "modified" },
            { file: "/project/b.ts", status: "added" },
            { file: "c.ts", status: "deleted" },
          ],
        },
      },
    });

    // Assert
    expect(content).toContain("LSP errors detected in a.ts, please fix:");
    expect(content).toContain("LSP errors detected in b.ts, please fix:");
    expect(service.diagnoseRequests[0]!.files).toEqual(["/project/a.ts", "/project/b.ts"]);
  });

  it("reports the related files a write broke, but not their unchanged errors", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: [buildRelatedFile("/project/broken.ts", 1), buildRelatedFile("/project/old.ts", 1, 1)],
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/ignored.ts" },
      result: { output: { target: "/project/src/a.ts" }, content: "" },
    });

    // Assert
    expect(content).toContain('LSP errors detected in other files:\n<diagnostics file="/project/broken.ts">');
    expect(content).not.toContain("/project/old.ts");
    expect(service.diagnoseRequests).toEqual([
      { files: ["/project/src/a.ts"], options: { timeoutMs: 5000, shouldReportRelatedFiles: true } },
    ]);
  });

  it("lists at most 5 related files and names the rest", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: ["a", "b", "c", "d", "e", "f"].map((name) => buildRelatedFile(`/project/${name}.ts`, 1)),
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain('<diagnostics file="/project/e.ts">');
    expect(content).not.toContain('<diagnostics file="/project/f.ts">');
    expect(content).toEndWith(
      "LSP errors also changed in 1 more file: /project/f.ts (1). Call lsp_diagnostics with their path to read them.",
    );
  });

  it("stops listing related files after 30 diagnostics in total", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: [
        buildRelatedFile("/project/a.ts", 25),
        buildRelatedFile("/project/b.ts", 25),
        buildRelatedFile("/project/c.ts", 1),
      ],
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain('<diagnostics file="/project/a.ts">');
    expect(content).toContain('... and 5 more. Call lsp_diagnostics with path "/project/a.ts" and offset 20');
    expect(content).toContain('<diagnostics file="/project/b.ts">');
    expect(content).toContain('... and 15 more. Call lsp_diagnostics with path "/project/b.ts" and offset 10');
    expect(content).not.toContain('<diagnostics file="/project/c.ts">');
    expect(content).toContain("also changed in 1 more file: /project/c.ts (1).");
  });

  it("adds a text part when the content is a list", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: [buildFakeDiagnostic("Broken.", 1)] })],
      relatedFiles: [],
    };

    // Act
    const content = (await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: [{ type: "text", text: "Edited." }] as never },
    })) as unknown as { type: string; text: string }[];

    // Assert
    expect(content).toHaveLength(2);
    expect(content[1]!.text).toContain("ERROR [1:1] Broken.");
  });

  it("leaves the result alone when the edited file is clean", async () => {
    // Arrange
    const { sendHookEvent } = await registerFakeHooks();

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "Edited." },
    });

    // Assert
    expect(content).toBe("Edited.");
  });

  it("never fails the edit when diagnosing fails", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnoseFiles = async () => {
      throw new Error("boom");
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "Edited." },
    });

    // Assert
    expect(content).toBe("Edited.");
  });

  it("starts the servers of a read file without diagnosing it", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();

    // Act
    const content = await sendHookEvent({
      tool: "read",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "x" },
    });

    // Assert
    expect(content).toBe("x");
    expect(service.syncRequests).toEqual([["/project/src/a.ts"]]);
    expect(service.diagnoseRequests).toEqual([]);
  });

  it.each([
    ["a failed tool call", "edit", "error", {}],
    ["a tool that changes no files", "grep", "completed", {}],
    ["a disabled edit hook", "edit", "completed", { hooks: { edit: { disabled: true } } }],
    ["a disabled read hook", "read", "completed", { hooks: { read: { disabled: true } } }],
  ])("does nothing for %s", async (_, tool, status, rawOptions) => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks(rawOptions);

    // Act
    const content = await sendHookEvent(
      { tool, input: { path: "src/a.ts" }, result: { output: {}, content: "x" } },
      status,
    );

    // Assert
    expect(content).toBe("x");
    expect(service.syncRequests).toEqual([]);
    expect(service.diagnoseRequests).toEqual([]);
  });
});
