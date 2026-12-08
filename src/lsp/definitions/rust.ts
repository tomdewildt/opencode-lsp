import type { LspProtocolConfig, LspServerDefinition } from "../types.ts";

const RUST_EXTENSIONS = [".rs"];
const RUST_WORKSPACE_FILES = ["Cargo.toml", "Cargo.lock"];
const CARGO_WORKSPACE_SECTION = /\[workspace\]/;
// The check rust-analyzer runs on save reports progress under this token. Its diagnostics arrive before it ends.
const FLYCHECK_PROGRESS_TOKEN_PREFIX = "rust-analyzer/flycheck";

export const rust: LspServerDefinition = {
  id: "rust",
  extensions: RUST_EXTENSIONS,
  findWorkspaceDirectory: async (file, workspaceFinder) => {
    const crateDirectory = await workspaceFinder.findWorkspaceDirectoryForFile(file, RUST_WORKSPACE_FILES);
    const cargoWorkspaceDirectory = await workspaceFinder.findMatchingDirectory(crateDirectory, (directory) =>
      workspaceFinder.hasMarkerFileMatching(directory, "Cargo.toml", CARGO_WORKSPACE_SECTION),
    );
    return cargoWorkspaceDirectory ?? crateDirectory;
  },
  async findLaunchConfig(workspaceDirectory, binaryFinder) {
    // Clippy is the default on-save check when installed; without it `cargo clippy` would fail and hide every error.
    const isClippyInstalled = (await binaryFinder.findBinary("cargo-clippy", workspaceDirectory)) !== undefined;

    const protocol: LspProtocolConfig = { diagnosticsProgressTokenPrefix: FLYCHECK_PROGRESS_TOKEN_PREFIX };
    if (isClippyInstalled) {
      protocol.initializationOptions = { check: { command: "clippy" } };
    }
    return binaryFinder.findLaunchConfig("rust-analyzer", workspaceDirectory, [], protocol);
  },
};
