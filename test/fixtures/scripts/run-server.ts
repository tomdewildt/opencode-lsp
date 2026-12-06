import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ConfigurationRequest,
  createProtocolConnection,
  DidChangeTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidOpenTextDocumentNotification,
  type DocumentDiagnosticReport,
  DocumentDiagnosticReportKind,
  DocumentDiagnosticRequest,
  ExitNotification,
  HoverRequest,
  InitializeRequest,
  type InitializeResult,
  LSPErrorCodes,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  ResponseError,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  SymbolKind,
  TextDocumentSyncKind,
  WorkspaceSymbolRequest,
} from "vscode-languageserver-protocol/node";
import { buildFakeDiagnostic } from "../diagnostics.ts";
import { SYNC_MESSAGES_REQUEST } from "../server.ts";

/**
 * - `push`: publishes "version N" diagnostics after every sync
 * - `pull`: answers `textDocument/diagnostic` instead of publishing
 * - `silent`: never sends diagnostics
 * - `crash`: exits on the first sync
 * - `die`: exits before the connection is opened
 * - `busy`: fails the first two hovers with ContentModified
 * - `configuration`: answers hover with the client's answer to `workspace/configuration`
 * - `watch`: registers a file watcher for `**\/*.ts`, and publishes like `push`
 * - `realpath`: publishes like `push`, under the file's resolved path instead of the synced one
 *
 * Every mode records the sync notifications it receives, which `SYNC_MESSAGES_REQUEST` returns. Workspace symbol
 * requests are answered with one `fakeSymbol` in the last synced file.
 */
export type FakeMode = "push" | "pull" | "silent" | "crash" | "die" | "busy" | "configuration" | "watch" | "realpath";

const PUSH_DELAY_MS = 20;

const mode = (process.env.FAKE_MODE ?? "push") as FakeMode;
if (mode === "die") {
  process.exit(3);
}

const connection = createProtocolConnection(
  new StreamMessageReader(process.stdin),
  new StreamMessageWriter(process.stdout),
);
let hoverCount = 0;
let lastSyncedUri: string | undefined;
const syncMessages: string[] = [];

function handleFileSync(uri: string, version: number): void {
  lastSyncedUri = uri;
  if (mode === "crash") {
    process.exit(1);
  }
  if (mode === "push" || mode === "watch" || mode === "realpath") {
    const diagnostics = [buildFakeDiagnostic(`version ${version}`)];
    const pushUri = mode === "realpath" ? pathToFileURL(realpathSync(fileURLToPath(uri))).href : uri;
    setTimeout(
      () => void connection.sendNotification(PublishDiagnosticsNotification.type, { uri: pushUri, diagnostics }),
      PUSH_DELAY_MS,
    );
  }
}

connection.onRequest(InitializeRequest.type, (): InitializeResult => {
  // Registered before the initialize answer, so the watcher is known before the first sync.
  if (mode === "watch") {
    void connection.sendRequest(RegistrationRequest.type, {
      registrations: [
        {
          id: "watch",
          method: DidChangeWatchedFilesNotification.method,
          registerOptions: { watchers: [{ globPattern: "**/*.ts" }] },
        },
      ],
    });
  }

  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Full,
      hoverProvider: true,
      workspaceSymbolProvider: true,
      ...(mode === "pull" ? { diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } } : {}),
    },
  };
});

connection.onNotification(DidOpenTextDocumentNotification.type, ({ textDocument }) => {
  syncMessages.push(`open ${textDocument.version}`);
  handleFileSync(textDocument.uri, textDocument.version);
});
connection.onNotification(DidChangeTextDocumentNotification.type, ({ textDocument }) => {
  syncMessages.push(`change ${textDocument.version}`);
  handleFileSync(textDocument.uri, textDocument.version);
});
connection.onNotification(DidChangeWatchedFilesNotification.type, ({ changes }) => {
  syncMessages.push(...changes.map((change) => `watched ${change.type}`));
});

connection.onRequest(SYNC_MESSAGES_REQUEST, () => syncMessages);

connection.onRequest(WorkspaceSymbolRequest.type, () =>
  lastSyncedUri
    ? [
        {
          name: "fakeSymbol",
          kind: SymbolKind.Function,
          location: { uri: lastSyncedUri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
        },
      ]
    : [],
);

connection.onRequest(DocumentDiagnosticRequest.type, (): DocumentDiagnosticReport => ({
  kind: DocumentDiagnosticReportKind.Full,
  items: [buildFakeDiagnostic("pulled")],
}));

connection.onRequest(HoverRequest.type, async () => {
  if (mode === "configuration") {
    const configuration = await connection.sendRequest(ConfigurationRequest.type, {
      items: [{ section: "python.analysis" }, { section: "css" }, { section: "python.missing" }, {}],
    });
    return { contents: JSON.stringify(configuration) };
  }

  hoverCount += 1;
  if (mode === "busy" && hoverCount <= 2) {
    throw new ResponseError(LSPErrorCodes.ContentModified, "content modified");
  }

  return { contents: `hovered ${hoverCount}` };
});

connection.onRequest(ShutdownRequest.type, () => undefined);
connection.onNotification(ExitNotification.type, () => process.exit(0));

connection.listen();
