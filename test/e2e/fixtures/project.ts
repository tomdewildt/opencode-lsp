import { cp, mkdtemp, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { LspBinaryFinder } from "../../../src/lsp/binaries.ts";
import { DEFAULT_SERVER_DEFINITIONS, LspServerRegistry } from "../../../src/lsp/registry.ts";
import { LspWorkspaceFinder } from "../../../src/lsp/workspace.ts";
import { parseOptions } from "../../../src/options.ts";
import type { TestCase } from "./plugin.ts";

const FILES_DIRECTORY = path.join(import.meta.dir, "files");

export async function writeFakeProject(testCase: TestCase) {
  const projectDirectory = await realpath(await mkdtemp(path.join(tmpdir(), `opencode-lsp-e2e-${testCase.testName}-`)));
  await cp(path.join(FILES_DIRECTORY, testCase.fixtureName ?? testCase.testName), projectDirectory, {
    recursive: true,
  });

  if (testCase.nodeModulesDirectory) {
    await symlink(testCase.nodeModulesDirectory, path.join(projectDirectory, "node_modules"));
  }

  const options = parseOptions(testCase.pluginOptions ?? {});
  const definition = new LspServerRegistry(DEFAULT_SERVER_DEFINITIONS, options)
    .getDefinitions()
    .find(({ id }) => id === testCase.serverID);
  if (!definition) {
    throw new Error(`No server definition for ${testCase.serverID}`);
  }

  const file = path.join(projectDirectory, testCase.filePath);
  const workspaceDirectory = await definition.findWorkspaceDirectory(file, new LspWorkspaceFinder(projectDirectory));
  const launchResult = workspaceDirectory
    ? await definition.findLaunchConfig(workspaceDirectory, new LspBinaryFinder(process.env))
    : { status: "unavailable" as const, reason: "no workspace directory" };
  const unavailableReason = launchResult.status === "unavailable" ? launchResult.reason : undefined;

  return { testCase, projectDirectory, file, unavailableReason };
}
