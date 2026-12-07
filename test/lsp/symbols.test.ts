import { describe, expect, it } from "bun:test";

import { LspSymbolQuery } from "../../src/lsp/symbols.ts";
import { buildFakeWorkspaceSymbol } from "../fixtures/symbols.ts";

describe("LspSymbolQuery", () => {
  const symbols = [
    buildFakeWorkspaceSymbol("toCommand", "file:///a.ts", 4, "SqlBuilder"),
    buildFakeWorkspaceSymbol("toCommand", "file:///b.ts", 9, "QueryBuilder"),
    buildFakeWorkspaceSymbol("toCommandLine", "file:///c.ts", 1),
  ];

  it.each([
    ["add", { name: "add", container: undefined }],
    ["SqlBuilder.toCommand", { name: "toCommand", container: "SqlBuilder" }],
    ["pkg.sub.Handler", { name: "Handler", container: "sub" }],
    ["Type::member", { name: "member", container: "Type" }],
    ["Class#method", { name: "method", container: "Class" }],
  ])("splits %p into its name and container", (input, expected) => {
    // Act
    const query = LspSymbolQuery.parse(input);

    // Assert
    expect({ name: query.name, container: query.container }).toEqual(expected);
  });

  it("keeps only exact name matches", () => {
    // Act
    const matchingSymbols = LspSymbolQuery.parse("toCommand").findMatchingSymbols(symbols);

    // Assert
    expect(matchingSymbols).toHaveLength(2);
  });

  it("narrows matches by container", () => {
    // Act
    const [match, ...rest] = LspSymbolQuery.parse("SqlBuilder.toCommand").findMatchingSymbols(symbols);

    // Assert
    expect(match?.location.uri).toBe("file:///a.ts");
    expect(rest).toEqual([]);
  });

  it("matches a container inside a package path", () => {
    // Arrange
    const goSymbols = [buildFakeWorkspaceSymbol("Handler", "file:///h.go", 3, "example.com/app/api")];

    // Act
    const matchingSymbols = LspSymbolQuery.parse("api.Handler").findMatchingSymbols(goSymbols);

    // Assert
    expect(matchingSymbols).toHaveLength(1);
  });

  it("drops duplicates reported by several servers", () => {
    // Arrange
    const duplicateSymbols = [
      buildFakeWorkspaceSymbol("add", "file:///a.py", 0),
      buildFakeWorkspaceSymbol("add", "file:///a.py", 0),
    ];

    // Act
    const matchingSymbols = LspSymbolQuery.parse("add").findMatchingSymbols(duplicateSymbols);

    // Assert
    expect(matchingSymbols).toHaveLength(1);
  });

  it("finds the name inside a declaration range", () => {
    // Arrange
    const text = "export async function toCommand(query) {\n  return query;\n}\n";
    const range = { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } };

    // Act
    const symbolNamePosition = LspSymbolQuery.parse("toCommand").findSymbolNamePosition(text, range);

    // Assert
    expect(symbolNamePosition).toEqual({ line: 0, character: 22 });
  });

  it("falls back to the range start when the name is not in the range", () => {
    // Arrange
    const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };

    // Act
    const symbolNamePosition = LspSymbolQuery.parse("missing").findSymbolNamePosition("a\nb c d\n", range);

    // Assert
    expect(symbolNamePosition).toEqual({ line: 1, character: 2 });
  });
});
