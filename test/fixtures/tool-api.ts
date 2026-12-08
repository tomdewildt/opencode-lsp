import type {
  OpencodeTool,
  OpencodeToolApi,
  OpencodeToolContext,
  OpencodeToolEvent,
  OpencodeToolResult,
} from "../../src/types.ts";

export const FAKE_TOOL_CONTEXT = {
  sessionID: "session",
  agent: "agent",
  messageID: "message",
  id: "call",
} as OpencodeToolContext;

type FakeToolHook = (event: OpencodeToolEvent) => Promise<void> | void;
type FakeToolEditor = { add: (tool: OpencodeTool) => void };

export class FakeOpencodeToolApi {
  readonly registeredTools: Array<OpencodeTool> = [];
  #hook: FakeToolHook | undefined;

  // The registries take the derived opencode type; this fake covers every member they call.
  getApi(): OpencodeToolApi {
    return this as unknown as OpencodeToolApi;
  }

  async hook(_name: "execute.after", hook: FakeToolHook): Promise<{ dispose: () => Promise<void> }> {
    this.#hook = hook;
    return { dispose: async () => undefined };
  }

  async transform(edit: (editor: FakeToolEditor) => void): Promise<{ dispose: () => Promise<void> }> {
    edit({ add: (tool) => this.registeredTools.push(tool) });
    return { dispose: async () => undefined };
  }

  readonly sendHookEvent = async (
    event: Pick<OpencodeToolEvent, "tool" | "input" | "result">,
    status: "completed" | "error" = "completed",
  ): Promise<OpencodeToolResult["content"]> => {
    const toolEvent = { ...FAKE_TOOL_CONTEXT, status, ...event } as OpencodeToolEvent;
    await this.#hook?.(toolEvent);
    return toolEvent.result.content;
  };
}
