# @asla/pg

[![JSR version][jsr]][jsr-url]

[jsr]: https://jsr.io/badges/@asla/pg
[jsr-url]: https://jsr.io/@asla/pg

支持 Node.js 和 Deno 的 PostgreSQL 客户端。最低支持 PostgreSQL 9.6；

> 要求环境\
> Node >=26\
> PostgreSQL >=9.6\
> 客户端直接使用 PostgreSQL Frontend/Backend Protocol 3.0

## 从源码构建

在仓库根目录运行 `pnpm install --frozen-lockfile`、`pnpm build` 和 `pnpm build:dts`。构建后可在仓库内通过以下包入口运行示例，或将构建好的包作为本地依赖安装到其他项目。Deno 执行连接示例时需要目标数据库地址的网络访问权限。

## 建立连接并查询

`connectFromNet()` 为当前运行时打开 TCP 连接，完成 PostgreSQL 认证后返回 `PgConnection`。使用 `await using` 可在离开作用域时关闭。

```ts
import { connectFromNet } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";

const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

await using conn = await connectFromNet({
  hostname: "127.0.0.1",
  port: 5432,
  user: "postgres",
  database: "postgres",
  // 如果服务端要求密码，在此提供 password 或按需返回密码的函数。
});

const value = 42;
const statement = sql<[["value", number]]>`SELECT ${value}::int4 AS value`;
const row = await conn.query(statement).row(); // { value: 42 }
```

- 支持无需密码的认证、cleartext password、SCRAM-SHA-256，以及由应用通过 `createSaslExchange` 实现的 SASL 交换；不支持 MD5、GSSAPI 或 SSPI。
- TCP 连接默认不协商加密。设置 `encryption: [{ mode: "TLS" }]` 要求 TLS，协商失败不会回退到明文。私有 CA 可通过同一配置项的 `ca` 指定，传入 PEM 内容而不是路径。
- 如果应用已经打开了 Node.js 双工流或 Deno TCP 连接，可以调用 `PgConnection.connect(source, options)`。既有连接上的 TLS 通过 `encryption` 项的 `upgradeTLS` 回调完成；握手、证书验证以及失败后清理原传输由应用负责。

## 查询方式

| 调用方式                                                 | 用途                                                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `conn.query("SQL").execute()`                            | 执行单条 SQL，不解码结果行。也可分别用新的读取器调用 `info()` 或 `rowCount()` 获取完成信息。 |
| ``conn.query(sql`...`).rows()``                          | 执行带参数和列解码器的单条语句，返回对象行。                                                 |
| `conn.queryMultiple(sqlText).execute()`                  | 执行一条或多条 SQL，不读取结果行，适合执行可信的 SQL 文件内容。                              |
| `conn.queryMultiple(sql.multiple(sqlText)).allResults()` | 读取一批简单查询的各个结果集及其完成信息。简单查询不绑定参数。                               |

查询读取器是惰性的，仅在消费时发送 SQL，每个读取器只能使用一次。单条查询的 `row()` 要求恰好返回一行，`firstRow()` 在没有行时返回 `null`。`rows()` 和异步迭代会先缓冲完整结果；需要分批读取时使用游标。

SQL 模板的普通插值作为绑定参数传输；`sql.raw()` 直接插入 SQL 片段，只适合可信的 SQL。用 `sql.create(sqlText)` 可将不需要绑定参数的单条 SQL 包装成可读取行的语句。可复制内置映射、添加自己的参数编码器或按 OID 注册结果解码器，再传给 `createSqlBuilder()`。内置日期时间编解码使用 Temporal 类型。

## 连接池、事务和游标

```ts
import { connectFromNet, PgPool } from "@asla/pg";

await using pool = new PgPool({
  maxConnections: 4,
  create: () =>
    connectFromNet({
      hostname: "127.0.0.1",
      port: 5432,
      user: "postgres",
      database: "postgres",
    }),
});

await using tx = pool.begin("READ COMMITTED");
await tx.query("UPDATE jobs SET status = 'ready' WHERE status = 'queued'").execute();
await tx.commit();
```

- 池级查询由池管理连接。如果通过 `pool.borrow()` 独占借用，使用 `using conn = await pool.borrow()` 或在完成后调用 `conn.release()`。
- 使用 `begin()` 开启持续事务。支持 `savePoint()`、`rollbackTo()`、`commit()` 和 `rollback()`；`await using` 会尝试回滚未结束的事务。不要用一次简单查询开启事务、再用另一次查询结束它。
- 通过 `await using cursor = conn.open(statement)` 打开游标。用 `cursor.read(n)` 分批读取或用 `for await (const row of cursor.eachRow(n))` 逐行处理。游标读完自动释放；提前退出时关闭游标，且不要并行读取或在读取期间关闭。
