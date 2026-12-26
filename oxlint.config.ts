import { defineConfig } from "oxlint";

const restrictedImportPatterns = [
  {
    regex: [
      /\/\.(?:\/|$)/, // 冗余的 . 片段
      /(?:^|\/)[^./][^/]*\/\.\.(?:\/|$)/, // 普通目录后紧跟 ..
      /(?:^|\/)\.[^./][^/]*\/\.\.(?:\/|$)/, // 单点开头的目录后紧跟 ..
      /(?:^|\/)\.\.[^/]+\/\.\.(?:\/|$)/, // 双点开头的目录后紧跟 ..
    ]
      .map((pattern) => pattern.source)
      .join("|"),
    message: "Import paths must not contain redundant '.' or directory/.. segments.",
  },
  {
    regex: [
      /^\.\/[^/]+\/(?:[^_/][^/]*\/)*_[^/]*$/, // 当前目录的子目录中
      /^(?:[^./][^/]*|\.[^/]+)\/(?:[^_/][^/]*\/)*_[^/]*$/, // 别名或上级目录中
      /^\/(?:[^_/][^/]*\/)*_[^/]*$/, // 绝对路径中
    ]
      .map((pattern) => pattern.source)
      .join("|"),
    message: "Private modules may only be imported by files in the same directory.",
  },
  {
    regex: [
      /^\.\/[^/]+\/(?:[^_/][^/]*\/)*_[^/]*\//, // 当前目录的子目录中
      /^(?:[^./][^/]*|\.[^/]+)\/(?:[^_/][^/]*\/)*_[^/]*\//, // 别名或上级目录中
      /^\/(?:[^_/][^/]*\/)*_[^/]*\//, // 绝对路径中
    ]
      .map((pattern) => pattern.source)
      .join("|"),
    message: "Private directories may only be referenced by files in their parent directory.",
  },
];

export default defineConfig({
  plugins: ["import"],
  categories: { correctness: "off" },
  rules: {
    "import/no-cycle": "error",
    "no-restricted-imports": ["error", { patterns: restrictedImportPatterns }],
  },
  overrides: [
    {
      files: ["src/sql/**/*"],
      rules: {
        "no-restricted-imports": [
          "error",
          { patterns: [...restrictedImportPatterns, { group: ["@/**"], message: "Use relative imports in src/sql." }] },
        ],
      },
    },
  ],
});
