import { describe, expect, it } from "bun:test";
import path from "node:path";

import { LspBinaryFinder } from "../../../src/lsp/binaries.ts";
import { typescript } from "../../../src/lsp/definitions/typescript.ts";
import { writeFakeProject } from "../../fixtures/project.ts";

describe("typescript", () => {
  it("uses the native language server of TypeScript 7", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({
      "node_modules/typescript/package.json": JSON.stringify({ version: "7.0.2" }),
    });

    // Act
    const result = await typescript.findLaunchConfig(projectDirectory, new LspBinaryFinder({}));

    // Assert
    expect(result).toEqual({
      status: "ok",
      process: { command: [path.join(projectDirectory, "node_modules/typescript/bin/tsc"), "--lsp", "--stdio"] },
      protocol: {},
    });
  });

  it.each([
    ["TypeScript 5 without tsserver", { "node_modules/typescript/package.json": JSON.stringify({ version: "5.9.3" }) }],
    ["a project without TypeScript", {}],
  ] as const)("reports %s as not installed", async (_case, files) => {
    // Arrange
    const projectDirectory = await writeFakeProject(files);

    // Act
    const result = await typescript.findLaunchConfig(projectDirectory, new LspBinaryFinder({}));

    // Assert
    expect(result).toEqual({ status: "unavailable", reason: "typescript not installed in project" });
  });
});
