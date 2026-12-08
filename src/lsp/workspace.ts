import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";

export class LspWorkspaceFinder {
  readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  findMarkerDirectoryForFile(file: string, markers: ReadonlyArray<string>): Promise<string | undefined> {
    return this.findMatchingDirectory(path.dirname(file), async (directory) => {
      const results = await Promise.all(markers.map((marker) => this.hasMarkerFile(directory, marker)));
      return results.includes(true);
    });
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

  async hasMarkerFile(directory: string, marker: string): Promise<boolean> {
    if (!marker.includes("*")) {
      return this.#isFileAccessible(path.join(directory, marker));
    }

    const pattern = new Bun.Glob(marker);
    const entries = await readdir(directory).catch(() => []);
    return entries.some((entry) => pattern.match(entry));
  }

  async hasMarkerFileMatching(directory: string, marker: string, pattern: RegExp): Promise<boolean> {
    const content = await readFile(path.join(directory, marker), "utf8").catch(() => "");
    return pattern.test(content);
  }

  isFileInProjectDirectory(file: string): boolean {
    const relativePath = path.relative(this.directory, file);
    const isOutside = relativePath === ".." || relativePath.startsWith(`..${path.sep}`);
    return relativePath !== "" && !isOutside && !path.isAbsolute(relativePath);
  }

  #isFileAccessible(file: string): Promise<boolean> {
    return access(file).then(
      () => true,
      () => false,
    );
  }
}
