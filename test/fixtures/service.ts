import { HoverRequest } from "vscode-languageserver-protocol";
import type { ServerCapabilities, TextDocumentPositionParams } from "vscode-languageserver-protocol";

import { LspDocumentStore } from "../../src/lsp/documents.ts";
import { LspManager } from "../../src/lsp/manager.ts";
import { LspServerRegistry } from "../../src/lsp/registry.ts";
import type { LspRequestSender } from "../../src/lsp/types.ts";
import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { parseOptions } from "../../src/options.ts";
import type {
  DiagnosedFile,
  DiagnoseFilesOptions,
  DiagnosticsReport,
  PositionRequestInput,
  RelatedFile,
  ToolRequestResult,
} from "../../src/service.ts";
import { OpencodeLspService } from "../../src/service.ts";
import { FakeLspClientStarter } from "./client.ts";
import { buildFakeDiagnostics } from "./diagnostics.ts";
import { buildFakeServerDefinition } from "./server.ts";

export class FakeOpencodeLspService {
  diagnosticsReport: DiagnosticsReport = { diagnosedFiles: [], relatedFiles: [] };
  toolRequestResult: ToolRequestResult = { status: "ok", results: [] };
  readonly syncRequests: Array<Array<string>> = [];
  readonly diagnoseRequests: Array<{ files: ReadonlyArray<string>; options: DiagnoseFilesOptions }> = [];
  readonly toolRequests: Array<{ capability: keyof ServerCapabilities; input: string | PositionRequestInput }> = [];

  // The adapters take the concrete service; this fake covers every member they call.
  getService(): OpencodeLspService {
    return this as unknown as OpencodeLspService;
  }

  async syncFiles(files: ReadonlyArray<string>): Promise<void> {
    this.syncRequests.push([...files]);
  }

  async diagnoseFiles(files: ReadonlyArray<string>, options: DiagnoseFilesOptions): Promise<DiagnosticsReport> {
    this.diagnoseRequests.push({ files, options });
    return this.diagnosticsReport;
  }

  async sendFileRequest(file: string, capability: keyof ServerCapabilities): Promise<ToolRequestResult> {
    this.toolRequests.push({ capability, input: file });
    return this.toolRequestResult;
  }

  async sendPositionRequest(
    input: PositionRequestInput,
    capability: keyof ServerCapabilities,
  ): Promise<ToolRequestResult> {
    this.toolRequests.push({ capability, input });
    return this.toolRequestResult;
  }
}

export function buildFakeDiagnosedFile(overrides: Partial<DiagnosedFile> = {}): DiagnosedFile {
  return {
    file: "/project/src/a.ts",
    runningServerIDs: ["typescript"],
    unavailableServers: [],
    diagnostics: [],
    failedServers: [],
    ...overrides,
  };
}

export function buildFakeRelatedFile(file: string, diagnosticCount: number, previousDiagnosticCount = 0): RelatedFile {
  return {
    file,
    previousDiagnostics: buildFakeDiagnostics(previousDiagnosticCount),
    currentDiagnostics: buildFakeDiagnostics(diagnosticCount),
  };
}

export function buildFakeService(
  serverIDs: ReadonlyArray<string> = ["first"],
  textByFile = new Map([["/project/src/a.ts", "const a = 1;"]]),
) {
  const starter = new FakeLspClientStarter();
  const manager = new LspManager(
    0,
    new LspServerRegistry(
      serverIDs.map((id) => buildFakeServerDefinition(id)),
      parseOptions({}),
    ),
    new LspWorkspaceFinder("/project"),
    starter.startClient,
  );
  const documents = new LspDocumentStore(
    async (file) => file,
    async (file) => textByFile.get(file) ?? "",
  );
  return { starter, service: new OpencodeLspService(manager, documents) };
}

export function sendHoverRequest(params: TextDocumentPositionParams, sender: LspRequestSender) {
  return sender.sendRequest(HoverRequest.type, params);
}
