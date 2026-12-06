import { DefinitionRequest } from "vscode-languageserver-protocol";
import type { ToolDefinition } from "./tool.ts";

export const definition: ToolDefinition = {
  name: "lsp_definition",
  capability: "definitionProvider",
  description: "Find where the symbol at a position is defined.",
  kind: "position",
  request: (client, { textDocument, position }) =>
    client.sendRequest(DefinitionRequest.type, { textDocument, position }),
};
