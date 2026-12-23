import type { Diagnostic, DocumentUri } from "vscode-languageserver-protocol";

import type { LspBinaryFinder } from "./binaries.ts";
import type { LspClient } from "./client.ts";
import type { LspWorkspaceFinder } from "./workspace.ts";

export interface LspClientExit {
  isExpected: boolean;
}

export type LspClientStarter = (definition: LspServerDefinition, directory: string) => Promise<LspClientStartResult>;

export type LspClientStartResult = { status: "ok"; client: LspClient } | { status: "unavailable"; reason: string };

export type LspDiagnosticsListener = (
  uri: DocumentUri,
  previous: ReadonlyArray<Diagnostic>,
  current: ReadonlyArray<Diagnostic>,
) => void;

export type LspRequestSender = Pick<LspClient, "sendRequest">;

export type LspLaunchResult =
  | { status: "ok"; process: LspProcessConfig; protocol: LspProtocolConfig }
  | { status: "unavailable"; reason: string };

export interface LspProcessConfig {
  command: Array<string>;
  env?: Record<string, string>;
}

export interface LspProtocolConfig {
  languageId?: string;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type
  initializationOptions?: Record<string, unknown>;
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type
  workspaceConfiguration?: Record<string, unknown>;
  diagnosticsProgressTokenPrefix?: string;
}

export interface LspServerDefinition {
  id: string;
  extensions: ReadonlyArray<string> | "all";
  disabledByDefault?: boolean;
  replacesServerIDs?: ReadonlyArray<string>;
  findWorkspaceDirectory(file: string, finder: LspWorkspaceFinder): Promise<string | undefined>;
  findLaunchConfig(directory: string, finder: LspBinaryFinder): Promise<LspLaunchResult>;
}

export interface LspDocument {
  readonly requestedUri: DocumentUri;
  readonly resolvedUri: DocumentUri;
  readonly version: number;
  readonly text: string;
}

export type LspServerResult<T> =
  | { serverID: string; status: "ok"; value: T }
  | { serverID: string; status: "unavailable"; reason: string }
  | { serverID: string; status: "failed"; reason: string };

export type LspServerState = "idle" | "starting" | "ready" | "retrying" | "failed" | "unavailable" | "stopped";

export interface LspServerStatus {
  serverID: string;
  workspaceDirectory: string;
  state: LspServerState;
  reason?: string;
}
