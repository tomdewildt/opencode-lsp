import { describe, expect, it } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";

import { LspBinaryFinder } from "../../src/lsp/binaries.ts";
import { writeFakeProject } from "../fixtures/project.ts";

async function writeFakeBinaryProject(binaryPaths: readonly string[], content = ""): Promise<string> {
  const projectDirectory = await writeFakeProject(
    Object.fromEntries(binaryPaths.map((binaryPath) => [binaryPath, content])),
  );
  await Promise.all(binaryPaths.map((binaryPath) => chmod(path.join(projectDirectory, binaryPath), 0o755)));
  return projectDirectory;
}

describe("LspBinaryFinder", () => {
  it.each([
    ["node_modules/.bin/tool", ["node_modules/.bin/tool", "active-venv/bin/tool", ".venv/bin/tool", "path/tool"]],
    ["active-venv/bin/tool", ["active-venv/bin/tool", ".venv/bin/tool", "path/tool"]],
    [".venv/bin/tool", [".venv/bin/tool", "venv/bin/tool", "path/tool"]],
    ["venv/bin/tool", ["venv/bin/tool", "path/tool"]],
    ["path/tool", ["path/tool"]],
  ])("finds %p first", async (expectedBinaryPath, binaryPaths) => {
    // Arrange
    const projectDirectory = await writeFakeBinaryProject(binaryPaths);
    const finder = new LspBinaryFinder({
      VIRTUAL_ENV: path.join(projectDirectory, "active-venv"),
      PATH: path.join(projectDirectory, "path"),
    });

    // Act
    const binary = await finder.findBinary("tool", projectDirectory);

    // Assert
    expect(binary).toBe(path.join(projectDirectory, expectedBinaryPath));
  });

  it("finds a node module above the workspace directory", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({ "node_modules/eslint/package.json": "{}" });
    const finder = new LspBinaryFinder({});

    // Act
    const nodeModule = await finder.findNodeModule(path.join(projectDirectory, "packages/web"), "eslint/package.json");

    // Assert
    expect(nodeModule).toBe(path.join(projectDirectory, "node_modules/eslint/package.json"));
  });

  it("finds the launch config of an installed binary", async () => {
    // Arrange
    const projectDirectory = await writeFakeBinaryProject(["path/tool"]);
    const finder = new LspBinaryFinder({ PATH: path.join(projectDirectory, "path") });

    // Act
    const result = await finder.findLaunchConfig("tool", projectDirectory, ["--stdio"], {
      languageId: "x",
    });

    // Assert
    expect(result).toEqual({
      status: "ok",
      process: { command: [path.join(projectDirectory, "path/tool"), "--stdio"] },
      protocol: { languageId: "x" },
    });
  });

  it("reports a missing binary as unavailable", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({});
    const finder = new LspBinaryFinder({ PATH: "" });

    // Act
    const result = await finder.findLaunchConfig("tool", projectDirectory);

    // Assert
    expect(result).toEqual({ status: "unavailable", reason: "tool not found" });
  });

  it.each([
    ["--lsp", true],
    ["--stdio", false],
  ])("tells whether the help output lists %p", async (flag, expected) => {
    // Arrange
    const projectDirectory = await writeFakeBinaryProject(["tool"], "#!/bin/sh\necho '  --lsp  Start the server'\n");
    const finder = new LspBinaryFinder({});

    // Act
    const isSupported = await finder.isCliFlagSupported(path.join(projectDirectory, "tool"), flag);

    // Assert
    expect(isSupported).toBe(expected);
  });
});
