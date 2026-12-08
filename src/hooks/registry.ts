import path from "node:path";

import type { OpencodeLspOptions } from "../options.ts";
import type { OpencodeLspService } from "../service.ts";
import type { OpencodeToolApi } from "../types.ts";
import { edit } from "./definitions/edit.ts";
import { read } from "./definitions/read.ts";
import type { HookDefinition } from "./hook.ts";

export const DEFAULT_HOOK_DEFINITIONS: ReadonlyArray<HookDefinition> = [edit, read];

export function registerHooks(
  definitions: ReadonlyArray<HookDefinition>,
  directory: string,
  options: OpencodeLspOptions,
  api: OpencodeToolApi,
  service: OpencodeLspService,
): ReturnType<OpencodeToolApi["hook"]> {
  const enabledDefinitions = definitions.filter((definition) => !options.hooks[definition.name]?.disabled);

  return api.hook("execute.after", async (event) => {
    if (event.status !== "completed") {
      return;
    }

    const matchingDefinitions = enabledDefinitions.filter((definition) => definition.toolNames.includes(event.tool));
    for (const definition of matchingDefinitions) {
      const files = definition
        .findFiles(event)
        .filter((file) => typeof file === "string")
        .map((file) => path.resolve(directory, file));

      if (files.length > 0) {
        await definition.sendRequest(files, event, options, directory, service);
      }
    }
  });
}
