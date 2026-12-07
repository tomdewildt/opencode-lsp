import { Rpc } from "@opencode/plugin/rpc";

import type { LspServerState } from "../lsp/types.ts";

export const EMPTY_OPENCODE_LSP_PLUGIN_SNAPSHOT: OpencodeLspPluginSnapshot = { isEnabled: true, servers: [] };
export const OPENCODE_LSP_PLUGIN_ID = "tomdewildt.lsp";

const EMPTY_OBJECT_SCHEMA = { type: "object", additionalProperties: false } as const;

export type OpencodeLspPluginServerSnapshot = {
  serverID: string;
  workspaceDirectory: string;
  state: LspServerState;
};

export type OpencodeLspPluginSnapshot = {
  isEnabled: boolean;
  servers: Array<OpencodeLspPluginServerSnapshot>;
};

export const OpencodeLspRpc = Rpc.define({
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
