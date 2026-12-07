import { defineConfig } from "oxfmt";

export default defineConfig({
  semi: true,
  singleQuote: false,
  tabWidth: 2,
  trailingComma: "all",
  printWidth: 120,
  sortImports: true,
  ignorePatterns: ["test/e2e/fixtures/files/**"],
});
