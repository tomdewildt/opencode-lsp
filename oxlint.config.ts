import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".e2e/**", "dist/**", "test/e2e/fixtures/files/**"],
  rules: {
    "quality/no-array-filter-map": "off",
    "quality/no-chained-type-assertions": "off",
    "quality/no-known-value-widening": "off",
    "quality/no-object-parameters": "off",
    "quality/no-unknown-returns": "off",
    "quality/no-unsafe-dictionary-type": "off",
    "typescript/await-thenable": "off",
    "typescript/no-misused-promises": "off",
    "typescript/no-non-null-assertion": "off",
    "typescript/no-unnecessary-type-assertion": "off",
    "typescript/no-unsafe-assignment": "off",
    "typescript/no-unsafe-member-access": "off",
    "typescript/no-unsafe-return": "off",
    "typescript/no-unsafe-type-assertion": "off",
  },
  overrides: [
    {
      // The sidebar's JSX renders opentui elements, so the DOM property list doesn't apply.
      files: ["**/*.tsx"],
      rules: { "react/no-unknown-property": "off" },
    },
    {
      // Command line scripts report their progress on the console.
      files: ["test/e2e/scripts/**"],
      rules: { "eslint/no-console": "off" },
    },
  ],
});
