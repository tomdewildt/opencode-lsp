import { Rpc } from "@opencode/plugin/rpc";

export const PLUGIN_ID = "tomdewildt.lsp";
export const TUI_EMPTY_SNAPSHOT: TuiSnapshot = { isEnabled: true, servers: [] };
export const TUI_SERVER_STATUSES = ["error", "unavailable", "active", "inactive"] as const;

const EMPTY_OBJECT_SCHEMA = { type: "object", additionalProperties: false } as const;

export type TuiServerStatus = (typeof TUI_SERVER_STATUSES)[number];

export type TuiServerSnapshot = {
  serverID: string;
  status: TuiServerStatus;
};

export type TuiSnapshot = {
  isEnabled: boolean;
  servers: Array<TuiServerSnapshot>;
};

export const TuiRpc = Rpc.define({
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
