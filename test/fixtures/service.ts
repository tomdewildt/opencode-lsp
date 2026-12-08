import { LspDocumentStore } from "../../src/lsp/documents.ts";
import { LspManager } from "../../src/lsp/manager.ts";
import { LspServerRegistry } from "../../src/lsp/registry.ts";
import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { parseOptions } from "../../src/options.ts";
import { OpencodeLspService } from "../../src/service.ts";
import { FakeLspClientStarter } from "./client.ts";
import { buildFakeServerDefinition } from "./server.ts";

export function buildFakeService(
  serverIDs: readonly string[] = ["first"],
  textByFile = new Map([["/project/src/a.ts", "const a = 1;"]]),
) {
  const starter = new FakeLspClientStarter();
  const manager = new LspManager(
    0,
    new LspServerRegistry(
      serverIDs.map((id) => buildFakeServerDefinition(id)),
      parseOptions({}),
    ),
    new LspWorkspaceFinder("/project"),
    starter.startClient,
  );
  const documents = new LspDocumentStore(
    async (file) => file,
    async (file) => textByFile.get(file) ?? "",
  );
  return { starter, service: new OpencodeLspService(manager, documents) };
}
