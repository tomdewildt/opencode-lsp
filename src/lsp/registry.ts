import path from "node:path";

import type { OpencodeLspOptions, OpencodeLspServerOverride } from "../options.ts";
import { ansible } from "./definitions/ansible.ts";
import { clojureLsp } from "./definitions/clojure.ts";
import { eslint } from "./definitions/eslint.ts";
import { gopls } from "./definitions/gopls.ts";
import { oxlint } from "./definitions/oxlint.ts";
import { pyright } from "./definitions/pyright.ts";
import { ruff } from "./definitions/ruff.ts";
import { rust } from "./definitions/rust.ts";
import { terraform } from "./definitions/terraform.ts";
import { tflint } from "./definitions/tflint.ts";
import { ty } from "./definitions/ty.ts";
import { typescript } from "./definitions/typescript.ts";
import type { LspLaunchResult, LspServerDefinition } from "./types.ts";

export const DEFAULT_SERVER_DEFINITIONS: ReadonlyArray<LspServerDefinition> = [
  ansible,
  clojureLsp,
  eslint,
  gopls,
  oxlint,
  pyright,
  ruff,
  rust,
  terraform,
  tflint,
  ty,
  typescript,
];

export class LspServerRegistry {
  readonly #definitions: ReadonlyArray<LspServerDefinition>;

  constructor(defaultDefinitions: ReadonlyArray<LspServerDefinition>, options: OpencodeLspOptions) {
    this.#definitions = [
      ...this.#buildDefaultDefinitions(defaultDefinitions, options),
      ...this.#buildCustomDefinitions(defaultDefinitions, options),
    ];
  }

  getDefinitions(): ReadonlyArray<LspServerDefinition> {
    return this.#definitions;
  }

  getDefinitionsForFile(file: string): Array<LspServerDefinition> {
    const extension = path.extname(file) || path.basename(file);
    return this.#definitions.filter(
      (definition) => definition.extensions === "all" || definition.extensions.includes(extension),
    );
  }

  #getExtensions(extensions: ReadonlyArray<string>): ReadonlyArray<string> | "all" {
    // An empty extensions list in the options means every file.
    return extensions.length === 0 ? "all" : extensions;
  }

  #buildCustomDefinition(
    serverID: string,
    override: OpencodeLspServerOverride,
    command: Array<string>,
  ): LspServerDefinition {
    return {
      id: serverID,
      extensions: this.#getExtensions(override.extensions ?? []),
      findWorkspaceDirectory: async (_file, workspaceFinder) => workspaceFinder.directory,
      findLaunchConfig: async () => this.#buildOverriddenLaunchConfig(command, override),
    };
  }

  #buildCustomDefinitions(
    defaultDefinitions: ReadonlyArray<LspServerDefinition>,
    options: OpencodeLspOptions,
  ): Array<LspServerDefinition> {
    const defaultServerIDs = new Set(defaultDefinitions.map((definition) => definition.id));

    return Object.entries(options.servers).flatMap(([serverID, override]) =>
      !defaultServerIDs.has(serverID) && !override.disabled && override.command
        ? [this.#buildCustomDefinition(serverID, override, override.command)]
        : [],
    );
  }

  #buildDefaultDefinitions(
    defaultDefinitions: ReadonlyArray<LspServerDefinition>,
    options: OpencodeLspOptions,
  ): Array<LspServerDefinition> {
    const enabledDefinitions = defaultDefinitions.filter((definition) => {
      const override = options.servers[definition.id];
      return override ? !override.disabled : !definition.disabledByDefault;
    });
    const replacedServerIDs = new Set(enabledDefinitions.flatMap((definition) => definition.replacesServerIDs ?? []));

    return enabledDefinitions
      .values()
      .filter((definition) => !replacedServerIDs.has(definition.id))
      .map((definition) => {
        const override = options.servers[definition.id];
        return override ? this.#buildOverriddenDefinition(definition, override) : definition;
      })
      .toArray();
  }

  #buildOverriddenDefinition(
    defaultDefinition: LspServerDefinition,
    override: OpencodeLspServerOverride,
  ): LspServerDefinition {
    return {
      ...defaultDefinition,
      extensions: override.extensions ? this.#getExtensions(override.extensions) : defaultDefinition.extensions,
      findLaunchConfig: async (workspaceDirectory, binaryFinder) => {
        if (override.command) {
          return this.#buildOverriddenLaunchConfig(override.command, override);
        }

        const launchResult = await defaultDefinition.findLaunchConfig(workspaceDirectory, binaryFinder);
        if (launchResult.status !== "ok") {
          return launchResult;
        }

        return {
          status: "ok",
          process: { ...launchResult.process, env: { ...launchResult.process.env, ...override.env } },
          protocol: {
            ...launchResult.protocol,
            initializationOptions: { ...launchResult.protocol.initializationOptions, ...override.options },
          },
        };
      },
    };
  }

  #buildOverriddenLaunchConfig(command: Array<string>, override: OpencodeLspServerOverride): LspLaunchResult {
    return {
      status: "ok",
      process: { command, env: override.env },
      protocol: { initializationOptions: override.options },
    };
  }
}
