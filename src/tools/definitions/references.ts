import { ReferencesRequest } from "vscode-languageserver-protocol";

import { formatToolError, formatToolResult } from "../format.ts";
import { parsePositionInput, POSITION_INPUT } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";

export const references: ToolDefinition = {
  name: "lsp_references",
  description:
    "Find all references to the symbol at a position, including its declaration. Pass either `line` and `character` (1-based, as shown in editors) or `symbol` to look the symbol up by name.",
  input: POSITION_INPUT,
  sendRequest: async (file, input, _options, directory, service) => {
    const result = await service.sendPositionRequest(
      parsePositionInput(file, input),
      "referencesProvider",
      (params, sender) =>
        sender.sendRequest(ReferencesRequest.type, { ...params, context: { includeDeclaration: true } }),
    );

    if (result.status !== "ok") {
      throw new Error(formatToolError(result, file, input.symbol, directory));
    }

    return formatToolResult(result, input.symbol, undefined, directory);
  },
};
