import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig } from "@rspress/core";
import { pluginTypeDoc } from "@rspress/plugin-typedoc";

const project = import.meta.dirname;
const pagesBase = process.env.PAGES_BASE_PATH?.replace(/\/$/, "") ?? "";

export default defineConfig({
  root: join(project, "docs"),
  title: "@asla/pg",
  description: "面向 Node.js 和 Deno 的 PostgreSQL 客户端",
  lang: "zh",
  base: `${pagesBase}/`,
  siteOrigin: process.env.PAGES_ORIGIN,
  route: { cleanUrls: false, exclude: ["pg-protocol/**", "设计原则.md"] },
  themeConfig: {
    socialLinks: [{ icon: "github", mode: "link", content: "https://github.com/eavidy/pg" }],
  },
  plugins: [
    pluginTypeDoc({
      entryPoints: [join(project, "src/mod.ts"), join(project, "src/sql.ts")],
    }),
    {
      name: "project-docs",
      async addPages() {
        return [
          { routePath: "/", filepath: join(project, "docs/guide/index.md") },
          { routePath: "/changelog", filepath: join(project, "CHANGELOG.md") },
        ];
      },
    },
  ],
});
