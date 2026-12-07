import path from "node:path";

import { Rpc } from "@opencode/plugin/rpc";

import type { LspManager } from "./lsp/manager.ts";
import type { LspServerState } from "./lsp/types.ts";
import { PLUGIN_ID, type PluginSnapshot, type ServerState } from "./shared.ts";
import type { OpencodeRpcApi } from "./types.ts";

const EMPTY_OBJECT_SCHEMA = { type: "object", additionalProperties: false } as const;

// Temporary: the snapshot shape the current sidebar reads, until the sidebar moves to the server statuses.
const SIDEBAR_STATE_BY_STATE: Readonly<Record<LspServerState, ServerState>> = {
  idle: "idle",
  starting: "starting",
  ready: "connected",
  crashed: "error",
  failed: "error",
  unavailable: "unavailable",
  stopped: "idle",
};

export const LspRpc = Rpc.define({
  id: PLUGIN_ID,
  methods: {
    snapshot: {
      input: EMPTY_OBJECT_SCHEMA,
      output: { type: "object" },
    },
  },
  events: {
    updated: { schema: { type: "object" } },
  },
});

export async function registerSnapshot(
  isEnabled: boolean,
  directory: string,
  api: OpencodeRpcApi,
  manager: LspManager,
): Promise<{ dispose: () => Promise<void> }> {
  const buildSnapshot = (): PluginSnapshot => {
    if (!isEnabled) {
      return { enabled: false, servers: [] };
    }
    return {
      enabled: true,
      servers: manager.getServerStatuses().map((status) => ({
        id: status.serverID,
        workspaceDirectory: path.relative(directory, status.workspaceDirectory) || ".",
        state: SIDEBAR_STATE_BY_STATE[status.state],
        ...(status.reason ? { reason: status.reason } : {}),
      })),
    };
  };
  const registration = await api.register(LspRpc, { snapshot: async () => buildSnapshot() });

  manager.addServerStatusListener(
    () => void registration.events.emit("updated", buildSnapshot()).catch(() => undefined),
  );

  return registration;
}
