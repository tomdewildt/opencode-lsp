import {
  type CallHierarchyItem,
  CallHierarchyPrepareRequest,
  type TextDocumentPositionParams,
} from "vscode-languageserver-protocol";

import type { LspRequestSender } from "../lsp/types.ts";
import type { OpencodeLspOptions } from "../options.ts";
import type { OpencodeLspService, PositionRequestInput } from "../service.ts";
import type { OpencodeTool, OpencodeToolResult } from "../types.ts";

// Here and not in its tool file: format.ts names it, and that tool file imports format.ts.
export const WORKSPACE_SYMBOLS_TOOL_NAME = "lsp_workspace_symbols";

export const POSITION_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description:
        "The file to operate on. With `symbol`, any file in the same project and language, used to pick the language server.",
    },
    line: {
      type: "integer",
      minimum: 1,
      description: "The line number (1-based, as shown in editors)",
    },
    character: {
      type: "integer",
      minimum: 1,
      description: "The character offset (1-based, as shown in editors)",
    },
    symbol: {
      type: "string",
      description:
        "Symbol name instead of line and character, optionally qualified with its container: `SqlBuilder.toCommand`, `pkg.Handler`, `Type::member`.",
    },
  },
  required: ["path"],
  additionalProperties: false,
} as const;

export interface ToolDefinition {
  name: string;
  description: string;
  input: OpencodeTool["input"];
  sendRequest(
    file: string,
    input: ToolInput,
    options: OpencodeLspOptions,
    directory: string,
    service: OpencodeLspService,
  ): Promise<OpencodeToolResult>;
}

export interface ToolInput {
  path: string;
  line?: number;
  character?: number;
  symbol?: string;
  query?: string;
  offset?: number;
  limit?: number;
}

export async function findCallHierarchyItem(
  params: TextDocumentPositionParams,
  sender: LspRequestSender,
): Promise<CallHierarchyItem | undefined> {
  const items = await sender.sendRequest(CallHierarchyPrepareRequest.type, params);
  return items?.[0];
}

export function parsePositionInput(file: string, { line, character, symbol }: ToolInput): PositionRequestInput {
  if (symbol !== undefined) {
    return { file, symbol };
  }
  if (line === undefined || character === undefined) {
    throw new Error("Pass either `symbol`, or both `line` and `character`.");
  }
  return { file, position: { line: line - 1, character: character - 1 } };
}
