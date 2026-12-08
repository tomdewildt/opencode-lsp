import { LspDocumentStore } from "../../src/lsp/documents.ts";

export function buildFakeDocumentStore(
  textByFile: Map<string, string>,
  resolvedPathByFile = new Map<string, string>(),
) {
  return new LspDocumentStore(
    async (file) => {
      const resolvedPath = resolvedPathByFile.get(file);
      if (!resolvedPath) {
        throw new Error(`ENOENT: ${file}`);
      }
      return resolvedPath;
    },
    async (file) => textByFile.get(file) ?? "",
  );
}
