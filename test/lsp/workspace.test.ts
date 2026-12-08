import { beforeAll, describe, expect, it } from "bun:test";
import path from "node:path";

import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { writeFakeProject } from "../fixtures/project.ts";

describe("LspWorkspaceFinder", () => {
  let projectDirectory = "";

  beforeAll(async () => {
    projectDirectory = await writeFakeProject({
      "packages/web/package-lock.json": "",
      "packages/web/src/app.ts": "",
      "deno/deno.json": "",
      "deno/main.ts": "",
      "swift/App.xcodeproj/project.pbxproj": "",
      "swift/Sources/main.swift": "",
      "python/pyproject.toml": "[tool.ruff]\nline-length = 100\n",
    });
  });

  it("finds the nearest directory with a marker", async () => {
    // Arrange
    const finder = new LspWorkspaceFinder(projectDirectory);

    // Act
    const workspaceDirectory = await finder.findWorkspaceDirectoryForFile(
      path.join(projectDirectory, "packages/web/src/app.ts"),
      ["package-lock.json"],
    );

    // Assert
    expect(workspaceDirectory).toBe(path.join(projectDirectory, "packages/web"));
  });

  it("falls back to the project directory when no marker exists", async () => {
    // Arrange
    const finder = new LspWorkspaceFinder(projectDirectory);

    // Act
    const workspaceDirectory = await finder.findWorkspaceDirectoryForFile(path.join(projectDirectory, "deno/main.ts"), [
      "Gemfile",
    ]);

    // Assert
    expect(workspaceDirectory).toBe(projectDirectory);
  });

  it("finds no marker directory when no marker exists", async () => {
    // Arrange
    const finder = new LspWorkspaceFinder(projectDirectory);

    // Act
    const markerDirectory = await finder.findMarkerDirectoryForFile(path.join(projectDirectory, "deno/main.ts"), [
      "Gemfile",
    ]);

    // Assert
    expect(markerDirectory).toBeUndefined();
  });

  it("matches glob markers", async () => {
    // Arrange
    const finder = new LspWorkspaceFinder(projectDirectory);

    // Act
    const markerDirectory = await finder.findMarkerDirectoryForFile(
      path.join(projectDirectory, "swift/Sources/main.swift"),
      ["*.xcodeproj"],
    );

    // Assert
    expect(markerDirectory).toBe(path.join(projectDirectory, "swift"));
  });

  it("does not look for markers above the project directory", async () => {
    // Arrange
    const finder = new LspWorkspaceFinder(path.join(projectDirectory, "deno"));

    // Act
    const markerDirectory = await finder.findMarkerDirectoryForFile(path.join(projectDirectory, "deno/main.ts"), [
      "packages",
    ]);

    // Assert
    expect(markerDirectory).toBeUndefined();
  });

  it.each([
    [/^\[tool\.ruff/m, true],
    [/^\[workspace\]/m, false],
  ])("tells whether a marker file's content matches %p", async (pattern, expected) => {
    // Arrange
    const finder = new LspWorkspaceFinder(projectDirectory);

    // Act
    const hasMatchingMarker = await finder.hasMarkerFileMatching(
      path.join(projectDirectory, "python"),
      "pyproject.toml",
      pattern,
    );

    // Assert
    expect(hasMatchingMarker).toBe(expected);
  });

  it.each([
    ["src/a.ts", true],
    ["", false],
    ["../other/a.ts", false],
  ])("tells whether %p is inside the project directory", (relativePath, expected) => {
    // Arrange
    const finder = new LspWorkspaceFinder("/project");

    // Act
    const isInProject = finder.isFileInProjectDirectory(path.join("/project", relativePath));

    // Assert
    expect(isInProject).toBe(expected);
  });
});
