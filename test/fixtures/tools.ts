import { parseOptions } from "../../src/options.ts";
import { DEFAULT_TOOL_DEFINITIONS, registerTools } from "../../src/tools/registry.ts";
import type { ToolDefinition } from "../../src/tools/tool.ts";
import { FakeOpencodePermission } from "./permission.ts";
import { writeFakeProject } from "./project.ts";
import { FakeOpencodeLspService } from "./service.ts";
import { FAKE_TOOL_CONTEXT, FakeOpencodeToolApi } from "./tool-api.ts";

interface FakeToolsSetup {
  definitions?: ReadonlyArray<ToolDefinition>;
  rawOptions?: unknown;
}

export async function registerFakeTools({
  definitions = DEFAULT_TOOL_DEFINITIONS,
  rawOptions = {},
}: FakeToolsSetup = {}) {
  const projectDirectory = await writeFakeProject({ "src/a.ts": "", "src/b.ts": "" });
  const service = new FakeOpencodeLspService();
  const api = new FakeOpencodeToolApi();
  const permission = new FakeOpencodePermission();
  await registerTools(
    definitions,
    projectDirectory,
    parseOptions(rawOptions),
    api.getApi(),
    service.getService(),
    permission.getApi(),
  );

  const sendToolRequest = async (toolName: string, input: unknown): Promise<string> => {
    const tool = api.registeredTools.find(({ name }) => name === toolName);
    if (!tool) {
      throw new Error(`No tool named ${toolName}`);
    }
    const result = await tool.execute(input, FAKE_TOOL_CONTEXT);
    return String(result.content);
  };

  return { projectDirectory, service, permission, registeredTools: api.registeredTools, sendToolRequest };
}
