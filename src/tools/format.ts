import path from "node:path";
import { fileURLToPath } from "node:url";

import { DiagnosticSeverity } from "vscode-languageserver-protocol";
import type { Diagnostic, ServerCapabilities } from "vscode-languageserver-protocol";

import { LspSymbolQuery } from "../lsp/symbols.ts";
import type { LspWorkspaceSymbol } from "../lsp/symbols.ts";
import type { DiagnosedFile, ServerFailure, ToolRequestResult } from "../service.ts";
import type { OpencodeToolResult } from "../types.ts";
import { WORKSPACE_SYMBOLS_TOOL_NAME } from "./definitions/workspace-symbols.ts";

const LABEL_BY_SEVERITY: Readonly<Record<DiagnosticSeverity, string>> = {
  [DiagnosticSeverity.Error]: "ERROR",
  [DiagnosticSeverity.Warning]: "WARN",
  [DiagnosticSeverity.Information]: "INFO",
  [DiagnosticSeverity.Hint]: "HINT",
};
const MAX_LISTED_MATCHING_SYMBOLS = 10;

export interface ToolResultPage {
  offset: number;
  limit: number;
}

export function getReportedDiagnostics(
  diagnostics: ReadonlyArray<Diagnostic>,
  severity: DiagnosticSeverity,
): Array<Diagnostic> {
  return diagnostics.filter((diagnostic) => (diagnostic.severity ?? DiagnosticSeverity.Error) <= severity);
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  const label = LABEL_BY_SEVERITY[diagnostic.severity ?? DiagnosticSeverity.Error];
  const { line, character } = diagnostic.range.start;
  return `${label} [${line + 1}:${character + 1}] ${diagnostic.message}`;
}

export function formatDiagnosticsBlock(file: string, diagnostics: ReadonlyArray<Diagnostic>, note?: string): string {
  const lines = diagnostics.map(formatDiagnostic);
  if (note) {
    lines.push(note);
  }
  return `<diagnostics file="${file}">\n${lines.join("\n")}\n</diagnostics>`;
}

export function formatDiagnosticsPage(
  diagnosedFile: DiagnosedFile,
  page: ToolResultPage,
  projectDirectory: string,
  severity: DiagnosticSeverity,
): string {
  const label = path.relative(projectDirectory, diagnosedFile.file);
  const noun = formatSeverityNoun(severity);
  const reportedDiagnostics = getReportedDiagnostics(diagnosedFile.diagnostics, severity);
  const pageDiagnostics = reportedDiagnostics.slice(page.offset, page.offset + page.limit);

  const sections: Array<string> = [];
  if (pageDiagnostics.length > 0) {
    sections.push(
      formatDiagnosticsBlock(diagnosedFile.file, pageDiagnostics),
      formatPageNote(page, pageDiagnostics.length, reportedDiagnostics.length, noun),
    );
  } else if (reportedDiagnostics.length > 0) {
    sections.push(`No LSP ${noun} at offset ${page.offset}; ${label} has ${reportedDiagnostics.length}.`);
  } else {
    sections.push(`No LSP ${noun} in ${label}.`);
  }
  for (const failure of diagnosedFile.failedServers) {
    sections.push(formatIncompleteDiagnosticsNote(label, failure));
  }

  return sections.filter(Boolean).join("\n\n");
}

export function formatIncompleteDiagnosticsNote(label: string, failure: ServerFailure): string {
  return `LSP diagnostics for ${label} are incomplete (${formatServerFailures([failure])}). Re-check later or run the project's type checker.`;
}

export function formatNoServerMessage(unavailableServers: ReadonlyArray<ServerFailure>): string {
  return formatUnavailableServersNote("No LSP server available for this file type.", unavailableServers);
}

export function formatSeverityNoun(severity: DiagnosticSeverity): string {
  return severity === DiagnosticSeverity.Error ? "errors" : "diagnostics";
}

export function formatToolError(
  requestResult: Exclude<ToolRequestResult, { status: "ok" }>,
  file: string,
  symbol: string | undefined,
  projectDirectory: string,
): string {
  switch (requestResult.status) {
    case "unsupported": {
      const message = formatUnsupportedMessage(requestResult.capability, requestResult.runningServerIDs, [
        ...requestResult.unavailableServers,
        ...requestResult.failedServers,
      ]);
      // A symbol can resolve to another file than the one passed, so that file is named.
      return requestResult.file === file
        ? message
        : `${message} (${path.relative(projectDirectory, requestResult.file)})`;
    }
    case "failed": {
      return `LSP request failed (${formatServerFailures(requestResult.failedServers)}).`;
    }
    case "noSymbolServer":
      return "No running LSP server for this file can look symbols up by name. Pass line and character instead.";
    case "symbolNotFound":
      return `No symbol named ${symbol} found. Check the spelling, or pass line and character instead.`;
    case "symbolAmbiguous":
      return `${symbol} matches ${requestResult.symbols.length} symbols. Qualify it with its container or pass line and character:\n${formatMatchingSymbols(requestResult.symbols, projectDirectory)}`;
    case "symbolNotAFile":
      return `${symbol} is defined in ${requestResult.uri}, which is not a file. Pass line and character instead.`;
  }
}

export function formatToolResult(
  { results, symbolLocation }: Extract<ToolRequestResult, { status: "ok" }>,
  symbol: string | undefined,
  page: ToolResultPage | undefined,
  projectDirectory: string,
): OpencodeToolResult {
  const pageResults = page ? results.slice(page.offset, page.offset + page.limit) : results;
  const sections = [pageResults.length === 0 ? "No results found" : JSON.stringify(pageResults, null, 2)];
  if (page) {
    sections.push(formatPageNote(page, pageResults.length, results.length, "results"));
  }
  if (symbol && symbolLocation) {
    const { line, character } = symbolLocation.position;
    const relativePath = path.relative(projectDirectory, symbolLocation.file);
    sections.unshift(`Resolved ${symbol} to ${relativePath}:${line + 1}:${character + 1}`);
  }

  return { content: sections.filter(Boolean).join("\n\n"), metadata: { result: pageResults } };
}

function formatMatchingSymbols(symbols: ReadonlyArray<LspWorkspaceSymbol>, projectDirectory: string): string {
  const lines = symbols.slice(0, MAX_LISTED_MATCHING_SYMBOLS).map((matchingSymbol) => {
    const range = LspSymbolQuery.getSymbolRange(matchingSymbol);
    const positionNote = range ? `:${range.start.line + 1}:${range.start.character + 1}` : "";
    const containerNote = matchingSymbol.containerName ? ` (in ${matchingSymbol.containerName})` : "";
    const symbolPath = formatSymbolPath(matchingSymbol.location.uri, projectDirectory);
    return `- ${matchingSymbol.name}${containerNote} at ${symbolPath}${positionNote}`;
  });

  const hiddenSymbolCount = symbols.length - MAX_LISTED_MATCHING_SYMBOLS;
  if (hiddenSymbolCount > 0) {
    // Every matching symbol carries the queried name.
    const { name } = symbols[0];
    lines.push(
      `... and ${hiddenSymbolCount} more. Call ${WORKSPACE_SYMBOLS_TOOL_NAME} with query "${name}" to page through all of them.`,
    );
  }

  return lines.join("\n");
}

// Empty when the page holds everything, so a short result carries no note.
function formatPageNote(page: ToolResultPage, pageCount: number, totalCount: number, noun: string): string {
  const pageEnd = page.offset + pageCount;
  if (page.offset === 0 && pageEnd >= totalCount) {
    return "";
  }

  const note = `Showing ${page.offset + 1}-${pageEnd} of ${totalCount} ${noun}.`;
  if (pageEnd >= totalCount) {
    return note;
  }
  return `${note} Call again with offset ${pageEnd} for the next ones.`;
}

function formatServerFailures(failures: ReadonlyArray<ServerFailure>): string {
  return failures.map((failure) => `${failure.serverID}: ${failure.reason}`).join("; ");
}

function formatSymbolPath(uri: string, projectDirectory: string): string {
  return uri.startsWith("file://") ? path.relative(projectDirectory, fileURLToPath(uri)) : uri;
}

function formatUnavailableServersNote(headline: string, unavailableServers: ReadonlyArray<ServerFailure>): string {
  if (unavailableServers.length === 0) {
    return headline;
  }
  return `${headline} Not available: ${formatServerFailures(unavailableServers)}.`;
}

function formatUnsupportedMessage(
  capability: keyof ServerCapabilities,
  runningServerIDs: ReadonlyArray<string>,
  unavailableServers: ReadonlyArray<ServerFailure>,
): string {
  if (runningServerIDs.length === 0) {
    return formatNoServerMessage(unavailableServers);
  }

  const feature = capability.replace(/Provider$/, "");
  const headline = `No running LSP server for this file supports ${feature} (running: ${runningServerIDs.join(", ")}).`;
  return formatUnavailableServersNote(headline, unavailableServers);
}
