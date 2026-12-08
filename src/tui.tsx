import { Plugin } from "@opencode/plugin/tui";

import { OPENCODE_LSP_PLUGIN_ID } from "./tui/rpc.ts";
import { registerSidebar } from "./tui/sidebar.tsx";

export default Plugin.define({ id: OPENCODE_LSP_PLUGIN_ID, setup: registerSidebar });
