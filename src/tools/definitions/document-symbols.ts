import { DocumentSymbolRequest } from "vscode-languageserver-protocol";
import type { ToolDefinition } from "./tool.ts";

export const documentSymbols: ToolDefinition = {
  name: "lsp_document_symbols",
  capability: "documentSymbolProvider",
  description: "List all symbols (functions, classes, variables) in a file.",
  kind: "file",
  request: (client, { textDocument }) => client.sendRequest(DocumentSymbolRequest.type, { textDocument }),
};
