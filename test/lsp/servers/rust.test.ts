import { describe, expect, it } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";

import { LspBinaryFinder } from "../../../src/lsp/binaries.ts";
import { rust } from "../../../src/lsp/definitions/rust.ts";
import { LspWorkspaceFinder } from "../../../src/lsp/workspace.ts";
import { writeFakeProject } from "../../fixtures/project.ts";

describe("rust", () => {
  it("uses the cargo workspace as the workspace directory", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({
      "Cargo.toml": '[workspace]\nmembers = ["crate"]\n',
      "crate/Cargo.toml": '[package]\nname = "crate"\n',
      "crate/src/lib.rs": "",
    });

    // Act
    const workspaceDirectory = await rust.findWorkspaceDirectory(
      path.join(projectDirectory, "crate/src/lib.rs"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBe(projectDirectory);
  });

  it("uses the crate directory outside a workspace", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({
      "crate/Cargo.toml": '[package]\nname = "crate"\n',
      "crate/src/lib.rs": "",
    });

    // Act
    const workspaceDirectory = await rust.findWorkspaceDirectory(
      path.join(projectDirectory, "crate/src/lib.rs"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBe(path.join(projectDirectory, "crate"));
  });

  it.each([
    ["with clippy installed", ["rust-analyzer", "cargo-clippy"], { check: { command: "clippy" } }],
    ["without clippy", ["rust-analyzer"], undefined],
  ])("waits for the flycheck progress on save %s", async (_, binaries, expectedInitialization) => {
    // Arrange
    const projectDirectory = await writeFakeProject(
      Object.fromEntries(binaries.map((binary) => [`bin/${binary}`, ""])),
    );
    await Promise.all(binaries.map((binary) => chmod(path.join(projectDirectory, "bin", binary), 0o755)));
    const finder = new LspBinaryFinder({ PATH: path.join(projectDirectory, "bin") });

    // Act
    const result = await rust.findLaunchConfig(projectDirectory, finder);

    // Assert
    expect(result).toEqual({
      status: "ok",
      process: { command: [path.join(projectDirectory, "bin", "rust-analyzer")] },
      protocol: {
        initializationOptions: expectedInitialization,
        diagnosticsProgressTokenPrefix: "rust-analyzer/flycheck",
      },
    });
  });
});
