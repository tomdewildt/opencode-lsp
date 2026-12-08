import { TextDocument } from "vscode-languageserver-textdocument";

import { DEFAULT_SERVER_DEFINITIONS } from "../../../src/lsp/registry.ts";
import type { OpencodeLspServerOverride } from "../../../src/options.ts";
import plugin from "../../../src/server.ts";
import type { ToolInput } from "../../../src/tools/tool.ts";
import type { OpencodeTool } from "../../../src/types.ts";
import { FakeOpencodePermission } from "../../fixtures/permission.ts";
import { FakeOpencodeRpcApi } from "../../fixtures/rpc-api.ts";
import { FAKE_TOOL_CONTEXT, FakeOpencodeToolApi } from "../../fixtures/tool-api.ts";

export interface TestCase {
  testName: string;
  serverID: string;
  filePath: string;
  fixtureName?: string;
  expectedDiagnosticMessage?: string;
  absentDiagnosticMessage?: string;
  symbolName?: string;
  isSymbolLookupByPosition?: boolean;
  nodeModulesDirectory?: string;
  pluginOptions?: { servers?: Record<string, OpencodeLspServerOverride> };
}

const DIAGNOSTICS_TIMEOUT_MS = 30_000;
const PLUGIN_CLEANUPS: Array<() => Promise<void> | void> = [];

// Only the test case's server runs, so another server's diagnostics or failures can't decide the outcome.
function buildPluginOptions({ serverID, pluginOptions }: TestCase) {
  const testServerOverrides = pluginOptions?.servers ?? {};
  const otherServerOverrides = Object.fromEntries(
    DEFAULT_SERVER_DEFINITIONS.filter(({ id }) => id !== serverID).map(({ id }) => [id, { disabled: true }]),
  );
  return {
    severity: "hint",
    diagnosticsTimeout: DIAGNOSTICS_TIMEOUT_MS,
    servers: { ...otherServerOverrides, [serverID]: {}, ...testServerOverrides },
  };
}

export async function startPlugin(testCase: TestCase, projectDirectory: string) {
  const api = new FakeOpencodeToolApi();
  const cleanup = await plugin.setup({
    location: { directory: projectDirectory },
    options: buildPluginOptions(testCase),
    permission: new FakeOpencodePermission().getApi(),
    rpc: new FakeOpencodeRpcApi().getApi(),
    tool: api.getApi(),
  } as unknown as Parameters<typeof plugin.setup>[0]);
  if (cleanup) {
    PLUGIN_CLEANUPS.push(cleanup);
  }
  return { sendHookEvent: api.sendHookEvent, registeredTools: api.registeredTools };
}

// Returns undefined when the server does not support the request, so the case skips what its server can't do.
export async function sendToolRequest(
  toolName: string,
  input: ToolInput,
  tools: Array<OpencodeTool>,
): Promise<string | undefined> {
  const tool = tools.find(({ name }) => name === toolName);
  if (!tool) {
    throw new Error(`No tool named ${toolName}`);
  }
  try {
    const result = await tool.execute(input, FAKE_TOOL_CONTEXT);
    return String(result.content);
  } catch (error) {
    if (
      error instanceof Error &&
      /^No running LSP server for this file (supports|can look symbols up)/.test(error.message)
    ) {
      return undefined;
    }
    throw error;
  }
}

// A server that can't look symbols up by name is asked at the symbol's position instead.
export async function sendHoverRequest(
  { symbolName, isSymbolLookupByPosition }: TestCase,
  file: string,
  tools: Array<OpencodeTool>,
): Promise<string | undefined> {
  if (!symbolName) {
    return undefined;
  }
  if (!isSymbolLookupByPosition) {
    const text = await sendToolRequest("lsp_hover", { path: file, symbol: symbolName }, tools);
    if (text !== undefined) {
      return text;
    }
  }

  const position = findToolInputPosition(await Bun.file(file).text(), symbolName);
  return sendToolRequest("lsp_hover", { path: file, ...position }, tools);
}

function findToolInputPosition(text: string, symbolName: string) {
  const { line, character } = TextDocument.create("", "", 0, text).positionAt(text.indexOf(symbolName));
  return { line: line + 1, character: character + 1 };
}

export async function disposePlugins(): Promise<void> {
  await Promise.all(PLUGIN_CLEANUPS.splice(0).map((cleanup) => cleanup()));
}
