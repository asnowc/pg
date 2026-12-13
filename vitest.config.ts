import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    setupFiles: ["./test/asserts/session.ts"],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/interface/**"],
    },
  },
});
