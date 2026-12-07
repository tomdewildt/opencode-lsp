import { readFile, realpath } from "node:fs/promises";

import { Plugin } from "@opencode/plugin";

import { DEFAULT_HOOK_DEFINITIONS, getHookDefinitions } from "./hooks/registry.ts";
import { LspBinaryFinder } from "./lsp/binaries.ts";
import { LspClient } from "./lsp/client.ts";
import { LspProcessConnection } from "./lsp/connection.ts";
import { LspDocumentStore } from "./lsp/documents.ts";
import { LegacyLspManager } from "./lsp/legacy.ts";
import { LspManager } from "./lsp/manager.ts";
import { DEFAULT_SERVER_DEFINITIONS, LspServerRegistry } from "./lsp/registry.ts";
import type { LspClientStartResult, LspLaunchResult, LspServerDefinition } from "./lsp/types.ts";
import { LspWorkspaceFinder } from "./lsp/workspace.ts";
import { parseOptions } from "./options.ts";
import { LspRpc } from "./rpc.ts";
import { PLUGIN_ID } from "./shared.ts";
import { buildTools } from "./tools/builder.ts";
import { DEFAULT_TOOL_DEFINITIONS, getToolDefinitions } from "./tools/registry.ts";
import { OpencodeLspService } from "./service.ts";

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const options = parseOptions(ctx.options);
    const projectDirectory = ctx.location.directory;

    if (!options.enabled) {
      const rpcRegistration = await ctx.rpc.register(LspRpc, {
        snapshot: async () => ({ enabled: false, servers: [] }),
      });
      return () => rpcRegistration.dispose();
    }

    const serverRegistry = new LspServerRegistry(DEFAULT_SERVER_DEFINITIONS, options);
    const binaryFinder = new LspBinaryFinder(process.env);
    const workspaceFinder = new LspWorkspaceFinder(projectDirectory);
    const lspManager = new LspManager(options.idleTimeoutMs, serverRegistry, workspaceFinder, (definition, directory) =>
      startLspClient(definition, directory, binaryFinder),
    );
    const documents = new LspDocumentStore(realpath, (file) => readFile(file, "utf8"));
    const service = new OpencodeLspService(lspManager, documents);
    const manager = new LegacyLspManager(
      projectDirectory,
      options.diagnosticsTimeoutMs,
      lspManager,
      documents,
      service,
    );

    const rpcRegistration = await ctx.rpc.register(LspRpc, {
      snapshot: async () => manager.getPluginSnapshot(),
    });
    manager.addServerChangeListener(
      () => void rpcRegistration.events.emit("updated", manager.getPluginSnapshot()).catch(() => undefined),
    );

    const hookRegistrations = await Promise.all(
      getHookDefinitions(DEFAULT_HOOK_DEFINITIONS, options).map((hookDefinition) =>
        hookDefinition.register(ctx.tool, manager, projectDirectory, options),
      ),
    );

    const toolDefinitions = getToolDefinitions(DEFAULT_TOOL_DEFINITIONS, options);
    const tools = buildTools(toolDefinitions, manager, projectDirectory, ctx.permission);
    const toolsRegistration = await ctx.tool.transform((toolEditor) => {
      for (const tool of tools) {
        toolEditor.add(tool);
      }
    });

    return async () => {
      await Promise.all(hookRegistrations.map((hookRegistration) => hookRegistration.dispose()));
      await toolsRegistration.dispose();
      await manager.dispose();
      await rpcRegistration.dispose();
    };
  },
});

async function startLspClient(
  definition: LspServerDefinition,
  directory: string,
  finder: LspBinaryFinder,
): Promise<LspClientStartResult> {
  const result = await definition.findLaunchConfig(directory, finder).catch((error: unknown): LspLaunchResult => ({
    status: "unavailable",
    reason: error instanceof Error ? error.message : String(error),
  }));
  if (result.status === "unavailable") {
    return result;
  }

  const connection = await LspProcessConnection.start(result.process, directory);
  const client = await LspClient.start(result.protocol, directory, connection);
  return { status: "ok", client };
}
