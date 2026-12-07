import type { OpencodeToolEvent } from "../../types.ts";
import { formatDiagnosticsReport } from "../format.ts";
import { getToolField } from "../hook.ts";
import type { HookDefinition } from "../hook.ts";

interface EditTool {
  findEditedFiles: (event: OpencodeToolEvent) => Array<unknown>;
  shouldReportRelatedFiles: boolean;
}

const EDIT_TOOLS_BY_NAME: Readonly<Record<string, EditTool>> = {
  edit: {
    findEditedFiles: ({ input }) => [getToolField(input, "path")],
    shouldReportRelatedFiles: false,
  },
  write: {
    findEditedFiles: ({ input, result }) => [getToolField(result.output, "target") ?? getToolField(input, "path")],
    shouldReportRelatedFiles: true,
  },
  patch: {
    findEditedFiles: ({ result }) => findFilesEditedByPatch(result.metadata),
    shouldReportRelatedFiles: false,
  },
};

export const edit: HookDefinition = {
  name: "edit",
  toolNames: Object.keys(EDIT_TOOLS_BY_NAME),
  findFiles: (event) => EDIT_TOOLS_BY_NAME[event.tool]?.findEditedFiles(event) ?? [],
  sendRequest: async (files, event, options, directory, service) => {
    const { shouldReportRelatedFiles } = EDIT_TOOLS_BY_NAME[event.tool]!;
    try {
      const report = await service.diagnoseFiles(files, {
        timeoutMs: options.diagnosticsTimeoutMs,
        shouldReportRelatedFiles,
      });
      const text = formatDiagnosticsReport(report, directory, options);
      event.result = { ...event.result, content: buildToolResultContent(event.result.content, text) };
    } catch {
      // Diagnostics are best effort, never fail the edit that triggered them.
    }
  },
};

function findFilesEditedByPatch(metadata: unknown): Array<unknown> {
  const files = getToolField(metadata, "files");
  if (!Array.isArray(files)) {
    return [];
  }

  return files.filter((file) => getToolField(file, "status") !== "deleted").map((file) => getToolField(file, "file"));
}

function buildToolResultContent<C>(
  content: string | ReadonlyArray<C> | undefined,
  text: string,
): string | ReadonlyArray<C | { type: "text"; text: string }> | undefined {
  if (!text || content === undefined) {
    return content;
  }
  if (typeof content === "string") {
    return content + text;
  }
  return [...content, { type: "text", text }];
}
