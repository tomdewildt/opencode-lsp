import path from "node:path";

import type { Diagnostic, DiagnosticSeverity } from "vscode-languageserver-protocol";

import type { OpencodeLspOptions } from "../options.ts";
import type { DiagnosedFile, DiagnosticsReport, RelatedFile } from "../service.ts";
import { DIAGNOSTICS_TOOL_NAME } from "../tools/definitions/diagnostics.ts";
import { formatDiagnostic, formatSeverityNoun, getReportedDiagnostics } from "../tools/format.ts";
import { PLUGIN_ID } from "../tui/rpc.ts";

const MAX_REPORTED_DIAGNOSTICS_PER_FILE = 20;
const MAX_REPORTED_RELATED_FILES = 5;
const MAX_REPORTED_RELATED_FILE_DIAGNOSTICS = 30;

interface ReportedFile {
  file: string;
  diagnostics: Array<Diagnostic>;
}

export function formatDiagnosticsReport(
  report: DiagnosticsReport,
  directory: string,
  options: OpencodeLspOptions,
): Array<string> {
  const diagnosedFileBlocks = report.diagnosedFiles
    .map((diagnosedFile) => formatDiagnosedFileBlock(diagnosedFile, directory, options))
    .filter((block) => block !== undefined);

  const relatedFiles = buildChangedRelatedFiles(report.relatedFiles, directory, options.severity);
  const relatedFileBlocks = formatRelatedFileBlocks(relatedFiles, options);

  return [...diagnosedFileBlocks, ...relatedFileBlocks];
}

function hasReportedDiagnosticsChanged(
  { previousDiagnostics, currentDiagnostics }: RelatedFile,
  severity: DiagnosticSeverity,
): boolean {
  const formatSignature = (diagnostics: ReadonlyArray<Diagnostic>) =>
    getReportedDiagnostics(diagnostics, severity).map(formatDiagnostic).sort().join("\n");
  return formatSignature(previousDiagnostics) !== formatSignature(currentDiagnostics);
}

function buildChangedRelatedFiles(
  files: ReadonlyArray<RelatedFile>,
  directory: string,
  severity: DiagnosticSeverity,
): Array<ReportedFile> {
  return files
    .values()
    .filter((file) => hasReportedDiagnosticsChanged(file, severity))
    .map(({ file, currentDiagnostics }) => ({
      file: path.relative(directory, file),
      diagnostics: getReportedDiagnostics(currentDiagnostics, severity),
    }))
    .filter(({ diagnostics }) => diagnostics.length > 0)
    .toArray();
}

function formatAttributeValue(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function formatDiagnosedFileBlock(
  diagnosedFile: DiagnosedFile,
  directory: string,
  options: OpencodeLspOptions,
): string | undefined {
  const file = path.relative(directory, diagnosedFile.file);
  const diagnostics = getReportedDiagnostics(diagnosedFile.diagnostics, options.severity);
  const { failedServers } = diagnosedFile;
  if (diagnostics.length === 0 && failedServers.length === 0) {
    return undefined;
  }

  const attributes: Record<string, string> = {};
  const instructions: Array<string> = [];
  if (diagnostics.length > 0) {
    instructions.push(`Fix these ${formatSeverityNoun(options.severity)}.`);
  }
  if (failedServers.length > 0) {
    attributes.incomplete = failedServers.map((failure) => failure.serverID).join(", ");
    instructions.push("Some servers did not report: re-check later or run the project's type checker.");
  }

  return formatReportedFileBlock(
    { file, diagnostics },
    attributes,
    MAX_REPORTED_DIAGNOSTICS_PER_FILE,
    instructions.join(" "),
    options,
  );
}

function formatHiddenFileBlock({ file }: ReportedFile, options: OpencodeLspOptions): string {
  const change = `Your edit changed ${formatSeverityNoun(options.severity)} here that are not shown.`;
  const instruction = options.tools[DIAGNOSTICS_TOOL_NAME]?.disabled
    ? "Run the project's type checker to see them."
    : `Call ${DIAGNOSTICS_TOOL_NAME} with path "${file}" to read them.`;
  return formatHookBlock({ file }, [`${change} ${instruction}`]);
}

function formatHookBlock(attributes: Record<string, string>, lines: ReadonlyArray<string>): string {
  const formattedAttributes = Object.entries({ hook: PLUGIN_ID, ...attributes })
    .map(([name, value]) => ` ${name}="${formatAttributeValue(value)}"`)
    .join("");
  return `<diagnostics${formattedAttributes}>\n${lines.join("\n")}\n</diagnostics>`;
}

function formatInstruction(instruction: string, hint: string, options: OpencodeLspOptions): string {
  if (options.tools[DIAGNOSTICS_TOOL_NAME]?.disabled) {
    return instruction;
  }
  return `${instruction} ${hint}`;
}

function formatRelatedFileBlocks(files: ReadonlyArray<ReportedFile>, options: OpencodeLspOptions): Array<string> {
  const instruction = `Your edit changed these ${formatSeverityNoun(options.severity)}: fix them.`;

  const blocks: Array<string> = [];
  let remaining = MAX_REPORTED_RELATED_FILE_DIAGNOSTICS;
  for (const reportedFile of files) {
    if (blocks.length === MAX_REPORTED_RELATED_FILES || remaining === 0) {
      break;
    }

    const limit = Math.min(MAX_REPORTED_DIAGNOSTICS_PER_FILE, remaining);
    blocks.push(formatReportedFileBlock(reportedFile, {}, limit, instruction, options));
    remaining -= Math.min(reportedFile.diagnostics.length, limit);
  }

  const hiddenFileBlocks = files.slice(blocks.length).map((file) => formatHiddenFileBlock(file, options));
  return [...blocks, ...hiddenFileBlocks];
}

function formatReportedFileBlock(
  { file, diagnostics }: ReportedFile,
  attributes: Record<string, string>,
  limit: number,
  instruction: string,
  options: OpencodeLspOptions,
): string {
  const lines = diagnostics.slice(0, limit).map(formatDiagnostic);

  const hiddenDiagnosticCount = diagnostics.length - limit;
  if (hiddenDiagnosticCount <= 0) {
    return formatHookBlock({ file, ...attributes }, [...lines, instruction]);
  }

  const hint = `Call ${DIAGNOSTICS_TOOL_NAME} with path "${file}" and offset ${limit} to read the rest.`;
  return formatHookBlock({ file, ...attributes }, [
    ...lines,
    `... and ${hiddenDiagnosticCount} more.`,
    formatInstruction(instruction, hint, options),
  ]);
}
