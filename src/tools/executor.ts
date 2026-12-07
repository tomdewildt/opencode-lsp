import type { Plugin } from "@opencode/plugin";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type Position, type ServerCapabilities, WorkspaceSymbolRequest } from "vscode-languageserver-protocol";
import type { LegacyLspClient as LspClient } from "../lsp/legacy.ts";
import type { LegacyLspManager as LspManager, ServerFailure } from "../lsp/legacy.ts";
import type { OpencodeTool } from "./builder.ts";
import type { ToolDefinition } from "./definitions/tool.ts";
import {
  findMatchingSymbols,
  findSymbolNamePosition,
  formatMatchingSymbols,
  getSymbolRange,
  parseQualifiedSymbolName,
  type WorkspaceSymbolResult,
} from "./symbols.ts";

type ToolContext = Parameters<OpencodeTool["execute"]>[1];

interface ToolInput {
  path: string;
  line?: number;
  character?: number;
  symbol?: string;
  query?: string;
}

interface RequestLocation {
  file: string;
  position: Position;
  // The running servers that can answer requests about the file.
  clients: readonly LspClient[];
}

export async function executeTool(
  toolDefinition: ToolDefinition,
  rawInput: unknown,
  context: ToolContext,
  manager: LspManager,
  projectDirectory: string,
  permission: Plugin.Context["permission"],
): ReturnType<OpencodeTool["execute"]> {
  const input = rawInput as ToolInput;
  const file = path.resolve(projectDirectory, input.path);

  await assertPermission(permission, context, toolDefinition.name, file);
  await assertValidInput(toolDefinition, input, file);
  const { clients: clientsForFile, unavailableServers } = await manager.syncFileToServers(file, false);
  assertCapabilitySupported(toolDefinition.capability, clientsForFile, unavailableServers);

  const symbol = toolDefinition.kind === "position" ? input.symbol : undefined;
  const requestLocation = symbol
    ? await findSymbolLocation(symbol, clientsForFile, manager, projectDirectory)
    : getInputLocation(file, input, clientsForFile);
  const results = await sendRequestToClients(toolDefinition, requestLocation, input.query ?? "", projectDirectory);

  return buildToolResult(results, symbol, requestLocation, projectDirectory);
}

async function assertPermission(
  permission: Plugin.Context["permission"],
  context: ToolContext,
  toolName: string,
  file: string,
): Promise<void> {
  // 'assert' exists since opencode 2.0.29. Older hosts only honor deny rules through `options.permission`.
  await permission.assert?.({
    sessionID: context.sessionID,
    agent: context.agent,
    action: "lsp",
    resources: ["*"],
    save: ["*"],
    metadata: { tool: toolName, path: file },
    source: { type: "tool", messageID: context.messageID, id: context.id },
  });
}

async function assertValidInput(toolDefinition: ToolDefinition, input: ToolInput, file: string): Promise<void> {
  if (!(await Bun.file(file).exists())) {
    throw new Error(`File not found: ${file}`);
  }

  const hasLineAndCharacter = input.line !== undefined && input.character !== undefined;
  if (toolDefinition.kind === "position" && input.symbol === undefined && !hasLineAndCharacter) {
    throw new Error("Pass either `symbol`, or both `line` and `character`.");
  }
}

function assertCapabilitySupported(
  capability: keyof ServerCapabilities,
  clients: readonly LspClient[],
  unavailableServers: readonly ServerFailure[],
): void {
  if (!clients.some((client) => client.hasCapability(capability))) {
    throw new Error(formatUnsupportedMessage(capability, clients, unavailableServers));
  }
}

export function formatUnsupportedMessage(
  capability: keyof ServerCapabilities,
  connectedClients: readonly Pick<LspClient, "serverID">[],
  unavailableServers: readonly ServerFailure[],
): string {
  const feature = capability.replace(/Provider$/, "");
  const connectedServerIDs = connectedClients.map((client) => client.serverID).join(", ");
  const headline =
    connectedClients.length === 0
      ? "No LSP server available for this file type."
      : `No running LSP server for this file supports ${feature} (running: ${connectedServerIDs}).`;

  const unavailableServersText = unavailableServers.map((server) => `${server.serverID}: ${server.reason}`).join("; ");

  return unavailableServersText ? `${headline} Not available: ${unavailableServersText}.` : headline;
}

async function findSymbolLocation(
  symbol: string,
  clientsForFile: readonly LspClient[],
  manager: LspManager,
  projectDirectory: string,
): Promise<RequestLocation> {
  const symbolClients = clientsForFile.filter((client) => client.hasCapability("workspaceSymbolProvider"));
  if (symbolClients.length === 0) {
    throw new Error(
      "No running LSP server for this file can look symbols up by name. Pass line and character instead.",
    );
  }

  const qualifiedName = parseQualifiedSymbolName(symbol);
  const symbolsPerClient = await Promise.all(
    symbolClients.map(
      async (client): Promise<WorkspaceSymbolResult[]> =>
        (await client.sendRequest(WorkspaceSymbolRequest.type, { query: qualifiedName.name }).catch(() => null)) ?? [],
    ),
  );
  const matchingSymbols = findMatchingSymbols(symbolsPerClient.flat(), qualifiedName);

  const [matchingSymbol] = matchingSymbols;
  if (!matchingSymbol) {
    throw new Error(`No symbol named ${symbol} found. Check the spelling, or pass line and character instead.`);
  }
  if (matchingSymbols.length > 1) {
    throw new Error(
      `${symbol} matches ${matchingSymbols.length} symbols. Qualify it with its container or pass line and character:\n${formatMatchingSymbols(matchingSymbols, (uri) => formatSymbolPath(uri, projectDirectory))}`,
    );
  }

  const { uri } = matchingSymbol.location;
  if (!uri.startsWith("file://")) {
    throw new Error(`${symbol} is defined in ${uri}, which is not a file. Pass line and character instead.`);
  }

  const file = fileURLToPath(uri);
  const text = await readFile(file, "utf8");
  const position = findSymbolNamePosition(text, getSymbolRange(matchingSymbol)!, qualifiedName.name);

  const { clients } = await manager.syncFileToServers(file, false);
  if (clients.length > 0) {
    return { file, position, clients };
  }

  const symbolClient = symbolClients[symbolsPerClient.findIndex((symbols) => symbols.includes(matchingSymbol))]!;
  await symbolClient.syncFile(file, text, false);
  return { file, position, clients: [symbolClient] };
}

function formatSymbolPath(uri: string, projectDirectory: string): string {
  return uri.startsWith("file://") ? path.relative(projectDirectory, fileURLToPath(uri)) : uri;
}

function getInputLocation(file: string, input: ToolInput, clients: readonly LspClient[]): RequestLocation {
  return { file, position: { line: (input.line ?? 1) - 1, character: (input.character ?? 1) - 1 }, clients };
}

async function sendRequestToClients(
  toolDefinition: ToolDefinition,
  requestLocation: RequestLocation,
  query: string,
  projectDirectory: string,
): Promise<unknown[]> {
  const requestTarget = {
    textDocument: { uri: pathToFileURL(requestLocation.file).href },
    position: requestLocation.position,
    query,
  };
  const capableClients = requestLocation.clients.filter((client) => client.hasCapability(toolDefinition.capability));
  if (capableClients.length === 0) {
    const relativePath = path.relative(projectDirectory, requestLocation.file);
    throw new Error(
      `${formatUnsupportedMessage(toolDefinition.capability, requestLocation.clients, [])} (${relativePath})`,
    );
  }

  const outcomes = await Promise.allSettled(
    capableClients.map((client) => toolDefinition.request(client, requestTarget)),
  );
  const results = outcomes.flatMap((outcome) => (outcome.status === "fulfilled" ? [outcome.value] : []));
  const failureReasons = outcomes.flatMap((outcome, index) =>
    outcome.status === "rejected" ? [`${capableClients[index]!.serverID}: ${formatErrorReason(outcome.reason)}`] : [],
  );

  if (failureReasons.length === outcomes.length) {
    throw new Error(`LSP request failed (${failureReasons.join("; ")}).`);
  }

  return results.flat().filter((result) => result !== null && result !== undefined);
}

function formatErrorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildToolResult(
  results: readonly unknown[],
  symbol: string | undefined,
  requestLocation: RequestLocation,
  projectDirectory: string,
): Awaited<ReturnType<OpencodeTool["execute"]>> {
  const resultText = results.length === 0 ? "No results found" : JSON.stringify(results, null, 2);
  if (!symbol) {
    return { content: resultText, metadata: { result: results } };
  }

  const { line, character } = requestLocation.position;
  const relativePath = path.relative(projectDirectory, requestLocation.file);
  const resolvedSymbolNote = `Resolved ${symbol} to ${relativePath}:${line + 1}:${character + 1}`;

  return { content: `${resolvedSymbolNote}\n\n${resultText}`, metadata: { result: results } };
}
