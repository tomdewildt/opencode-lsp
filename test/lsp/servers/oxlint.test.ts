import { describe, expect, it } from "bun:test";
import path from "node:path";

import { oxlint } from "../../../src/lsp/definitions/oxlint.ts";
import { LspWorkspaceFinder } from "../../../src/lsp/workspace.ts";
import { writeFakeProject } from "../../fixtures/project.ts";

describe("oxlint", () => {
  it.each([".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts"])(
    "uses the directory with %s as the workspace directory",
    async (configFile) => {
      // Arrange
      const projectDirectory = await writeFakeProject({ [`app/${configFile}`]: "", "app/src/main.ts": "" });

      // Act
      const workspaceDirectory = await oxlint.findWorkspaceDirectory(
        path.join(projectDirectory, "app/src/main.ts"),
        new LspWorkspaceFinder(projectDirectory),
      );

      // Assert
      expect(workspaceDirectory).toBe(path.join(projectDirectory, "app"));
    },
  );

  it("does not start for a config file oxlint does not read", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({ "oxlint.config.js": "", "src/main.ts": "" });

    // Act
    const workspaceDirectory = await oxlint.findWorkspaceDirectory(
      path.join(projectDirectory, "src/main.ts"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBeUndefined();
  });

  it("uses the nearest directory that depends on oxlint without a config file", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({
      "app/package.json": '{ "devDependencies": { "oxlint": "^1.0.0" } }',
      "app/src/main.ts": "",
    });

    // Act
    const workspaceDirectory = await oxlint.findWorkspaceDirectory(
      path.join(projectDirectory, "app/src/main.ts"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBe(path.join(projectDirectory, "app"));
  });

  it("does not start for a package.json without oxlint", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({
      "package.json": '{ "devDependencies": { "eslint": "^9.0.0" } }',
      "src/main.ts": "",
    });

    // Act
    const workspaceDirectory = await oxlint.findWorkspaceDirectory(
      path.join(projectDirectory, "src/main.ts"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBeUndefined();
  });
});
