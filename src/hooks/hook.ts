import type { OpencodeLspOptions } from "../options.ts";
import type { OpencodeLspService } from "../service.ts";
import type { OpencodeToolEvent } from "../types.ts";
import { isJsonObject } from "../utils.ts";

export interface HookDefinition {
  name: string;
  toolNames: ReadonlyArray<string>;
  findFiles(event: OpencodeToolEvent): Array<unknown>;
  sendRequest(
    files: Array<string>,
    event: OpencodeToolEvent,
    options: OpencodeLspOptions,
    directory: string,
    service: OpencodeLspService,
  ): Promise<void>;
}

// oxlint-disable-next-line quality/no-unknown-returns
export function getToolField(toolData: unknown, key: string): unknown {
  return isJsonObject(toolData) ? toolData[key] : undefined;
}
