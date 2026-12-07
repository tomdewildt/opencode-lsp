import { SymbolKind, WorkspaceSymbolRequest } from "vscode-languageserver-protocol";

import type { LspWorkspaceSymbol } from "../../lsp/symbols.ts";
import { formatToolError, formatToolResult } from "../format.ts";
import type { ToolDefinition } from "../tool.ts";

const DEFAULT_WORKSPACE_SYMBOLS_LIMIT = 10;

export const WORKSPACE_SYMBOLS_TOOL_NAME = "lsp_workspace_symbols";

// Servers also return fields, properties, parameters and the like. These kinds are listed first, so the first page
// holds the declarations a query is usually after.
const PREFERRED_WORKSPACE_SYMBOL_KINDS: ReadonlyArray<SymbolKind> = [
  SymbolKind.Class,
  SymbolKind.Method,
  SymbolKind.Enum,
  SymbolKind.Interface,
  SymbolKind.Function,
  SymbolKind.Variable,
  SymbolKind.Constant,
  SymbolKind.Struct,
];

const WORKSPACE_SYMBOLS_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "Any file in the project with the language to search. Used to select and start the language server.",
    },
    query: {
      type: "string",
      description: "Query to filter symbols by. Empty string requests all symbols.",
    },
    offset: {
      type: "integer",
      minimum: 0,
      description: "Number of symbols to skip, to read the next page. Defaults to 0.",
    },
    limit: {
      type: "integer",
      minimum: 1,
      description: `Maximum number of symbols to return. Defaults to ${DEFAULT_WORKSPACE_SYMBOLS_LIMIT}.`,
    },
  },
  required: ["path", "query"],
  additionalProperties: false,
} as const;

export const workspaceSymbols: ToolDefinition = {
  name: WORKSPACE_SYMBOLS_TOOL_NAME,
  description: "List project-wide symbols (classes, functions, methods, variables) matching a query.",
  input: WORKSPACE_SYMBOLS_INPUT,
  sendRequest: async (file, input, _options, directory, service) => {
    const result = await service.sendFileRequest(file, "workspaceSymbolProvider", async (_textDocument, sender) => {
      const symbols: Array<LspWorkspaceSymbol> =
        (await sender.sendRequest(WorkspaceSymbolRequest.type, { query: input.query ?? "" })) ?? [];
      const preferredSymbols = symbols.filter((symbol) => PREFERRED_WORKSPACE_SYMBOL_KINDS.includes(symbol.kind));
      const otherSymbols = symbols.filter((symbol) => !PREFERRED_WORKSPACE_SYMBOL_KINDS.includes(symbol.kind));

      return [...preferredSymbols, ...otherSymbols];
    });

    if (result.status !== "ok") {
      throw new Error(formatToolError(result, file, undefined, directory));
    }

    const page = { offset: input.offset ?? 0, limit: input.limit ?? DEFAULT_WORKSPACE_SYMBOLS_LIMIT };
    return formatToolResult(result, undefined, page, directory);
  },
};
