import { defineConfig } from "rolldown";
export default defineConfig({
  tsconfig: "./tsconfig.node.json",
  input: "./src/mod.ts",
  output: {
    dir: "dist",
    chunkFileNames: "[name].js",
    cleanDir: true,
    preserveModules: true,
  },
});
