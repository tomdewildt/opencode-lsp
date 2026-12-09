import type { OpencodeToolEvent } from "../../types.ts";
import { isJsonObject } from "../../utils.ts";
import { formatDiagnosticsReport } from "../format.ts";
import { findToolString } from "../hook.ts";
import type { HookDefinition } from "../hook.ts";

interface EditTool {
  findEditedFiles: (event: OpencodeToolEvent) => Array<string | undefined>;
  shouldReportRelatedFiles: boolean;
}

const EDIT_TOOLS_BY_NAME: ReadonlyMap<string, EditTool> = new Map([
  [
    "edit",
    {
      findEditedFiles: ({ input }) => [findToolString(input, "path")],
      shouldReportRelatedFiles: false,
    },
  ],
  [
    "write",
    {
      findEditedFiles: ({ input, result }) => [
        findToolString(result.output, "target") ?? findToolString(input, "path"),
      ],
      shouldReportRelatedFiles: true,
    },
  ],
  [
    "patch",
    {
      findEditedFiles: ({ result }) => findFilesEditedByPatch(result.metadata),
      shouldReportRelatedFiles: false,
    },
  ],
]);

export const edit: HookDefinition = {
  name: "edit",
  toolNames: [...EDIT_TOOLS_BY_NAME.keys()],
  findFiles: (event) => EDIT_TOOLS_BY_NAME.get(event.tool)?.findEditedFiles(event) ?? [],
  sendRequest: async (files, event, options, directory, service) => {
    const shouldReportRelatedFiles = EDIT_TOOLS_BY_NAME.get(event.tool)?.shouldReportRelatedFiles ?? false;
    try {
      const report = await service.diagnoseFiles(files, {
        timeoutMs: options.diagnosticsTimeoutMs,
        shouldReportRelatedFiles,
      });
      const blocks = formatDiagnosticsReport(report, directory, options);
      event.result = { ...event.result, content: buildToolResultContent(event.result.content, blocks) };
    } catch {
      // Diagnostics are best effort, never fail the edit that triggered them.
    }
  },
};

function findFilesEditedByPatch(metadata: unknown): Array<string | undefined> {
  const field = isJsonObject(metadata) ? metadata.files : undefined;
  const files: ReadonlyArray<unknown> = Array.isArray(field) ? field : [];
  return files
    .values()
    .filter((file) => findToolString(file, "status") !== "deleted")
    .map((file) => findToolString(file, "file"))
    .toArray();
}

function buildToolResultContent<C>(
  content: string | ReadonlyArray<C> | undefined,
  blocks: ReadonlyArray<string>,
): string | ReadonlyArray<C | { type: "text"; text: string }> | undefined {
  if (blocks.length === 0 || content === undefined) {
    return content;
  }
  if (typeof content === "string") {
    return content + blocks.map((block) => `\n\n${block}`).join("");
  }
  return [...content, ...blocks.map((text) => ({ type: "text" as const, text }))];
}
