import { LspBinaryFinder } from "../../src/lsp/binaries.ts";
import { DEFAULT_SERVER_DEFINITIONS, LspServerRegistry } from "../../src/lsp/registry.ts";
import type { LspServerDefinition } from "../../src/lsp/types.ts";
import { parseOptions } from "../../src/options.ts";
import type { OpencodeLspServerOverride } from "../../src/options.ts";

export function getServerIDs(definitions: ReadonlyArray<LspServerDefinition>): Array<string> {
  return definitions.map((definition) => definition.id);
}

export function findDefinition(definitions: ReadonlyArray<LspServerDefinition>, serverID: string) {
  return definitions.find((definition) => definition.id === serverID);
}

export async function findDefaultProtocolConfig(
  projectDirectory: string,
  serverID: string,
  serverOverrides: Record<string, OpencodeLspServerOverride> = {},
) {
  const options = parseOptions({ servers: { ty: {}, ...serverOverrides } });
  const definition = findDefinition(
    new LspServerRegistry(DEFAULT_SERVER_DEFINITIONS, options).getDefinitions(),
    serverID,
  );
  if (!definition) {
    throw new Error(`No server definition for ${serverID}`);
  }
  const result = await definition.findLaunchConfig(projectDirectory, new LspBinaryFinder(process.env));
  if (result.status === "unavailable") {
    throw new Error(`${serverID} has no launch config: ${result.reason}`);
  }
  return result.protocol;
}
