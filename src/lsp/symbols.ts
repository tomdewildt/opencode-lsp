import type { Position, Range, SymbolInformation, WorkspaceSymbol } from "vscode-languageserver-protocol";
import { TextDocument } from "vscode-languageserver-textdocument";

export type LspWorkspaceSymbol = SymbolInformation | WorkspaceSymbol;

export class LspSymbolQuery {
  // A symbol name as the model writes it: `name`, or qualified with its container (`Type.member`, `pkg::name`).
  readonly name: string;
  readonly container: string | undefined;

  static parse(symbol: string): LspSymbolQuery {
    const parts = symbol
      .trim()
      .split(/::|[.#]/)
      .filter(Boolean);
    return new LspSymbolQuery(parts.at(-1) ?? symbol.trim(), parts.at(-2));
  }

  private constructor(name: string, container: string | undefined) {
    this.name = name;
    this.container = container;
  }

  static getSymbolRange(symbol: LspWorkspaceSymbol): Range | undefined {
    return "range" in symbol.location ? symbol.location.range : undefined;
  }

  findMatchingSymbols(symbols: ReadonlyArray<LspWorkspaceSymbol>): Array<LspWorkspaceSymbol> {
    const matchesByLocation = new Map<string, LspWorkspaceSymbol>();

    for (const symbol of symbols) {
      const range = LspSymbolQuery.getSymbolRange(symbol);
      if (symbol.name !== this.name || !range) {
        continue;
      }
      if (this.container && !this.#isInNamedContainer(symbol, this.container)) {
        continue;
      }

      const location = `${symbol.location.uri}:${range.start.line}`;
      if (!matchesByLocation.has(location)) {
        matchesByLocation.set(location, symbol);
      }
    }

    return [...matchesByLocation.values()];
  }

  findSymbolNamePosition(text: string, range: Range): Position {
    const document = TextDocument.create("", "", 0, text);
    const nameOffset = document.getText(range).indexOf(this.name);
    return nameOffset === -1 ? range.start : document.positionAt(document.offsetAt(range.start) + nameOffset);
  }

  #isInNamedContainer(symbol: LspWorkspaceSymbol, container: string): boolean {
    return (symbol.containerName ?? "").split(/::|[./#\s]/).includes(container);
  }
}
