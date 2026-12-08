import { DocumentSymbolRequest } from "vscode-languageserver-protocol";

import { formatToolError, formatToolResult } from "../format.ts";
import type { ToolDefinition } from "../tool.ts";

const DOCUMENT_SYMBOLS_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "The absolute or relative path to the file",
    },
  },
  required: ["path"],
  additionalProperties: false,
} as const;

export const documentSymbols: ToolDefinition = {
  name: "lsp_document_symbols",
  description: "List all symbols (functions, classes, variables) in a file.",
  input: DOCUMENT_SYMBOLS_INPUT,
  sendRequest: async (file, _input, _options, directory, service) => {
    const result = await service.sendFileRequest(file, "documentSymbolProvider", (textDocument, sender) =>
      sender.sendRequest(DocumentSymbolRequest.type, { textDocument }),
    );

    if (result.status !== "ok") {
      throw new Error(formatToolError(result, file, undefined, directory));
    }

    return formatToolResult(result, undefined, undefined, directory);
  },
};
