import { SymbolKind } from "vscode-languageserver-protocol";

import type { LspWorkspaceSymbol } from "../../src/lsp/symbols.ts";

export function buildFakeWorkspaceSymbol(
  name: string,
  uri: string,
  line: number,
  containerName?: string,
): LspWorkspaceSymbol {
  const range = { start: { line, character: 0 }, end: { line: line + 2, character: 1 } };
  return { name, kind: SymbolKind.Function, location: { uri, range }, containerName };
}
