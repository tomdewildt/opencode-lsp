import path from "node:path";

import type { Diagnostic, DiagnosticSeverity } from "vscode-languageserver-protocol";

import type { OpencodeLspOptions } from "../options.ts";
import type { DiagnosedFile, DiagnosticsReport, RelatedFile } from "../service.ts";
import { DIAGNOSTICS_TOOL_NAME } from "../tools/definitions/diagnostics.ts";
import {
  formatDiagnostic,
  formatDiagnosticsBlock,
  formatIncompleteDiagnosticsNote,
  formatSeverityNoun,
  getReportedDiagnostics,
} from "../tools/format.ts";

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
): string {
  const diagnosedFileSections = report.diagnosedFiles.flatMap((diagnosedFile) => {
    const label = path.relative(directory, diagnosedFile.file);
    const heading = report.diagnosedFiles.length > 1 ? `in ${label}` : "in this file";
    return formatDiagnosedFileSections(diagnosedFile, label, heading, options);
  });

  const relatedFiles = buildChangedRelatedFiles(report.relatedFiles, options.severity);
  const relatedFileSections = formatRelatedFileSections(relatedFiles, options);

  return [...diagnosedFileSections, ...relatedFileSections].map((section) => `\n\n${section}`).join("");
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
  severity: DiagnosticSeverity,
): Array<ReportedFile> {
  return files
    .values()
    .filter((file) => hasReportedDiagnosticsChanged(file, severity))
    .map(({ file, currentDiagnostics }) => ({
      file,
      diagnostics: getReportedDiagnostics(currentDiagnostics, severity),
    }))
    .filter(({ diagnostics }) => diagnostics.length > 0)
    .toArray();
}

function formatDiagnosedFileSections(
  diagnosedFile: DiagnosedFile,
  label: string,
  heading: string,
  options: OpencodeLspOptions,
): Array<string> {
  const notes = diagnosedFile.failedServers.map((failure) => formatIncompleteDiagnosticsNote(label, failure));

  const diagnostics = getReportedDiagnostics(diagnosedFile.diagnostics, options.severity);
  if (diagnostics.length === 0) {
    return notes;
  }

  const block = formatReportedFileBlock(
    { file: diagnosedFile.file, diagnostics },
    MAX_REPORTED_DIAGNOSTICS_PER_FILE,
    options,
  );

  return [`LSP ${formatSeverityNoun(options.severity)} detected ${heading}, please fix:\n${block}`, ...notes];
}

function formatHiddenNote(note: string, hint: string, options: OpencodeLspOptions): string {
  if (options.tools[DIAGNOSTICS_TOOL_NAME]?.disabled) {
    return note;
  }
  return `${note} ${hint}`;
}

function formatHiddenRelatedFilesNote(files: ReadonlyArray<ReportedFile>, options: OpencodeLspOptions): string {
  const noun = files.length === 1 ? "file" : "files";
  const list = files.map(({ file, diagnostics }) => `${file} (${diagnostics.length})`).join(", ");

  return formatHiddenNote(
    `LSP ${formatSeverityNoun(options.severity)} also changed in ${files.length} more ${noun}: ${list}.`,
    `Call ${DIAGNOSTICS_TOOL_NAME} with their path to read them.`,
    options,
  );
}

function formatRelatedFileSections(files: ReadonlyArray<ReportedFile>, options: OpencodeLspOptions): Array<string> {
  const sections: Array<string> = [];
  let remaining = MAX_REPORTED_RELATED_FILE_DIAGNOSTICS;
  for (const reportedFile of files) {
    if (sections.length === MAX_REPORTED_RELATED_FILES || remaining === 0) {
      break;
    }

    const limit = Math.min(MAX_REPORTED_DIAGNOSTICS_PER_FILE, remaining);
    const block = formatReportedFileBlock(reportedFile, limit, options);
    sections.push(`LSP ${formatSeverityNoun(options.severity)} detected in other files:\n${block}`);
    remaining -= Math.min(reportedFile.diagnostics.length, limit);
  }

  const hiddenFiles = files.slice(sections.length);
  if (hiddenFiles.length > 0) {
    sections.push(formatHiddenRelatedFilesNote(hiddenFiles, options));
  }
  return sections;
}

function formatReportedFileBlock(
  { file, diagnostics }: ReportedFile,
  limit: number,
  options: OpencodeLspOptions,
): string {
  const hiddenDiagnosticCount = diagnostics.length - limit;
  if (hiddenDiagnosticCount <= 0) {
    return formatDiagnosticsBlock(file, diagnostics);
  }

  const note = formatHiddenNote(
    `... and ${hiddenDiagnosticCount} more.`,
    `Call ${DIAGNOSTICS_TOOL_NAME} with path "${file}" and offset ${limit} to read them.`,
    options,
  );
  return formatDiagnosticsBlock(file, diagnostics.slice(0, limit), note);
}
