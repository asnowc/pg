# 快速开始

`@asla/pg` 是面向 Node.js 和 Deno 的 PostgreSQL 客户端。Node.js 需要 26 或更新版本；Deno 需要支持 Temporal、显式资源管理和数据库地址的网络访问权限。

连接和查询从 `@asla/pg` 导入，SQL 生成器和内置编解码映射从 `@asla/pg/sql` 导入。以下示例在同一作用域内打开连接、绑定参数、读取一行，再自动关闭连接。

```ts
import { connectFromNet } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";

const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);
await using conn = await connectFromNet({
  hostname: "127.0.0.1",
  port: 5432,
  user: "postgres",
  database: "postgres",
});

const value = 42;
const row = await conn.query(sql<[["value", number]]>`SELECT ${value}::int4 AS value`).row();
console.log(row.value); // 42
```

如果服务器需要密码，请在连接配置中传入 `password`。生产环境的 TLS 设置见[连接与连接池](./connection.md)。

后续示例中的 `conn` 和 `sql` 分别指这两个对象。接下来可阅读[查询](./queries.md)，了解何时执行 SQL、如何选择读取方法。
