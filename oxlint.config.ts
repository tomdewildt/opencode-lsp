import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".e2e/**", "dist/**", "test/e2e/fixtures/files/**"],
  rules: {
    // filter().map() reads better than the single flatMap or reduce pass this rule asks for.
    "quality/no-array-filter-map": "off",
    // Test fakes implement only the part of an interface the code under test uses, so they are cast through unknown.
    "quality/no-chained-type-assertions": "off",
    // Lookup tables and option maps are keyed by runtime strings, such as extensions, tool names and option keys.
    "quality/no-known-value-widening": "off",
    // Request handlers and results carry JSON whose shape depends on the LSP method or opencode tool.
    "quality/no-unknown-returns": "off",
    // LSP settings, plugin options and raw tool input are free-form JSON, so their values have no fixed shape.
    "quality/no-unsafe-dictionary-type": "off",
    // JSON from LSP servers, the opencode rpc and tool input is cast after its shape is checked; test fakes are partial.
    "typescript/no-unsafe-type-assertion": "off",
  },
  overrides: [
    {
      // The sidebar's JSX renders opentui elements, so the DOM property list doesn't apply.
      files: ["**/*.tsx"],
      rules: { "react/no-unknown-property": "off" },
    },
    {
      // Solid's JSX element type refers to DOM types, which this project doesn't load, so JSX values are untyped.
      files: ["**/*.tsx"],
      rules: { "typescript/no-unsafe-return": "off" },
    },
    {
      // Bun types `expect(...).rejects` matchers as returning void, but they return a promise that must be awaited.
      files: ["**/*.test.ts"],
      rules: { "typescript/await-thenable": "off" },
    },
    {
      // Command line scripts report their progress on the console.
      files: ["test/e2e/scripts/**"],
      rules: { "eslint/no-console": "off" },
    },
  ],
});
