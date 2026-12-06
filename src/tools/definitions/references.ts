import { ReferencesRequest } from "vscode-languageserver-protocol";
import type { ToolDefinition } from "./tool.ts";

export const references: ToolDefinition = {
  name: "lsp_references",
  capability: "referencesProvider",
  description: "Find all references to the symbol at a position, including its declaration.",
  kind: "position",
  request: (client, { textDocument, position }) =>
    client.sendRequest(ReferencesRequest.type, { textDocument, position, context: { includeDeclaration: true } }),
};
