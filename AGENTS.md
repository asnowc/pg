# Agent 指引

## 仓库定位

- 这是一个同时支持 Deno 和 Node.js 的 PostgreSQL 客户端库，发布名为 `@asla/pg`，直接实现 PostgreSQL Frontend/Backend
  Protocol 3.0。
- [src/mod.ts](./src/mod.ts) 是核心公共入口；[src/sql.ts](./src/sql.ts) 对应已配置的 `@asla/pg/sql` 子路径，提供 SQL 构造器和内置编解码映射。不要增加实验性子路径。
- 原生主 API 是连接、连接池、查询读取器、事务和游标。COPY 当前只导出预留类型，不要在用户文档中把它写成已实现功能。

## 技术栈

- 语言与模块：TypeScript、ES Modules。
- 主项目开发使用 Node.js；基准测试使用 Deno。
- 数据库：PostgreSQL，直接实现 Frontend/Backend Protocol 3.0。
- 包管理与构建：pnpm、Rolldown。
- 质量与测试：TypeScript 类型检查、oxfmt 格式化、Vitest 和 V8 覆盖率；集成测试使用 Docker Compose 运行 PostgreSQL。

## 架构边界

- 协议编解码、认证和传输位于底层；连接生命周期、查询、事务和游标位于其上层。修改时定位直接拥有该行为的模块，
  不跨层复制逻辑，也不依赖特定目录布局。
- SQL 模板、参数编码与语句类型信息独立于连接状态机。
- 跨 Deno 和 Node.js 的差异通过流适配或接口/回调注入隔离。
- `test/` 按能力覆盖协议单元测试与真实 PostgreSQL 集成测试。
- `benchmark/` 不属于发布内容，见下文 [基准测试](#基准测试)。

## 设计与编码约定

- 保留显式 `.ts` 导入后缀。
- 内部函数、类、方法或类的私有方法，无需添加对参数的类型、返回校验。
- 从任一公共入口导出的声明都按 [JSDoc 约定](./.github/instructions/jsdoc.instructions.md) 维护 `@public`、版本及资源语义；待移除 API 还需注明 `@deprecated` 和迁移方式。
- 除非任务明确要求破坏性变更，否则保持公共签名稳定。

## 测试约定

- 没有明确要求时不要添加测试。
- 修复指定测试文件后，只需运行该文件，无需运行全部测试。
- 除认证测试外，连接与连接池测试从 [test/fixtures/db_connect.ts](./test/fixtures/db_connect.ts) 获取 `PgConnection`，
  不要重复建立连接。
- 新增连接资源的测试必须在 teardown 中释放，并保留连接池借出数量检查。
- 验证入口使用 `pnpm check:type`、`pnpm check:fmt`、`pnpm check:lint` 和 `pnpm test`；要验证打包时运行 `pnpm build` 及 `pnpm build:dts`。

## 其他索引

- [基准测试](./benchmark/README.md)
- 修改文档参考 Rspress: https://rspress.rs/llms.txt
- 涉及 PostgreSQL 前后端协议时，先查阅[协议文档总览](./docs/pg-protocol/README.md)，再按索引阅读相关流程、
  约束与官方消息格式。
