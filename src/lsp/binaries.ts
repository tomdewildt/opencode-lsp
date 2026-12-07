import { access } from "node:fs/promises";
import path from "node:path";

import type { LspLaunchResult, LspProtocolConfig } from "./types.ts";

const IS_WINDOWS = process.platform === "win32";

export class LspBinaryFinder {
  readonly #environment: Readonly<Record<string, string | undefined>>;

  constructor(environment: Readonly<Record<string, string | undefined>>) {
    this.#environment = environment;
  }

  async findBinary(name: string, directory: string): Promise<string | undefined> {
    const nodeBinary = await this.findNodeModule(directory, path.join(".bin", IS_WINDOWS ? `${name}.cmd` : name));
    if (nodeBinary) {
      return nodeBinary;
    }

    const venvs = [path.join(directory, ".venv"), path.join(directory, "venv")];
    const activeVenv = this.#environment.VIRTUAL_ENV;
    if (activeVenv) {
      venvs.unshift(activeVenv);
    }
    for (const venv of venvs) {
      const binary = IS_WINDOWS ? path.join(venv, "Scripts", `${name}.exe`) : path.join(venv, "bin", name);
      if (await this.#isFileAccessible(binary)) {
        return binary;
      }
    }

    return Bun.which(name, { PATH: this.#environment.PATH ?? "" }) ?? undefined;
  }

  async findLaunchConfig(
    name: string,
    directory: string,
    args: ReadonlyArray<string> = [],
    protocol: LspProtocolConfig = {},
  ): Promise<LspLaunchResult> {
    const binary = await this.findBinary(name, directory);
    if (!binary) {
      return { status: "unavailable", reason: `${name} not found` };
    }
    return { status: "ok", process: { command: [binary, ...args] }, protocol };
  }

  async findNodeModule(directory: string, file: string): Promise<string | undefined> {
    let currentDirectory = directory;
    while (true) {
      const candidate = path.join(currentDirectory, "node_modules", file);
      if (await this.#isFileAccessible(candidate)) {
        return candidate;
      }

      const parent = path.dirname(currentDirectory);
      if (parent === currentDirectory) {
        return undefined;
      }
      currentDirectory = parent;
    }
  }

  async isCliFlagSupported(binary: string, flag: string): Promise<boolean> {
    const subprocess = Bun.spawn([binary, "--help"], { stdout: "pipe", stderr: "ignore" });
    const output = await new Response(subprocess.stdout).text();
    return output.includes(flag);
  }

  #isFileAccessible(file: string): Promise<boolean> {
    return access(file).then(
      () => true,
      () => false,
    );
  }
}
