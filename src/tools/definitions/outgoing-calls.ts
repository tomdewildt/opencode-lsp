import { CallHierarchyOutgoingCallsRequest } from "vscode-languageserver-protocol";

import { formatToolError, formatToolResult } from "../format.ts";
import { findCallHierarchyItem, parsePositionInput, POSITION_INPUT } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";

export const outgoingCalls: ToolDefinition = {
  name: "lsp_outgoing_calls",
  description:
    "Find all functions and methods called by the function at a position. Pass either `line` and `character` (1-based, as shown in editors) or `symbol` to look the symbol up by name.",
  input: POSITION_INPUT,
  sendRequest: async (file, input, _options, directory, service) => {
    const result = await service.sendPositionRequest(
      parsePositionInput(file, input),
      "callHierarchyProvider",
      async (params, sender) => {
        const item = await findCallHierarchyItem(params, sender);
        return item ? sender.sendRequest(CallHierarchyOutgoingCallsRequest.type, { item }) : [];
      },
    );

    if (result.status !== "ok") {
      throw new Error(formatToolError(result, file, input.symbol, directory));
    }

    return formatToolResult(result, input.symbol, undefined, directory);
  },
};
