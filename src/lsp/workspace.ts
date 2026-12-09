import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { isJsonObject } from "../utils.ts";

const PACKAGE_JSON_DEPENDENCY_FIELDS = ["dependencies", "devDependencies"];

export class LspWorkspaceFinder {
  readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  findMarkerDirectoryForFile(file: string, markers: ReadonlyArray<string>): Promise<string | undefined> {
    return this.findMatchingDirectory(path.dirname(file), (directory) => this.hasMarkerFile(directory, markers));
  }

  async findMatchingDirectory(
    directory: string,
    isMatching: (directory: string) => Promise<boolean>,
  ): Promise<string | undefined> {
    let currentDirectory = directory;
    while (true) {
      if (await isMatching(currentDirectory)) {
        return currentDirectory;
      }

      const parent = path.dirname(currentDirectory);
      if (currentDirectory === this.directory || parent === currentDirectory) {
        return undefined;
      }
      currentDirectory = parent;
    }
  }

  async findWorkspaceDirectoryForFile(file: string, markers: ReadonlyArray<string>): Promise<string> {
    return (await this.findMarkerDirectoryForFile(file, markers)) ?? this.directory;
  }

  async hasMarkerFile(directory: string, markers: ReadonlyArray<string>): Promise<boolean> {
    const results = await Promise.all(markers.map((marker) => this.#isMarkerFileInDirectory(directory, marker)));
    return results.includes(true);
  }

  async hasMarkerFileMatching(directory: string, marker: string, pattern: RegExp): Promise<boolean> {
    const content = await readFile(path.join(directory, marker), "utf8").catch(() => "");
    return pattern.test(content);
  }

  async hasPackageJsonDependency(directory: string, name: string): Promise<boolean> {
    const names = await this.#readPackageJsonDependencyNames(directory);
    return names.has(name);
  }

  isFileInProjectDirectory(file: string): boolean {
    const relativePath = path.relative(this.directory, file);
    const isOutside = relativePath === ".." || relativePath.startsWith(`..${path.sep}`);
    return relativePath !== "" && !isOutside && !path.isAbsolute(relativePath);
  }

  async #isMarkerFileInDirectory(directory: string, marker: string): Promise<boolean> {
    if (!marker.includes("*")) {
      return this.#isFileAccessible(path.join(directory, marker));
    }

    const pattern = new Bun.Glob(marker);
    const entries = await readdir(directory).catch(() => []);
    return entries.some((entry) => pattern.match(entry));
  }

  #isFileAccessible(file: string): Promise<boolean> {
    return access(file).then(
      () => true,
      () => false,
    );
  }

  async #readPackageJsonDependencyNames(directory: string): Promise<ReadonlySet<string>> {
    const text = await readFile(path.join(directory, "package.json"), "utf8").catch(() => "");
    let packageJson: unknown;
    try {
      packageJson = JSON.parse(text);
    } catch {
      // A missing or unparsable package.json declares nothing.
      return new Set();
    }
    if (!isJsonObject(packageJson)) {
      return new Set();
    }

    const names = PACKAGE_JSON_DEPENDENCY_FIELDS.values()
      .map((field) => packageJson[field])
      .filter((dependencies) => isJsonObject(dependencies))
      .flatMap((dependencies) => Object.keys(dependencies));
    return new Set(names);
  }
}
