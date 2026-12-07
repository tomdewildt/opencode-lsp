import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".e2e/**", "dist/**", "test/e2e/fixtures/files/**"],
  rules: {
    // Filter then map reads better than one flatMap.
    "quality/no-array-filter-map": "off",
    // Lookup tables are keyed by runtime strings.
    "quality/no-known-value-widening": "off",
    // Request results are JSON shaped by the LSP method.
    "quality/no-unknown-returns": "off",
    // Settings and options are free-form JSON.
    "quality/no-unsafe-dictionary-type": "off",
  },
  overrides: [
    // Opentui elements have their own props.
    { files: ["**/*.tsx"], rules: { "react/no-unknown-property": "off" } },
    // Bun types rejects matchers as void, but they return a promise.
    { files: ["**/*.test.ts"], rules: { "typescript/await-thenable": "off" } },
    // Test fakes stand in for part of an interface.
    {
      files: ["test/**"],
      rules: { "quality/no-chained-type-assertions": "off", "typescript/no-unsafe-type-assertion": "off" },
    },
    // Scripts print their progress.
    { files: ["test/e2e/scripts/**"], rules: { "eslint/no-console": "off" } },
  ],
});
