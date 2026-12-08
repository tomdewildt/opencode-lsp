// The plugin package does not export these types, so they are derived from the plugin context.
import type { Plugin as ServerPlugin } from "@opencode/plugin";
import type { Plugin as TuiPlugin } from "@opencode/plugin/tui";

export type OpencodeToolApi = ServerPlugin.Context["tool"];

type OpencodeToolEditor = Parameters<Parameters<OpencodeToolApi["transform"]>[0]>[0];
export type OpencodeTool = Parameters<OpencodeToolEditor["add"]>[0];
export type OpencodeToolContext = Parameters<OpencodeTool["execute"]>[1];
export type OpencodeToolResult = Awaited<ReturnType<OpencodeTool["execute"]>>;

export type OpencodeToolEvent = Extract<Parameters<Parameters<OpencodeToolApi["hook"]>[1]>[0], { status: "completed" }>;

export type OpencodePermission = ServerPlugin.Context["permission"];

export type OpencodeRpcApi = ServerPlugin.Context["rpc"];

export type OpencodeTheme = TuiPlugin.Context["theme"];
