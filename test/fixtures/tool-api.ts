import type { OpencodeTool, OpencodeToolApi } from "../../src/types.ts";

export const FAKE_TOOL_CONTEXT = { sessionID: "session", agent: "agent", messageID: "message", id: "call" } as never;

interface FakeToolCallEvent {
  status: string;
  tool: string;
  input: unknown;
  result: { output: unknown; content: string; metadata?: unknown };
}

export function buildFakeToolApi() {
  let registeredHook: ((event: FakeToolCallEvent) => Promise<void> | void) | undefined;
  const registeredTools: Array<OpencodeTool> = [];
  const toolApi = {
    hook: async (_name: string, handler: (event: FakeToolCallEvent) => Promise<void> | void) => {
      registeredHook = handler;
      return { dispose: async () => undefined };
    },
    transform: async (edit: (editor: { add: (tool: OpencodeTool) => void }) => void) => {
      edit({ add: (tool) => registeredTools.push(tool) });
      return { dispose: async () => undefined };
    },
  } as unknown as OpencodeToolApi;

  const sendHookEvent = async (event: Omit<FakeToolCallEvent, "status">, status = "completed"): Promise<string> => {
    const toolEvent = { status, ...event };
    await registeredHook?.(toolEvent);
    return toolEvent.result.content;
  };

  return { toolApi, sendHookEvent, getRegisteredTools: () => registeredTools };
}
