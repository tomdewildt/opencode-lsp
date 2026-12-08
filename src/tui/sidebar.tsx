import type { Plugin } from "@opencode/plugin/tui";
import { Show } from "solid-js";

import type { LspServerState } from "../lsp/types.ts";
import type { OpencodeTheme } from "../types.ts";
import { isJsonObject } from "../utils.ts";
import { EMPTY_TUI_SNAPSHOT, TuiRpc } from "./rpc.ts";
import type { TuiServerSnapshot, TuiSnapshot } from "./rpc.ts";

const LABEL_BY_STATE: Readonly<Record<LspServerState, string>> = {
  idle: "inactive",
  starting: "starting",
  ready: "active",
  crashed: "error",
  failed: "error",
  unavailable: "not installed",
  stopped: "inactive",
};

export function registerSidebar(context: Plugin.Context): () => void {
  // Every tui receives the snapshots of all project directories, so they are kept per project directory.
  const [storage, updateStorage] = context.storage.memory<{
    snapshotsByProjectDirectory: Record<string, TuiSnapshot>;
  }>("lsp", {
    initial: { snapshotsByProjectDirectory: {} },
  });
  const rpc = context.client.rpc(TuiRpc);

  // Snapshots arrive over the rpc, so one with another shape is dropped.
  const recordSnapshot = (projectDirectory: string, snapshot: unknown): void => {
    if (!isTuiSnapshot(snapshot)) {
      return;
    }
    updateStorage((draft) => {
      draft.snapshotsByProjectDirectory[projectDirectory] = snapshot;
    });
  };

  // Only the first time a project directory is shown, after that the update events keep its snapshot up to date.
  const requestedDirectories = new Set<string>();
  const sendSnapshotRequest = (projectDirectory: string): void => {
    if (requestedDirectories.has(projectDirectory)) {
      return;
    }
    requestedDirectories.add(projectDirectory);

    rpc
      .snapshot({}, { location: { directory: projectDirectory } })
      .then((snapshot) => {
        // An update event that arrived in the meantime is newer than this answer, so it is kept.
        if (!storage.snapshotsByProjectDirectory[projectDirectory]) {
          recordSnapshot(projectDirectory, snapshot);
        }
      })
      .catch(() => undefined);
  };

  const disposeEventListener = rpc.events.on("updated", (event) =>
    recordSnapshot(event.location.directory, event.data),
  );

  const disposeUiSlot = context.ui.slot({
    append: "sidebar.content",
    render: (props) => {
      const snapshot = () => {
        const projectDirectory = context.data.session.get(props.sessionID)?.location.directory;
        if (!projectDirectory) {
          return EMPTY_TUI_SNAPSHOT;
        }
        sendSnapshotRequest(projectDirectory);
        return storage.snapshotsByProjectDirectory[projectDirectory] ?? EMPTY_TUI_SNAPSHOT;
      };

      return (
        <Show when={snapshot().isEnabled}>
          <box>
            <text fg={context.theme.text.base}>
              <b>LSP</b>
            </text>
            {snapshot().servers.length > 0 ? (
              renderServerRows(snapshot(), context.theme)
            ) : (
              <text fg={context.theme.text.muted}>LSPs will activate as files are read</text>
            )}
          </box>
        </Show>
      );
    },
  });

  return () => {
    disposeEventListener();
    disposeUiSlot();
  };
}

function getStateColor(state: LspServerState, theme: OpencodeTheme) {
  if (state === "ready") {
    return theme.text.feedback.success.base;
  }
  if (state === "crashed" || state === "failed") {
    return theme.text.feedback.error.base;
  }
  return theme.text.muted;
}

function formatServerName(server: TuiServerSnapshot): string {
  if (server.workspaceDirectory === ".") {
    return server.serverID;
  }
  return `${server.serverID} ${server.workspaceDirectory}`;
}

function renderServerRows(snapshot: TuiSnapshot, theme: OpencodeTheme) {
  const nameWidth = Math.max(...snapshot.servers.map((server) => formatServerName(server).length)) + 2;
  return snapshot.servers.map((server) => renderServerRow(server, nameWidth, theme));
}

function renderServerRow(server: TuiServerSnapshot, nameWidth: number, theme: OpencodeTheme) {
  return (
    <text fg={theme.text.muted}>
      {formatServerName(server).padEnd(nameWidth)}
      <span style={{ fg: getStateColor(server.state, theme) }}>{LABEL_BY_STATE[server.state]}</span>
    </text>
  );
}

function isTuiSnapshot(value: unknown): value is TuiSnapshot {
  return (
    isJsonObject(value) &&
    typeof value.isEnabled === "boolean" &&
    Array.isArray(value.servers) &&
    value.servers.every(isTuiServerSnapshot)
  );
}

function isTuiServerSnapshot(value: unknown): value is TuiServerSnapshot {
  return (
    isJsonObject(value) &&
    typeof value.serverID === "string" &&
    typeof value.workspaceDirectory === "string" &&
    typeof value.state === "string" &&
    value.state in LABEL_BY_STATE
  );
}
