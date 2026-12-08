import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".e2e/**", "dist/**", "test/e2e/fixtures/files/**"],
  overrides: [
    { files: ["**/*.tsx"], rules: { "react/no-unknown-property": "off" } },
    { files: ["**/*.test.ts"], rules: { "typescript/await-thenable": "off" } },
    { files: ["test/**"], rules: { "quality/no-chained-type-assertions": "off" } },
    { files: ["test/**"], rules: { "typescript/no-unsafe-type-assertion": "off" } },
    { files: ["test/e2e/scripts/**"], rules: { "eslint/no-console": "off" } },
  ],
});
