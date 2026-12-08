import { findToolString } from "../hook.ts";
import type { HookDefinition } from "../hook.ts";

// After a read, the file's servers start in the background, so they are ready when the agent edits it.
export const read: HookDefinition = {
  name: "read",
  toolNames: ["read"],
  findFiles: ({ input }) => [findToolString(input, "path")],
  sendRequest: async (files, _event, _options, _projectDirectory, service) => {
    void service.syncFiles(files).catch(() => undefined);
  },
};
