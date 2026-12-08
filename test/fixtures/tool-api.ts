import type { OpencodeTool, OpencodeToolApi } from "../../src/types.ts";

export const FAKE_TOOL_CONTEXT = { sessionID: "session", agent: "agent", messageID: "message", id: "call" } as never;

interface FakeToolCallEvent {
  status: string;
  tool: string;
  input: unknown;
  result: { output: unknown; content: string; metadata?: unknown };
}

export function buildFakeToolApi() {
  const registeredHooks: ((event: FakeToolCallEvent) => Promise<void> | void)[] = [];
  const registeredTools: OpencodeTool[] = [];
  const toolApi = {
    hook: async (_name: string, handler: (event: FakeToolCallEvent) => Promise<void> | void) => {
      registeredHooks.push(handler);
      return { dispose: async () => undefined };
    },
    transform: async (edit: (editor: { add: (tool: OpencodeTool) => void }) => void) => {
      edit({ add: (tool) => registeredTools.push(tool) });
      return { dispose: async () => undefined };
    },
  } as unknown as OpencodeToolApi;

  const sendHookEvent = async (event: Omit<FakeToolCallEvent, "status">, status = "completed"): Promise<string> => {
    const toolEvent = { status, ...event };
    for (const hook of registeredHooks) {
      await hook(toolEvent);
    }
    return toolEvent.result.content;
  };

  return { toolApi, sendHookEvent, getRegisteredTools: () => registeredTools };
}
