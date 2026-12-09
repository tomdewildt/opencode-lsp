import { describe, expect, it } from "bun:test";
import path from "node:path";

import { ruff } from "../../../src/lsp/definitions/ruff.ts";
import { LspWorkspaceFinder } from "../../../src/lsp/workspace.ts";
import { writeFakeProject } from "../../fixtures/project.ts";

describe("ruff", () => {
  it.each([
    ["ruff.toml", { "app/ruff.toml": "" }],
    ["a [tool.ruff] section", { "app/pyproject.toml": "[tool.ruff]\nline-length = 100\n" }],
    ["a dependency group", { "app/pyproject.toml": '[dependency-groups]\ndev = ["ruff>=0.6"]\n' }],
    ["a project dependency", { "app/pyproject.toml": '[project]\ndependencies = ["ruff"]\n' }],
  ] as const)("uses the directory with %s as the workspace directory", async (_case, files) => {
    // Arrange
    const projectDirectory = await writeFakeProject({ ...files, "app/src/main.py": "" });

    // Act
    const workspaceDirectory = await ruff.findWorkspaceDirectory(
      path.join(projectDirectory, "app/src/main.py"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBe(path.join(projectDirectory, "app"));
  });

  it("does not start for a pyproject.toml that does not mention ruff", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({
      "pyproject.toml": '[project]\ndependencies = ["requests"]\n',
      "src/main.py": "",
    });

    // Act
    const workspaceDirectory = await ruff.findWorkspaceDirectory(
      path.join(projectDirectory, "src/main.py"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBeUndefined();
  });
});
