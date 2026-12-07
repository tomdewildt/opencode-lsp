import { describe, expect, it } from "bun:test";

import { LspDocumentStore } from "../../src/lsp/documents.ts";

function buildFakeDocumentStore(textByFile: Map<string, string>, resolvedPathByFile = new Map<string, string>()) {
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

describe("LspDocumentStore", () => {
  it("reads a new file as version 0", async () => {
    // Arrange
    const documents = buildFakeDocumentStore(new Map([["/project/a.ts", "const a = 1;"]]));

    // Act
    const document = await documents.readDocument("/project/a.ts");

    // Assert
    expect(document).toEqual({
      requestedUri: "file:///project/a.ts",
      resolvedUri: "file:///project/a.ts",
      version: 0,
      text: "const a = 1;",
    });
  });

  it("raises the version only when the text changed", async () => {
    // Arrange
    const textByFile = new Map([["/project/a.ts", "one"]]);
    const documents = buildFakeDocumentStore(textByFile);

    // Act
    const firstDocument = await documents.readDocument("/project/a.ts");
    const unchangedDocument = await documents.readDocument("/project/a.ts");
    textByFile.set("/project/a.ts", "two");
    const changedDocument = await documents.readDocument("/project/a.ts");

    // Assert
    expect([firstDocument.version, unchangedDocument.version, changedDocument.version]).toEqual([0, 0, 1]);
  });

  it("keeps the requested path and the path with symlinks resolved", async () => {
    // Arrange
    const documents = buildFakeDocumentStore(
      new Map([["/link/a.ts", "x"]]),
      new Map([["/link/a.ts", "/project/a.ts"]]),
    );

    // Act
    const document = await documents.readDocument("/link/a.ts");

    // Assert
    expect(document.requestedUri).toBe("file:///link/a.ts");
    expect(document.resolvedUri).toBe("file:///project/a.ts");
  });
});
