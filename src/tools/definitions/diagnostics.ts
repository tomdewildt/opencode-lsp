import { formatDiagnosticsPage, formatNoServerMessage } from "../format.ts";
import type { ToolDefinition } from "../tool.ts";

const DEFAULT_DIAGNOSTICS_LIMIT = 50;

export const DIAGNOSTICS_TOOL_NAME = "lsp_diagnostics";

const DIAGNOSTICS_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "The absolute or relative path to the file",
    },
    offset: {
      type: "integer",
      minimum: 0,
      description: "Number of diagnostics to skip, to read the next page. Defaults to 0.",
    },
    limit: {
      type: "integer",
      minimum: 1,
      description: `Maximum number of diagnostics to return. Defaults to ${DEFAULT_DIAGNOSTICS_LIMIT}.`,
    },
  },
  required: ["path"],
  additionalProperties: false,
} as const;

export const diagnostics: ToolDefinition = {
  name: DIAGNOSTICS_TOOL_NAME,
  description:
    "List the LSP diagnostics of a file, at the configured severity. Use it to read diagnostics an edit report left out. Pass `offset` and `limit` to page through them.",
  input: DIAGNOSTICS_INPUT,
  sendRequest: async (file, input, options, directory, service) => {
    const report = await service.diagnoseFiles([file], {
      timeoutMs: options.diagnosticsTimeoutMs,
      shouldReportRelatedFiles: false,
    });

    const diagnosedFile = report.diagnosedFiles[0]!;
    if (diagnosedFile.runningServerIDs.length === 0 && diagnosedFile.failedServers.length === 0) {
      throw new Error(formatNoServerMessage(diagnosedFile.unavailableServers));
    }

    const page = { offset: input.offset ?? 0, limit: input.limit ?? DEFAULT_DIAGNOSTICS_LIMIT };
    const content = formatDiagnosticsPage(diagnosedFile, page, directory, options.severity);

    return { content, metadata: { result: diagnosedFile.diagnostics } };
  },
};
