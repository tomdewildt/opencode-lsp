import {
  type CallHierarchyItem,
  CallHierarchyPrepareRequest,
  type ServerCapabilities,
  type TextDocumentPositionParams,
} from "vscode-languageserver-protocol";
import type { LegacyLspClient as LspClient } from "../../lsp/legacy.ts";
import type { OpencodeTool } from "../builder.ts";

export type ToolRequestTarget = TextDocumentPositionParams & { query: string };

export type ToolKind = "file" | "position" | "workspace";

export interface ToolDefinition {
  name: string;
  capability: keyof ServerCapabilities;
  description: string;
  kind: ToolKind;
  request: (client: LspClient, target: ToolRequestTarget) => Promise<unknown>;
}

const FILE_INPUT = {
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

const POSITION_INPUT = {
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

const WORKSPACE_INPUT = {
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
  },
  required: ["path", "query"],
  additionalProperties: false,
} as const;

export const TOOL_INPUT: Readonly<Record<ToolKind, OpencodeTool["input"]>> = {
  file: FILE_INPUT,
  position: POSITION_INPUT,
  workspace: WORKSPACE_INPUT,
};

export async function findCallHierarchyItem(
  client: LspClient,
  { textDocument, position }: ToolRequestTarget,
): Promise<CallHierarchyItem | undefined> {
  const callHierarchyItems = await client.sendRequest(CallHierarchyPrepareRequest.type, { textDocument, position });
  return callHierarchyItems?.[0];
}
