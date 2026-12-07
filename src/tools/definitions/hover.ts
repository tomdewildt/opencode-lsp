import { HoverRequest } from "vscode-languageserver-protocol";

import { formatToolError, formatToolResult } from "../format.ts";
import { parsePositionInput, POSITION_INPUT } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";

export const hover: ToolDefinition = {
  name: "lsp_hover",
  description:
    "Get hover information (documentation, type info) for the symbol at a position. Pass either `line` and `character` (1-based, as shown in editors) or `symbol` to look the symbol up by name.",
  input: POSITION_INPUT,
  sendRequest: async (file, input, _options, directory, service) => {
    const result = await service.sendPositionRequest(
      parsePositionInput(file, input),
      "hoverProvider",
      (params, sender) => sender.sendRequest(HoverRequest.type, params),
    );

    if (result.status !== "ok") {
      throw new Error(formatToolError(result, file, input.symbol, directory));
    }

    return formatToolResult(result, input.symbol, undefined, directory);
  },
};
