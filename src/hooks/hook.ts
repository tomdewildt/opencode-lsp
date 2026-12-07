import type { OpencodeLspOptions } from "../options.ts";
import type { OpencodeLspService } from "../service.ts";
import type { OpencodeToolEvent } from "../types.ts";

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

export function getToolField(toolData: unknown, key: string): unknown {
  if (typeof toolData !== "object" || toolData === null) {
    return undefined;
  }
  return (toolData as Record<string, unknown>)[key];
}
