import { defineConfig } from "oxfmt";

export default defineConfig({
  ignorePatterns: ["docs/reference/**", ".changeset/**", "dist", "temp"],
  printWidth: 120,
});
