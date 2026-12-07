import { Plugin } from "@opencode/plugin/tui";

import { PLUGIN_ID } from "./tui/rpc.ts";
import { registerSidebar } from "./tui/sidebar.tsx";

export default Plugin.define({ id: PLUGIN_ID, setup: registerSidebar });
