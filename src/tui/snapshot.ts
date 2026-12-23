import type { LspManager } from "../lsp/manager.ts";
import type { LspServerState, LspServerStatus } from "../lsp/types.ts";
import type { OpencodeRpcApi } from "../types.ts";
import { TUI_SERVER_STATUSES, TuiRpc } from "./rpc.ts";
import type { TuiServerStatus, TuiSnapshot } from "./rpc.ts";

const TUI_STATUS_BY_STATE: Readonly<Record<LspServerState, TuiServerStatus>> = {
  idle: "inactive",
  starting: "active",
  ready: "active",
  retrying: "error",
  failed: "error",
  unavailable: "unavailable",
  stopped: "inactive",
};

export async function registerSnapshot(
  isEnabled: boolean,
  api: OpencodeRpcApi,
  manager: LspManager,
): Promise<{ dispose: () => Promise<void> }> {
  const buildSnapshot = (): TuiSnapshot => {
    if (!isEnabled) {
      return { isEnabled: false, servers: [] };
    }
    return buildPluginSnapshot(manager);
  };
  const registration = await api.register(TuiRpc, { snapshot: async () => buildSnapshot() });

  manager.addServerStatusListener(
    () => void registration.events.emit("updated", buildSnapshot()).catch(() => undefined),
  );

  return registration;
}

function buildPluginSnapshot(manager: LspManager): TuiSnapshot {
  const serverStatusesByServerID = Map.groupBy(manager.getServerStatuses(), ({ serverID }) => serverID);

  return {
    isEnabled: true,
    servers: [...serverStatusesByServerID].map(([serverID, serverStatuses]) => ({
      serverID,
      status: findMostSeriousStatus(serverStatuses),
    })),
  };
}

function findMostSeriousStatus(serverStatuses: ReadonlyArray<LspServerStatus>): TuiServerStatus {
  const statuses = new Set(serverStatuses.map(({ state }) => TUI_STATUS_BY_STATE[state]));
  return TUI_SERVER_STATUSES.find((status) => statuses.has(status)) ?? "inactive";
}
