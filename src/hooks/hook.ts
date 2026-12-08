import type { OpencodeLspOptions } from "../options.ts";
import type { OpencodeLspService } from "../service.ts";
import type { OpencodeToolEvent } from "../types.ts";
import { isJsonObject } from "../utils.ts";

export interface HookDefinition {
  name: string;
  toolNames: ReadonlyArray<string>;
  findFiles(event: OpencodeToolEvent): Array<string | undefined>;
  sendRequest(
    files: Array<string>,
    event: OpencodeToolEvent,
    options: OpencodeLspOptions,
    directory: string,
    service: OpencodeLspService,
  ): Promise<void>;
}

export function findToolString(toolData: unknown, key: string): string | undefined {
  const value = isJsonObject(toolData) ? toolData[key] : undefined;
  return typeof value === "string" ? value : undefined;
}
