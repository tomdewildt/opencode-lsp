import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type {
  ClientCapabilities,
  Diagnostic,
  DiagnosticRegistrationOptions,
  DidChangeWatchedFilesRegistrationOptions,
  DocumentDiagnosticReport,
  DocumentUri,
  FileSystemWatcher,
  InitializeResult,
  ProgressToken,
  PublishDiagnosticsParams,
  Registration,
  RegistrationParams,
  RequestParam,
  RequestType,
  ServerCapabilities,
  Unregistration,
  UnregistrationParams,
} from "vscode-languageserver-protocol";
import {
  CancellationTokenSource,
  ConfigurationRequest,
  DiagnosticRefreshRequest,
  DidChangeTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidOpenTextDocumentNotification,
  DidSaveTextDocumentNotification,
  DocumentDiagnosticRequest,
  ExitNotification,
  FileChangeType,
  InitializedNotification,
  InitializeRequest,
  LSPErrorCodes,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  ResponseError,
  ShutdownRequest,
  TextDocumentSyncKind,
  UnregistrationRequest,
  WatchKind,
  WorkDoneProgressCreateRequest,
  WorkspaceFoldersRequest,
} from "vscode-languageserver-protocol";
import { TextDocument } from "vscode-languageserver-textdocument";

import { isJsonObject } from "../utils.ts";
import type { LspConnection } from "./connection.ts";
import type { LspSettleRequest } from "./diagnostics.ts";
import { DEFAULT_PULL_IDENTIFIER, LspDiagnostics, LspServerActivity } from "./diagnostics.ts";
import { LANGUAGE_IDS } from "./language.ts";
import type { LspClientExit, LspDiagnosticsListener, LspDocument, LspProtocolConfig } from "./types.ts";

const CLIENT_CAPABILITIES: ClientCapabilities = {
  window: { workDoneProgress: true },
  workspace: {
    configuration: true,
    didChangeWatchedFiles: { dynamicRegistration: true },
    diagnostics: { refreshSupport: false },
  },
  textDocument: {
    diagnostic: { dynamicRegistration: true, relatedDocumentSupport: true },
    publishDiagnostics: { versionSupport: false },
  },
  // Lets a server report whether it is still loading the workspace ('experimental/serverStatus'). Others ignore it.
  experimental: { serverStatusNotification: true },
};

const SERVER_INITIALIZE_TIMEOUT_MS = 45_000;
const SERVER_REQUEST_TIMEOUT_MS = 15_000;
const SERVER_REQUEST_RETRYABLE_ERROR_CODES: ReadonlySet<number> = new Set([
  LSPErrorCodes.ContentModified,
  LSPErrorCodes.ServerCancelled,
]);
const SERVER_REQUEST_MAX_RETRIES = 3;
const SERVER_SHUTDOWN_TIMEOUT_MS = 1000;

const DIAGNOSTICS_PULL_TIMEOUT_MS = 3000;
const EVENT_WAIT_TICK_MS = 50; // Waits re-check at least this often, so debounce and settle need no timers of their own.
const FILE_WATCHER_DEFAULT_KIND = WatchKind.Create | WatchKind.Change | WatchKind.Delete;

interface LspRegistrationHandler {
  add(registration: Registration): void;
  remove(unregistration: Unregistration): void;
}

interface LspSyncedDocument {
  version: number;
  text: string;
  syncedAt: number;
}

interface LspSyncNotification {
  method: string;
  params: unknown;
}

export class LspClient {
  readonly #connection: LspConnection;
  readonly #directory: string;
  readonly #config: LspProtocolConfig;
  readonly exited: Promise<LspClientExit>;

  readonly #activity = new LspServerActivity();
  readonly #diagnostics = new LspDiagnostics();
  readonly #diagnosticsListeners = new Set<LspDiagnosticsListener>();

  readonly #fileWatchersByRegistrationID = new Map<string, Array<FileSystemWatcher>>();
  readonly #pullRegistrationsByID = new Map<string, DiagnosticRegistrationOptions>();
  readonly #registrationHandlersByMethod: ReadonlyMap<string, LspRegistrationHandler> = new Map([
    [
      DocumentDiagnosticRequest.method,
      {
        add: ({ id, registerOptions }) =>
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          this.#pullRegistrationsByID.set(id, registerOptions as DiagnosticRegistrationOptions),
        remove: ({ id }) => this.#pullRegistrationsByID.delete(id),
      },
    ],
    [
      DidChangeWatchedFilesNotification.method,
      {
        add: ({ id, registerOptions }) =>
          this.#fileWatchersByRegistrationID.set(
            id,
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            (registerOptions as DidChangeWatchedFilesRegistrationOptions).watchers,
          ),
        remove: ({ id }) => this.#fileWatchersByRegistrationID.delete(id),
      },
    ],
  ]);
  readonly #requestedUrisByResolvedUri = new Map<DocumentUri, DocumentUri>();
  readonly #syncedDocumentsByUri = new Map<DocumentUri, LspSyncedDocument>();

  // Every wait shares one promise for the next event, so any number of waits adds no listeners.
  #nextEvent = Promise.withResolvers<void>();
  #pendingPullCount = 0;
  #registrationCount = 0;
  #serverCapabilities: ServerCapabilities = {};
  #isDisposing = false;
  #hasExited = false;

  static async start(config: LspProtocolConfig, directory: string, connection: LspConnection): Promise<LspClient> {
    const client = new LspClient(config, directory, connection);

    try {
      await client.#sendInitialize();
    } catch (error) {
      await connection.dispose();
      throw error;
    }

    return client;
  }

  private constructor(config: LspProtocolConfig, directory: string, connection: LspConnection) {
    this.#config = config;
    this.#connection = connection;
    this.#directory = directory;

    this.exited = connection.exited.then(() => {
      this.#hasExited = true;
      this.#recordEvent();
      return { isExpected: this.#isDisposing };
    });
    this.#addMessageHandlers();
  }

  getDiagnosticsForUri(uri: DocumentUri): Array<Diagnostic> {
    return this.#diagnostics.getDiagnosticsForUri(uri);
  }

  isCapabilitySupported(capability: keyof ServerCapabilities): boolean {
    return Boolean(this.#serverCapabilities[capability]);
  }

  addDiagnosticsListener(listener: LspDiagnosticsListener): void {
    this.#diagnosticsListeners.add(listener);
  }

  async syncDocument(document: LspDocument): Promise<void> {
    const syncedDocument = this.#syncedDocumentsByUri.get(document.requestedUri);
    if (syncedDocument?.text === document.text) {
      return;
    }

    // Versions only go up, also when two reads of the same file finish out of order.
    const version = syncedDocument ? Math.max(document.version, syncedDocument.version + 1) : document.version;
    const notifications = this.#buildSyncNotifications(document, version, syncedDocument);

    // The state is updated before anything is sent, so a concurrent sync of the same file sends a change, not an open.
    if (!syncedDocument) {
      // Diagnostics reported before the first open came from an older copy of the file on disk.
      this.#diagnostics.deleteDiagnosticsForUri(document.requestedUri);
      this.#requestedUrisByResolvedUri.set(document.resolvedUri, document.requestedUri);
    }
    this.#syncedDocumentsByUri.set(document.requestedUri, { version, text: document.text, syncedAt: Date.now() });

    await Promise.all(
      notifications.map((notification) => this.#connection.sendNotification(notification.method, notification.params)),
    );
  }

  async sendRequest<Params, Result>(
    type: RequestType<Params, Result, unknown>,
    params: RequestParam<Params>,
  ): Promise<Result | null> {
    for (let attempt = 0; ; attempt++) {
      const cancellation = new CancellationTokenSource();

      try {
        const response = this.#connection.sendRequest<Result | null>(type.method, params, cancellation.token);
        return await this.#waitForResponse(response, SERVER_REQUEST_TIMEOUT_MS);
      } catch (error) {
        cancellation.cancel();

        const isRetryable = error instanceof ResponseError && SERVER_REQUEST_RETRYABLE_ERROR_CODES.has(error.code);
        if (!isRetryable || attempt >= SERVER_REQUEST_MAX_RETRIES) {
          throw error;
        }

        await this.#waitForQuiet(Date.now() + SERVER_REQUEST_TIMEOUT_MS);
      } finally {
        cancellation.dispose();
      }
    }
  }

  async waitForDiagnostics(uri: DocumentUri, deadline: number): Promise<boolean> {
    const syncedDocument = this.#syncedDocumentsByUri.get(uri);
    if (!syncedDocument) {
      return false;
    }

    const request: LspSettleRequest = {
      uri,
      version: syncedDocument.version,
      syncedAt: syncedDocument.syncedAt,
      diagnosticsProgressTokenPrefix: this.#config.diagnosticsProgressTokenPrefix,
    };
    let lastRequestedAt: number | undefined;
    let lastRegistrationCount = this.#registrationCount;

    while (!this.#hasExited) {
      const now = Date.now();

      if (this.#isPullDue(request, now, lastRequestedAt, lastRegistrationCount)) {
        lastRequestedAt = now;
        lastRegistrationCount = this.#registrationCount;
        void this.#sendPullRequests(uri, now);
      }

      if (this.#diagnostics.isSettled(request, now, this.#activity)) {
        return true;
      }
      if (now >= deadline) {
        return false;
      }

      await this.#waitForNextEvent(deadline);
    }

    return false;
  }

  async dispose(): Promise<void> {
    this.#isDisposing = true;

    try {
      await this.#waitForResponse(this.#connection.sendRequest(ShutdownRequest.method), SERVER_SHUTDOWN_TIMEOUT_MS);
      await this.#connection.sendNotification(ExitNotification.method);
    } catch {
      // The server is already gone or does not answer. The connection kills it.
    }

    await this.#connection.dispose();
  }

  #getDocumentPullRegistrations(): Array<DiagnosticRegistrationOptions> {
    return [...this.#pullRegistrationsByID.values()].filter((registration) => !registration.workspaceDiagnostics);
  }

  #getSyncKind(): TextDocumentSyncKind | undefined {
    const textDocumentSync = this.#serverCapabilities.textDocumentSync;
    return typeof textDocumentSync === "number" ? textDocumentSync : textDocumentSync?.change;
  }

  // oxlint-disable-next-line quality/no-unknown-returns
  #getConfigurationSection(section?: string): unknown {
    const configuration = this.#config.workspaceConfiguration;
    if (!section) {
      return configuration ?? {};
    }

    const value = section.split(".").reduce<unknown>((current, key) => {
      return isJsonObject(current) ? current[key] : undefined;
    }, configuration);

    return value ?? {};
  }

  #isFileMatchedByWatcher(file: string, { globPattern }: FileSystemWatcher): boolean {
    if (typeof globPattern === "string") {
      const glob = new Bun.Glob(globPattern);
      return glob.match(file) || glob.match(path.relative(this.#directory, file));
    }

    const baseUri = typeof globPattern.baseUri === "string" ? globPattern.baseUri : globPattern.baseUri.uri;
    const relativePath = path.relative(fileURLToPath(baseUri), file);
    return !relativePath.startsWith("..") && new Bun.Glob(globPattern.pattern).match(relativePath);
  }

  #isFileWatched(uri: DocumentUri, changeType: FileChangeType): boolean {
    const watchKind = changeType === FileChangeType.Created ? WatchKind.Create : WatchKind.Change;
    const file = fileURLToPath(uri);
    const watchers = [...this.#fileWatchersByRegistrationID.values()].flat();

    return watchers.some((watcher) => {
      const isKindWatched = ((watcher.kind ?? FILE_WATCHER_DEFAULT_KIND) & watchKind) !== 0;
      return isKindWatched && this.#isFileMatchedByWatcher(file, watcher);
    });
  }

  #isPullDue(
    request: LspSettleRequest,
    now: number,
    lastRequestedAt: number | undefined,
    lastRegistrationCount: number,
  ): boolean {
    if (!this.#isPullSupported() || this.#pendingPullCount > 0) {
      return false;
    }

    const hasRegistrationChanged = this.#registrationCount !== lastRegistrationCount;
    return hasRegistrationChanged || this.#diagnostics.isPullDue(request, now, lastRequestedAt, this.#activity);
  }

  #isPullSupported(): boolean {
    return Boolean(this.#serverCapabilities.diagnosticProvider) || this.#getDocumentPullRegistrations().length > 0;
  }

  #buildSyncNotifications(
    document: LspDocument,
    version: number,
    syncedDocument: LspSyncedDocument | undefined,
  ): Array<LspSyncNotification> {
    const { requestedUri: uri, text } = document;
    const notifications: Array<LspSyncNotification> = [];

    const changeType = syncedDocument ? FileChangeType.Changed : FileChangeType.Created;
    if (this.#isFileWatched(uri, changeType)) {
      notifications.push({
        method: DidChangeWatchedFilesNotification.method,
        params: { changes: [{ uri, type: changeType }] },
      });
    }

    notifications.push(this.#buildContentNotification(document, version, syncedDocument));

    const textDocumentSync = this.#serverCapabilities.textDocumentSync;
    const saveOptions = typeof textDocumentSync === "object" ? textDocumentSync.save : undefined;
    // Some servers only run their full check on save.
    if (saveOptions) {
      const isTextRequestedByServer = typeof saveOptions === "object" && saveOptions.includeText === true;
      notifications.push({
        method: DidSaveTextDocumentNotification.method,
        params: { textDocument: { uri }, text: isTextRequestedByServer ? text : undefined },
      });
    }

    return notifications;
  }

  #buildContentNotification(
    { requestedUri: uri, text }: LspDocument,
    version: number,
    syncedDocument: LspSyncedDocument | undefined,
  ): LspSyncNotification {
    if (!syncedDocument) {
      const languageId = this.#config.languageId ?? LANGUAGE_IDS.get(path.extname(uri)) ?? "plaintext";
      return {
        method: DidOpenTextDocumentNotification.method,
        params: { textDocument: { uri, languageId, version, text } },
      };
    }

    // Servers that asked for incremental changes get one change that replaces the whole old text.
    const oldText = syncedDocument.text;
    const oldTextRange = {
      start: { line: 0, character: 0 },
      end: TextDocument.create(uri, "", syncedDocument.version, oldText).positionAt(oldText.length),
    };
    const isIncrementalSync = this.#getSyncKind() === TextDocumentSyncKind.Incremental;
    const contentChanges = isIncrementalSync ? [{ range: oldTextRange, text }] : [{ text }];

    return {
      method: DidChangeTextDocumentNotification.method,
      params: { textDocument: { uri, version }, contentChanges },
    };
  }

  #addMessageHandlers(): void {
    const connection = this.#connection;

    connection.onNotification<PublishDiagnosticsParams>(PublishDiagnosticsNotification.method, (params) =>
      this.#recordPush(params),
    );
    connection.onNotification<{ token: ProgressToken; value?: { kind?: string } }>("$/progress", ({ token, value }) => {
      this.#activity.recordProgress(token, value?.kind, Date.now());
      this.#recordEvent();
    });
    connection.onNotification<{ quiescent?: boolean }>("experimental/serverStatus", ({ quiescent }) => {
      this.#activity.recordStatus(quiescent === false, Date.now());
      this.#recordEvent();
    });

    connection.onRequest<RegistrationParams>(RegistrationRequest.method, (params) => this.#recordRegistrations(params));
    connection.onRequest<UnregistrationParams>(UnregistrationRequest.method, (params) =>
      this.#recordUnregistrations(params),
    );
    connection.onRequest<{ items: Array<{ section?: string }> }>(ConfigurationRequest.method, ({ items }) =>
      items.map((item) => this.#getConfigurationSection(item.section)),
    );
    connection.onRequest(WorkspaceFoldersRequest.method, () => [
      { name: "workspace", uri: pathToFileURL(this.#directory).href },
    ]);
    connection.onRequest(WorkDoneProgressCreateRequest.method, () => null);
    connection.onRequest(DiagnosticRefreshRequest.method, () => null);
  }

  #recordDiagnostics(uri: DocumentUri, record: () => void): void {
    const previous = this.#diagnostics.getDiagnosticsForUri(uri);
    record();
    const current = this.#diagnostics.getDiagnosticsForUri(uri);

    if (JSON.stringify(previous) !== JSON.stringify(current)) {
      for (const listener of this.#diagnosticsListeners) {
        listener(uri, previous, current);
      }
    }
    this.#recordEvent();
  }

  #recordEvent(): void {
    this.#nextEvent.resolve();
    this.#nextEvent = Promise.withResolvers<void>();
  }

  #recordPull(uri: DocumentUri, identifier: string, report: DocumentDiagnosticReport, requestedAt: number): void {
    this.#recordDiagnostics(uri, () => this.#diagnostics.recordPull(uri, identifier, report, requestedAt));

    for (const [relatedUri, relatedReport] of Object.entries(report.relatedDocuments ?? {})) {
      if (!relatedUri.startsWith("file://")) {
        continue;
      }
      const requestedRelatedUri = this.#requestedUrisByResolvedUri.get(relatedUri) ?? relatedUri;
      this.#recordDiagnostics(requestedRelatedUri, () =>
        this.#diagnostics.recordPull(requestedRelatedUri, identifier, relatedReport, requestedAt),
      );
    }
  }

  #recordPush({ uri, version, diagnostics }: PublishDiagnosticsParams): void {
    if (!uri.startsWith("file://")) {
      return;
    }

    // A server can report a file under its resolved path instead of the path it was opened with.
    const requestedUri = this.#requestedUrisByResolvedUri.get(uri) ?? uri;
    this.#recordDiagnostics(requestedUri, () =>
      this.#diagnostics.recordPush(requestedUri, diagnostics, version, Date.now()),
    );
  }

  #recordRegistrations({ registrations }: RegistrationParams): void {
    for (const registration of registrations) {
      this.#registrationHandlersByMethod.get(registration.method)?.add(registration);
    }
    this.#registrationCount += 1;
    this.#recordEvent();
  }

  #recordUnregistrations({ unregisterations }: UnregistrationParams): void {
    for (const unregistration of unregisterations) {
      this.#registrationHandlersByMethod.get(unregistration.method)?.remove(unregistration);
    }
    this.#registrationCount += 1;
    this.#recordEvent();
  }

  async #sendInitialize(): Promise<void> {
    const rootUri = pathToFileURL(this.#directory).href;
    const params = {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ name: "workspace", uri: rootUri }],
      initializationOptions: this.#config.initializationOptions ?? {},
      capabilities: CLIENT_CAPABILITIES,
    };

    const response = this.#connection.sendRequest<InitializeResult>(InitializeRequest.method, params);
    // A server that dies while starting fails right away instead of after the whole initialize timeout.
    const exitedEarly = this.#connection.exited.then(({ code }) => {
      throw new Error(`exited with code ${code}`);
    });

    const { capabilities } = await this.#waitForResponse(
      Promise.race([response, exitedEarly]),
      SERVER_INITIALIZE_TIMEOUT_MS,
    );
    this.#serverCapabilities = capabilities;

    // Servers ask for their configuration themselves. Also sending 'didChangeConfiguration' makes some reload everything.
    await this.#connection.sendNotification(InitializedNotification.method, {});
  }

  async #sendPullRequests(uri: DocumentUri, requestedAt: number): Promise<void> {
    const registeredIdentifiers = this.#getDocumentPullRegistrations()
      .map((registration) => registration.identifier)
      .filter((identifier) => identifier !== undefined);
    const identifiers = [undefined, ...new Set(registeredIdentifiers)];

    this.#pendingPullCount += 1;
    try {
      await Promise.all(identifiers.map((identifier) => this.#sendPullRequest(uri, identifier, requestedAt)));
    } finally {
      this.#pendingPullCount -= 1;
      this.#recordEvent();
    }
  }

  async #sendPullRequest(uri: DocumentUri, identifier: string | undefined, requestedAt: number): Promise<void> {
    const response = this.#connection.sendRequest<DocumentDiagnosticReport>(DocumentDiagnosticRequest.method, {
      textDocument: { uri },
      identifier,
    });
    const report = await this.#waitForResponse(response, DIAGNOSTICS_PULL_TIMEOUT_MS).catch(() => null);

    if (report) {
      this.#recordPull(uri, identifier ?? DEFAULT_PULL_IDENTIFIER, report, requestedAt);
    }
  }

  async #waitForNextEvent(deadline: number): Promise<void> {
    const timeoutMs = Math.max(0, Math.min(EVENT_WAIT_TICK_MS, deadline - Date.now()));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });

    await Promise.race([this.#nextEvent.promise, timeout]);
    clearTimeout(timer);
  }

  async #waitForQuiet(deadline: number): Promise<void> {
    while (this.#activity.isBusy(Date.now()) && Date.now() < deadline && !this.#hasExited) {
      await this.#waitForNextEvent(deadline);
    }
  }

  async #waitForResponse<T>(response: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
    });

    try {
      return await Promise.race([response, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
