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
  const parsedInput = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof parsedInput.path !== "string") {
    throw new Error("`path` must be a string.");
  }

  for (const [key, minimum] of Object.entries({ line: 1, character: 1, offset: 0, limit: 1 })) {
    const value = parsedInput[key];
    if (value !== undefined && (!Number.isInteger(value) || (value as number) < minimum)) {
      throw new Error(`\`${key}\` must be an integer of at least ${minimum}.`);
    }
  }

  for (const key of ["symbol", "query"]) {
    if (parsedInput[key] !== undefined && typeof parsedInput[key] !== "string") {
      throw new Error(`\`${key}\` must be a string.`);
    }
  }

  return parsedInput as unknown as ToolInput;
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
    metadata: { tool: tool, path: file },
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
