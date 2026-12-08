import { pathToFileURL } from "node:url";

import type { DocumentUri } from "vscode-languageserver-protocol";

import type { LspDocument } from "./types.ts";

interface LspStoredDocument {
  version: number;
  text: string;
}

export class LspDocumentStore {
  readonly #documentsByUri = new Map<DocumentUri, LspStoredDocument>();
  readonly #findResolvedPath: (file: string) => Promise<string>;
  readonly #readText: (file: string) => Promise<string>;

  constructor(findResolvedPath: (file: string) => Promise<string>, readText: (file: string) => Promise<string>) {
    this.#findResolvedPath = findResolvedPath;
    this.#readText = readText;
  }

  async readDocument(file: string): Promise<LspDocument> {
    const requestedUri = pathToFileURL(file).href;
    const [text, resolvedPath] = await Promise.all([
      this.#readText(file),
      this.#findResolvedPath(file).catch(() => file),
    ]);

    const document = this.#documentsByUri.get(requestedUri);
    const version = !document ? 0 : document.text === text ? document.version : document.version + 1;
    this.#documentsByUri.set(requestedUri, { version, text });

    return { requestedUri, resolvedUri: pathToFileURL(resolvedPath).href, version, text };
  }
}
