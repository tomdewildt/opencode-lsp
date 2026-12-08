import { describe, expect, it } from "bun:test";
import path from "node:path";

import { ansible } from "../../../src/lsp/definitions/ansible.ts";
import { LspWorkspaceFinder } from "../../../src/lsp/workspace.ts";
import { writeFakeProject } from "../../fixtures/project.ts";

describe("ansible", () => {
  it("starts inside an ansible project", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({ "infra/ansible.cfg": "", "infra/playbooks/site.yml": "" });

    // Act
    const workspaceDirectory = await ansible.findWorkspaceDirectory(
      path.join(projectDirectory, "infra/playbooks/site.yml"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBe(path.join(projectDirectory, "infra"));
  });

  it("does not start for yaml outside an ansible project", async () => {
    // Arrange
    const projectDirectory = await writeFakeProject({ ".github/workflows/ci.yml": "" });

    // Act
    const workspaceDirectory = await ansible.findWorkspaceDirectory(
      path.join(projectDirectory, ".github/workflows/ci.yml"),
      new LspWorkspaceFinder(projectDirectory),
    );

    // Assert
    expect(workspaceDirectory).toBeUndefined();
  });
});
