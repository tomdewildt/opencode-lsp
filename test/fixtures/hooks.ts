import { DEFAULT_HOOK_DEFINITIONS, registerHooks } from "../../src/hooks/registry.ts";
import { parseOptions } from "../../src/options.ts";
import { FakeOpencodeLspService } from "./service.ts";
import { buildFakeToolApi } from "./tool-api.ts";

export async function registerFakeHooks(rawOptions: unknown = {}) {
  const service = new FakeOpencodeLspService();
  const { toolApi, sendHookEvent } = buildFakeToolApi();
  await registerHooks(DEFAULT_HOOK_DEFINITIONS, "/project", parseOptions(rawOptions), toolApi, service.getService());
  return { service, sendHookEvent };
}
