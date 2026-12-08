import { Rpc } from "@opencode/plugin/rpc";

import type { LspServerState } from "../lsp/types.ts";

export const OPENCODE_LSP_PLUGIN_ID = "tomdewildt.lsp";
export const EMPTY_TUI_SNAPSHOT: TuiSnapshot = { isEnabled: true, servers: [] };

const EMPTY_OBJECT_SCHEMA = { type: "object", additionalProperties: false } as const;

export type TuiServerSnapshot = {
  serverID: string;
  workspaceDirectory: string;
  state: LspServerState;
};

export type TuiSnapshot = {
  isEnabled: boolean;
  servers: Array<TuiServerSnapshot>;
};

export const TuiRpc = Rpc.define({
  id: OPENCODE_LSP_PLUGIN_ID,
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
