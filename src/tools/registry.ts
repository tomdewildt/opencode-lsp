import path from "node:path";

import type { OpencodeLspOptions } from "../options.ts";
import type { OpencodeLspService } from "../service.ts";
import type {
  OpencodePermission,
  OpencodeTool,
  OpencodeToolApi,
  OpencodeToolContext,
  OpencodeToolResult,
} from "../types.ts";
import { isJsonObject } from "../utils.ts";
import { callHierarchy } from "./definitions/call-hierarchy.ts";
import { definition } from "./definitions/definition.ts";
import { diagnostics } from "./definitions/diagnostics.ts";
import { documentSymbols } from "./definitions/document-symbols.ts";
import { hover } from "./definitions/hover.ts";
import { implementation } from "./definitions/implementation.ts";
import { incomingCalls } from "./definitions/incoming-calls.ts";
import { outgoingCalls } from "./definitions/outgoing-calls.ts";
import { references } from "./definitions/references.ts";
import { workspaceSymbols } from "./definitions/workspace-symbols.ts";
import type { ToolDefinition, ToolInput } from "./tool.ts";

export const DEFAULT_TOOL_DEFINITIONS: ReadonlyArray<ToolDefinition> = [
  definition,
  references,
  hover,
  implementation,
  documentSymbols,
  workspaceSymbols,
  callHierarchy,
  incomingCalls,
  outgoingCalls,
  diagnostics,
];

export function registerTools(
  definitions: ReadonlyArray<ToolDefinition>,
  directory: string,
  options: OpencodeLspOptions,
  api: OpencodeToolApi,
  service: OpencodeLspService,
  permission: OpencodePermission,
): ReturnType<OpencodeToolApi["transform"]> {
  const enabledDefinitions = definitions.filter((definition) => !options.tools[definition.name]?.disabled);

  return api.transform((editor) => {
    for (const definition of enabledDefinitions) {
      editor.add(buildTool(definition, directory, options, service, permission));
    }
  });
}

async function findPermittedFile(
  tool: string,
  filePath: string,
  context: OpencodeToolContext,
  directory: string,
  permission: OpencodePermission,
): Promise<string> {
  const file = path.resolve(directory, filePath);
  await sendPermissionRequest(tool, context, file, permission);
  if (!(await Bun.file(file).exists())) {
    throw new Error(`File not found: ${file}`);
  }
  return file;
}

function buildTool(
  definition: ToolDefinition,
  directory: string,
  options: OpencodeLspOptions,
  service: OpencodeLspService,
  permission: OpencodePermission,
): OpencodeTool {
  return {
    name: definition.name,
    description: `${definition.description} An error is returned when no language server handles the file type.`,
    input: definition.input,
    options: { codemode: false, permission: "lsp" },
    execute: (input, context) => sendToolRequest(definition, input, context, directory, options, service, permission),
  };
}

function parseToolInput(input: unknown): ToolInput {
  const fields = isJsonObject(input) ? input : {};
  const path = fields.path;
  if (typeof path !== "string") {
    throw new Error("`path` must be a string.");
  }

  const parsedInput: ToolInput = { path };
  for (const [key, minimum] of [
    ["line", 1],
    ["character", 1],
    ["offset", 0],
    ["limit", 1],
  ] as const) {
    const value = fields[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
      throw new Error(`\`${key}\` must be an integer of at least ${minimum}.`);
    }
    parsedInput[key] = value;
  }

  for (const key of ["symbol", "query"] as const) {
    const value = fields[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "string") {
      throw new Error(`\`${key}\` must be a string.`);
    }
    parsedInput[key] = value;
  }

  return parsedInput;
}

async function sendPermissionRequest(
  tool: string,
  context: OpencodeToolContext,
  file: string,
  permission: OpencodePermission,
): Promise<void> {
  await permission.assert?.({
    sessionID: context.sessionID,
    agent: context.agent,
    action: "lsp",
    resources: ["*"],
    save: ["*"],
    metadata: { tool, path: file },
    source: { type: "tool", messageID: context.messageID, id: context.id },
  });
}

async function sendToolRequest(
  definition: ToolDefinition,
  input: unknown,
  context: OpencodeToolContext,
  directory: string,
  options: OpencodeLspOptions,
  service: OpencodeLspService,
  permission: OpencodePermission,
): Promise<OpencodeToolResult> {
  const parsedInput = parseToolInput(input);
  const file = await findPermittedFile(definition.name, parsedInput.path, context, directory, permission);
  return definition.sendRequest(file, parsedInput, options, directory, service);
}
