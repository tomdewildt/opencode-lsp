import { parseOptions } from "../../src/options.ts";
import { DEFAULT_TOOL_DEFINITIONS, registerTools } from "../../src/tools/registry.ts";
import type { ToolDefinition } from "../../src/tools/tool.ts";
import { writeFakeProject } from "./project.ts";
import { FakeOpencodeLspService } from "./service.ts";
import { buildFakeToolApi, FAKE_TOOL_CONTEXT } from "./tool-api.ts";

interface FakeToolsSetup {
  definitions?: ReadonlyArray<ToolDefinition>;
  permission?: object;
  rawOptions?: object;
}

export async function registerFakeTools({
  definitions = DEFAULT_TOOL_DEFINITIONS,
  permission = {},
  rawOptions = {},
}: FakeToolsSetup = {}) {
  const projectDirectory = await writeFakeProject({ "src/a.ts": "", "src/b.ts": "" });
  const service = new FakeOpencodeLspService();
  const { toolApi, getRegisteredTools } = buildFakeToolApi();
  await registerTools(
    definitions,
    projectDirectory,
    parseOptions(rawOptions),
    toolApi,
    service.getService(),
    permission as never,
  );

  const sendToolRequest = async (toolName: string, input: object): Promise<string> => {
    const tool = getRegisteredTools().find(({ name }) => name === toolName);
    if (!tool) {
      throw new Error(`No tool named ${toolName}`);
    }
    const result = await tool.execute(input as never, FAKE_TOOL_CONTEXT);
    return String(result.content);
  };

  return { projectDirectory, service, getRegisteredTools, sendToolRequest };
}
