import path from "node:path";

import type { LspManager } from "../lsp/manager.ts";
import type { OpencodeRpcApi } from "../types.ts";
import { OpencodeLspRpc } from "./rpc.ts";
import type { OpencodeLspPluginSnapshot } from "./rpc.ts";

export async function registerSnapshot(
  isEnabled: boolean,
  directory: string,
  api: OpencodeRpcApi,
  manager: LspManager,
): Promise<{ dispose: () => Promise<void> }> {
  const buildSnapshot = (): OpencodeLspPluginSnapshot => {
    if (!isEnabled) {
      return { isEnabled: false, servers: [] };
    }
    return buildPluginSnapshot(directory, manager);
  };
  const registration = await api.register(OpencodeLspRpc, { snapshot: async () => buildSnapshot() });

  manager.addServerStatusListener(
    () => void registration.events.emit("updated", buildSnapshot()).catch(() => undefined),
  );

  return registration;
}

function buildPluginSnapshot(directory: string, manager: LspManager): OpencodeLspPluginSnapshot {
  return {
    isEnabled: true,
    servers: manager.getServerStatuses().map(({ serverID, workspaceDirectory, state }) => ({
      serverID,
      workspaceDirectory: path.relative(directory, workspaceDirectory) || ".",
      state,
    })),
  };
}
