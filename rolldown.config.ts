import { defineConfig } from "rolldown";
import fs from "node:fs/promises";
import { dts } from "rolldown-plugin-dts";

const dir = await fs
  .readdir("./src", { withFileTypes: true })
  .then((files) => files.filter((file) => file.isFile() && file.name.endsWith(".ts")))
  .then((files) => files.map((file) => file.parentPath + "/" + file.name));

export default defineConfig({
  tsconfig: "./tsconfig.node.json",
  platform: "node",
  input: dir,
  plugins: [dts()],
  checks: {
    circularDependency: true,
  },
  output: {
    dir: "dist",
    chunkFileNames: "[name].js",
    cleanDir: true,
  },
});
