import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import path from "node:path";

import { LspBinaryFinder } from "../../src/lsp/binaries.ts";
import { LANGUAGE_IDS } from "../../src/lsp/language.ts";
import { DEFAULT_SERVER_DEFINITIONS, LspServerRegistry } from "../../src/lsp/registry.ts";
import type { LspServerDefinition } from "../../src/lsp/types.ts";
import { LspWorkspaceFinder } from "../../src/lsp/workspace.ts";
import { parseOptions } from "../../src/options.ts";
import { writeFakeProject } from "../fixtures/project.ts";
import { writeFakeServerBinDirectory, FAKE_SERVER_DEFINITIONS } from "../fixtures/server.ts";

function getServerIDs(definitions: readonly LspServerDefinition[]): string[] {
  return definitions.map((definition) => definition.id);
}

function findDefinition(definitions: readonly LspServerDefinition[], serverID: string) {
  return definitions.find((definition) => definition.id === serverID);
}

async function findDefaultProtocolConfig(
  projectDirectory: string,
  serverID: string,
  serverOverrides: Record<string, unknown> = {},
) {
  const options = parseOptions({ servers: { ty: {}, ...serverOverrides } });
  const definition = findDefinition(
    new LspServerRegistry(DEFAULT_SERVER_DEFINITIONS, options).getDefinitions(),
    serverID,
  );
  const result = await definition!.findLaunchConfig(projectDirectory, new LspBinaryFinder(process.env));
  if (result.status === "unavailable") {
    throw new Error(`${serverID} has no launch config: ${result.reason}`);
  }
  return result.protocol;
}

describe("LspServerRegistry", () => {
  it("leaves servers that are disabled by default off", () => {
    // Arrange
    const options = parseOptions({});

    // Act
    const definitions = new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions();

    // Assert
    expect(getServerIDs(definitions)).toEqual(["pyright", "rust"]);
  });

  it("replaces pyright when ty is enabled", () => {
    // Arrange
    const options = parseOptions({ servers: { ty: {} } });

    // Act
    const definitions = new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions();

    // Assert
    expect(getServerIDs(definitions)).toEqual(["ty", "rust"]);
  });

  it("removes disabled servers", () => {
    // Arrange
    const options = parseOptions({ servers: { rust: { disabled: true } } });

    // Act
    const definitions = new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions();

    // Assert
    expect(getServerIDs(definitions)).toEqual(["pyright"]);
  });

  it("merges env into the process config and options into the initialization options", async () => {
    // Arrange
    const options = parseOptions({
      servers: {
        pyright: { env: { A: "1" }, options: { extra: true } },
      },
    });

    // Act
    const definition = findDefinition(
      new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions(),
      "pyright",
    )!;
    const result = await definition.findLaunchConfig("/project", new LspBinaryFinder({}));

    // Assert
    expect(result).toEqual({
      status: "ok",
      process: { command: ["pyright-langserver", "--stdio"], env: { A: "1" } },
      protocol: {
        initializationOptions: { mode: "default", extra: true },
        workspaceConfiguration: { python: { pythonPath: "/venv" } },
      },
    });
  });

  it("uses the configured command instead of detection", async () => {
    // Arrange
    const options = parseOptions({ servers: { rust: { command: ["/opt/rust-analyzer"] } } });

    // Act
    const definition = findDefinition(
      new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions(),
      "rust",
    )!;
    const result = await definition.findLaunchConfig("/project", new LspBinaryFinder({}));

    // Assert
    expect(result).toEqual({
      status: "ok",
      process: { command: ["/opt/rust-analyzer"], env: undefined },
      protocol: { initializationOptions: undefined },
    });
  });

  it("finds the definitions that handle a file by its extension", () => {
    // Arrange
    const registry = new LspServerRegistry(
      FAKE_SERVER_DEFINITIONS,
      parseOptions({ servers: { custom: { command: ["custom"], extensions: [] } } }),
    );

    // Act
    const definitions = registry.getDefinitionsForFile("/project/main.rs");

    // Assert
    expect(getServerIDs(definitions)).toEqual(["rust", "custom"]);
  });

  it("adds custom servers and drops ones without a command", () => {
    // Arrange
    const options = parseOptions({
      servers: { custom: { command: ["custom", "--stdio"], extensions: [".x"] }, empty: { extensions: [".y"] } },
    });

    // Act
    const definitions = new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions();

    // Assert
    expect(getServerIDs(definitions)).toEqual(["pyright", "rust", "custom"]);
  });

  it("uses the project directory as the workspace of a custom server", async () => {
    // Arrange
    const options = parseOptions({ servers: { custom: { command: ["custom"], extensions: [".x"] } } });
    const definition = findDefinition(
      new LspServerRegistry(FAKE_SERVER_DEFINITIONS, options).getDefinitions(),
      "custom",
    )!;

    // Act
    const directory = await definition.findWorkspaceDirectory("/project/src/a.x", new LspWorkspaceFinder("/project"));

    // Assert
    expect(directory).toBe("/project");
  });
});

describe("DEFAULT_SERVER_DEFINITIONS", () => {
  it("has a language id for every extension a server handles", () => {
    // Assert
    for (const definition of DEFAULT_SERVER_DEFINITIONS) {
      for (const extension of definition.extensions === "all" ? [] : definition.extensions) {
        expect(LANGUAGE_IDS[extension], `${definition.id} ${extension}`).toBeDefined();
      }
    }
  });

  it("documents every server in the README", async () => {
    // Arrange
    const readme = await Bun.file(path.join(import.meta.dir, "..", "..", "README.md")).text();

    // Assert
    for (const definition of DEFAULT_SERVER_DEFINITIONS) {
      expect(readme).toContain(`\n#### ${definition.id}\n`);
    }
  });
});

describe("DEFAULT_SERVER_DEFINITIONS launch configs", () => {
  // ty is turned on in every launch below and replaces pyright, so pyright gets its own test.
  const SERVER_IDS_WITHOUT_PYRIGHT = DEFAULT_SERVER_DEFINITIONS.map((definition) => definition.id).filter(
    (id) => id !== "pyright",
  );
  // vscode-eslint needs a workspace configuration to run at all. It is plumbing, not defaults users override.
  const SERVER_IDS_WITHOUT_WORKSPACE_CONFIGURATION = SERVER_IDS_WITHOUT_PYRIGHT.filter((id) => id !== "eslint");

  let projectDirectory = "";
  let originalPath = "";

  beforeAll(async () => {
    projectDirectory = await writeFakeProject({
      "node_modules/eslint/package.json": "{}",
      "node_modules/typescript/package.json": JSON.stringify({ version: "7.0.2" }),
      "node_modules/typescript/bin/tsc": "",
    });
    const binDirectory = await writeFakeServerBinDirectory(projectDirectory);
    originalPath = process.env.PATH ?? "";
    process.env.PATH = `${binDirectory}${path.delimiter}${originalPath}`;
  });

  afterAll(() => {
    process.env.PATH = originalPath;
  });

  it.each(SERVER_IDS_WITHOUT_WORKSPACE_CONFIGURATION)("%s sends no workspace configuration", async (serverID) => {
    // Act
    const protocolConfig = await findDefaultProtocolConfig(projectDirectory, serverID);

    // Assert
    expect(protocolConfig.workspaceConfiguration).toBeUndefined();
  });

  it.each(SERVER_IDS_WITHOUT_PYRIGHT)(
    "%s lets user options override every initialization option it sends",
    async (serverID) => {
      // Arrange
      const defaultInitialization =
        (await findDefaultProtocolConfig(projectDirectory, serverID)).initializationOptions ?? {};
      const overriddenInitialization = Object.fromEntries(
        Object.keys(defaultInitialization).map((key) => [key, "overridden"]),
      );

      // Act
      const protocolConfig = await findDefaultProtocolConfig(projectDirectory, serverID, {
        [serverID]: { options: overriddenInitialization },
      });

      // Assert
      expect(protocolConfig.initializationOptions ?? {}).toEqual({
        ...defaultInitialization,
        ...overriddenInitialization,
      });
    },
  );

  it("pyright sends no workspace configuration", async () => {
    // Act
    const protocolConfig = await findDefaultProtocolConfig(projectDirectory, "pyright", { ty: { disabled: true } });

    // Assert
    expect(protocolConfig.workspaceConfiguration).toBeUndefined();
  });
});
