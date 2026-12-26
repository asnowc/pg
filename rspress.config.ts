import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig } from "@rspress/core";
import { pluginTypeDoc } from "@rspress/plugin-typedoc";

const project = import.meta.dirname;
const pagesBase = process.env.PAGES_BASE_PATH?.replace(/\/$/, "") ?? "";

async function getChangelogEntries() {
  const changelog = await readFile(join(project, "CHANGELOG.md"), "utf8");

  // Changesets emits one level-two heading per released version, newest first.
  const sections = [...changelog.matchAll(/^## (\d+\.\d+\.\d+(?:-[\w.-]+)?)\s*$/gm)];
  return sections.map(({ 1: version, index, 0: heading }, position) => ({
    version,
    content: changelog.slice(index + heading.length, sections[position + 1]?.index).trim(),
  }));
}

function changelogPages(entries: { version: string; content: string }[]) {
  const pages = entries.map(({ version, content }) => ({
    routePath: `/changelog/${version}`,
    content: ["---", `title: "变更日志 · ${version}"`, "sidebar: false", "---", "", `# ${version}`, "", content].join(
      "\n",
    ),
  }));
  const sections = entries.map(({ version, content }) => `## ${version}\n\n${content}`);
  return [
    {
      routePath: "/changelog",
      content: ["---\nsidebar: false\n---\n\n# 更新日志", ...(sections.length ? sections : ["暂无版本记录。"])].join(
        "\n\n",
      ),
    },
    ...pages,
  ];
}

export default defineConfig({
  root: join(project, "docs"),
  title: "@asla/pg",
  description: "面向 Node.js 和 Deno 的 PostgreSQL 客户端",
  lang: "zh",
  base: `${pagesBase}/`,
  siteOrigin: process.env.PAGES_ORIGIN,
  route: { cleanUrls: false, exclude: ["pg-protocol/**", "设计原则.md"] },
  themeConfig: {
    socialLinks: [{ icon: "github", mode: "link", content: "https://github.com/asnowc/pg" }],
  },
  plugins: [
    pluginTypeDoc({
      entryPoints: [join(project, "src/mod.ts"), join(project, "src/sql.ts")],
    }),
    {
      name: "project-docs",
      async addPages() {
        return [
          { routePath: "/", filepath: join(project, "README.md") },
          ...changelogPages(await getChangelogEntries()),
        ];
      },
    },
  ],
});
