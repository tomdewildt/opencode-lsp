import { describe, expect, it } from "bun:test";

import { buildFakeDiagnostic, buildFakeDiagnostics } from "../fixtures/diagnostics.ts";
import { registerFakeHooks } from "../fixtures/hooks.ts";
import { buildFakeDiagnosedFile, buildFakeRelatedFile } from "../fixtures/service.ts";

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
      "Edited.\n\n" +
        `<diagnostics hook="tomdewildt.lsp" file="src/a.ts">\nERROR [3:1] Cannot find name 'x'.\nFix these errors.\n</diagnostics>`,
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
    expect(content).toContain("Fix these diagnostics.");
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
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: buildFakeDiagnostics(23) })],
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
      '... and 3 more.\nFix these errors. Call lsp_diagnostics with path "src/a.ts" and offset 20 to read the rest.\n</diagnostics>',
    );
  });

  it("only counts the rest when the diagnostics tool is disabled", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks({ tools: { lsp_diagnostics: { disabled: true } } });
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile({ diagnostics: buildFakeDiagnostics(23) })],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain("... and 3 more.\nFix these errors.\n</diagnostics>");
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
      '\n\n<diagnostics hook="tomdewildt.lsp" file="src/a.ts" incomplete="typescript, pyright">\n' +
        "Some servers did not report: re-check later or run the project's type checker.\n</diagnostics>",
    );
  });

  it("gives every file of a patch its own block and skips deleted files", async () => {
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
    expect(content).toContain('<diagnostics hook="tomdewildt.lsp" file="a.ts">\nERROR [1:1] A.');
    expect(content).toContain('<diagnostics hook="tomdewildt.lsp" file="b.ts">\nERROR [1:1] B.');
    expect(service.diagnoseRequests[0].files).toEqual(["/project/a.ts", "/project/b.ts"]);
  });

  it("reports the related files a write broke, but not their unchanged errors", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: [buildFakeRelatedFile("/project/broken.ts", 1), buildFakeRelatedFile("/project/old.ts", 1, 1)],
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/ignored.ts" },
      result: { output: { target: "/project/src/a.ts" }, content: "" },
    });

    // Assert
    expect(content).toContain('<diagnostics hook="tomdewildt.lsp" file="broken.ts">');
    expect(content).toContain("Your edit changed these errors: fix them.\n</diagnostics>");
    expect(content).not.toContain("old.ts");
    expect(service.diagnoseRequests).toEqual([
      { files: ["/project/src/a.ts"], options: { timeoutMs: 5000, shouldReportRelatedFiles: true } },
    ]);
  });

  it("lists at most 5 related files and names the rest", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: ["a", "b", "c", "d", "e", "f"].map((name) => buildFakeRelatedFile(`/project/${name}.ts`, 1)),
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain('file="e.ts"');
    expect(content).not.toContain('file="f.ts">\nERROR');
    expect(content).toEndWith(
      '<diagnostics hook="tomdewildt.lsp" file="f.ts">\nYour edit changed errors here that are not shown. Call lsp_diagnostics with path "f.ts" to read them.\n</diagnostics>',
    );
  });

  it("stops listing related files after 30 diagnostics in total", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: [
        buildFakeRelatedFile("/project/a.ts", 25),
        buildFakeRelatedFile("/project/b.ts", 25),
        buildFakeRelatedFile("/project/c.ts", 1),
      ],
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain('file="a.ts"');
    expect(content).toContain('Call lsp_diagnostics with path "a.ts" and offset 20');
    expect(content).toContain('file="b.ts"');
    expect(content).toContain(
      '... and 15 more.\nYour edit changed these errors: fix them. Call lsp_diagnostics with path "b.ts" and offset 10',
    );
    expect(content).not.toContain('file="c.ts">\nERROR');
    expect(content).toContain('file="c.ts">\nYour edit changed errors here that are not shown.');
  });

  it("tells the model to run the type checker for the rest when the diagnostics tool is disabled", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks({ tools: { lsp_diagnostics: { disabled: true } } });
    service.diagnosticsReport = {
      diagnosedFiles: [buildFakeDiagnosedFile()],
      relatedFiles: ["a", "b", "c", "d", "e", "f"].map((name) => buildFakeRelatedFile(`/project/${name}.ts`, 1)),
    };

    // Act
    const content = await sendHookEvent({
      tool: "write",
      input: { path: "src/a.ts" },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toEndWith(
      '<diagnostics hook="tomdewildt.lsp" file="f.ts">\nYour edit changed errors here that are not shown. Run the project\'s type checker to see them.\n</diagnostics>',
    );
  });

  it("escapes attribute values", async () => {
    // Arrange
    const { service, sendHookEvent } = await registerFakeHooks();
    service.diagnosticsReport = {
      diagnosedFiles: [
        buildFakeDiagnosedFile({ file: '/project/a"&<b.ts', diagnostics: [buildFakeDiagnostic("Broken.", 1)] }),
      ],
      relatedFiles: [],
    };

    // Act
    const content = await sendHookEvent({
      tool: "edit",
      input: { path: 'a"&<b.ts' },
      result: { output: {}, content: "" },
    });

    // Assert
    expect(content).toContain('file="a&quot;&amp;&lt;b.ts"');
  });

  it("adds one text part per block when the content is a list", async () => {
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
    const content = (await sendHookEvent({
      tool: "edit",
      input: { path: "src/a.ts" },
      result: { output: {}, content: [{ type: "text", text: "Edited." }] },
    })) as Array<{ type: string; text: string }>;

    // Assert
    expect(content).toHaveLength(3);
    expect(content[1].text).toStartWith('<diagnostics hook="tomdewildt.lsp" file="a.ts">');
    expect(content[2].text).toStartWith('<diagnostics hook="tomdewildt.lsp" file="b.ts">');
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
  ] as const)("does nothing for %s", async (_, tool, status, rawOptions) => {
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
