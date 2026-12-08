import { readFile, realpath } from "node:fs/promises";

import { Plugin } from "@opencode/plugin";

import { DEFAULT_HOOK_DEFINITIONS, registerHooks } from "./hooks/registry.ts";
import { LspBinaryFinder } from "./lsp/binaries.ts";
import { LspClient } from "./lsp/client.ts";
import { LspProcessConnection } from "./lsp/connection.ts";
import { LspDocumentStore } from "./lsp/documents.ts";
import { LspManager } from "./lsp/manager.ts";
import { DEFAULT_SERVER_DEFINITIONS, LspServerRegistry } from "./lsp/registry.ts";
import type { LspClientStartResult, LspLaunchResult, LspServerDefinition } from "./lsp/types.ts";
import { LspWorkspaceFinder } from "./lsp/workspace.ts";
import { parseOptions } from "./options.ts";
import { OpencodeLspService } from "./service.ts";
import { DEFAULT_TOOL_DEFINITIONS, registerTools } from "./tools/registry.ts";
import { OPENCODE_LSP_PLUGIN_ID } from "./tui/rpc.ts";
import { registerSnapshot } from "./tui/snapshot.ts";

export default Plugin.define({
  id: OPENCODE_LSP_PLUGIN_ID,
  async setup(ctx) {
    const options = parseOptions(ctx.options);
    const projectDirectory = ctx.location.directory;

    const serverRegistry = new LspServerRegistry(DEFAULT_SERVER_DEFINITIONS, options);
    const binaryFinder = new LspBinaryFinder(process.env);
    const workspaceFinder = new LspWorkspaceFinder(projectDirectory);
    const manager = new LspManager(options.idleTimeoutMs, serverRegistry, workspaceFinder, (definition, directory) =>
      startLspClient(definition, directory, binaryFinder),
    );
    const documents = new LspDocumentStore(realpath, (file) => readFile(file, "utf8"));
    const service = new OpencodeLspService(manager, documents);

    const snapshotRegistration = await registerSnapshot(options.enabled, projectDirectory, ctx.rpc, manager);
    if (!options.enabled) {
      return () => snapshotRegistration.dispose();
    }

    const registrations = await Promise.all([
      registerTools(DEFAULT_TOOL_DEFINITIONS, projectDirectory, options, ctx.tool, service, ctx.permission),
      registerHooks(DEFAULT_HOOK_DEFINITIONS, projectDirectory, options, ctx.tool, service),
    ]);

    return async () => {
      await Promise.all(registrations.map((registration) => registration.dispose()));
      await manager.dispose();
      await snapshotRegistration.dispose();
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
