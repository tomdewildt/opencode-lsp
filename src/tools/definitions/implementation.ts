import { ImplementationRequest } from "vscode-languageserver-protocol";
import type { ToolDefinition } from "./tool.ts";

export const implementation: ToolDefinition = {
  name: "lsp_implementation",
  capability: "implementationProvider",
  description: "Find implementations of the interface or abstract method at a position.",
  kind: "position",
  request: (client, { textDocument, position }) =>
    client.sendRequest(ImplementationRequest.type, { textDocument, position }),
};
