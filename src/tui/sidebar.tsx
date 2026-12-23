import type { Plugin } from "@opencode/plugin/tui";
import { Show } from "solid-js";

import type { OpencodeTheme } from "../types.ts";
import { isJsonObject } from "../utils.ts";
import type { TuiServerSnapshot, TuiServerStatus, TuiSnapshot } from "./rpc.ts";
import { TUI_EMPTY_SNAPSHOT, TuiRpc } from "./rpc.ts";

const LABEL_BY_STATUS: Readonly<Record<TuiServerStatus, string>> = {
  error: "error",
  unavailable: "not installed",
  active: "active",
  inactive: "inactive",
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
          return TUI_EMPTY_SNAPSHOT;
        }
        sendSnapshotRequest(projectDirectory);
        return storage.snapshotsByProjectDirectory[projectDirectory] ?? TUI_EMPTY_SNAPSHOT;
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

function getStatusColor(status: TuiServerStatus, theme: OpencodeTheme) {
  if (status === "active") {
    return theme.text.feedback.success.base;
  }
  if (status === "error") {
    return theme.text.feedback.error.base;
  }
  return theme.text.muted;
}

function renderServerRows(snapshot: TuiSnapshot, theme: OpencodeTheme) {
  const nameWidth = Math.max(...snapshot.servers.map((server) => server.serverID.length)) + 2;
  return snapshot.servers.map((server) => renderServerRow(server, nameWidth, theme));
}

function renderServerRow(server: TuiServerSnapshot, nameWidth: number, theme: OpencodeTheme) {
  return (
    <text fg={theme.text.muted}>
      {server.serverID.padEnd(nameWidth)}
      <span style={{ fg: getStatusColor(server.status, theme) }}>{LABEL_BY_STATUS[server.status]}</span>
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
    typeof value.status === "string" &&
    value.status in LABEL_BY_STATUS
  );
}
