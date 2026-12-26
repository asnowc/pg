# @asla/pg

## 0.3.0

### Minor Changes

- de7ea06: `0.3.0` 移除抽象查询接口及其 PostgreSQL 适配实现。旧连接、查询、连接池、事务和游标 API 不再可用。请按下表迁移到原生 PostgreSQL 协议 API。

  | 旧 API                                                        | 原生 API                                                                                                                  |
  | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
  | `createDbConnection(options)` / `connectFromNodeTCP(options)` | 使用 `connectFromNet(options)` 自动选择 Node.js 或 Deno TCP；已有传输时使用 `PgConnection.connect(source, options)`。     |
  | `DbConnection`、`DbQuery`、`DbQueryBase`                      | 使用 `PgConnection` 及其 `query()`、`queryMultiple()`、`begin()`、`open()` 方法。                                         |
  | `PgDbQueryPool`、`DbQueryPool`                                | 使用 `new PgPool({ create })`；`create` 每次返回一条新建且已认证的 `PgConnection`。                                       |
  | `DbPoolConnection`                                            | 通过 `pool.borrow()` 独占借用连接，并用 `using` 或 `release()` 归还。                                                     |
  | `DbPoolTransaction` / 旧事务接口                              | 使用 `connection.begin(mode)` 或 `pool.begin(mode)`；提交或回滚后事务句柄失效。                                           |
  | `DbCursor` / 旧游标接口                                       | 使用 `connection.open(queryable)`；用 `read()`、`readRows()` 或 `eachRow()` 消费，并在提前停止时调用 `close()`。          |
  | 旧 query/cursor 的 SQL 字符串与结果类型映射                   | 用 `@asla/pg/sql` 的 `createSqlBuilder()` 创建参数化 `QueryableStatement`；纯 SQL 仍可传给 `query()` 执行或读取完成信息。 |
  | `DbManage`                                                    | 用具备管理权限的 `PgConnection` 执行管理语句。数据库名等标识符不是 SQL 参数，需按 PostgreSQL 规则正确引用。               |
  | `execSqlFile(path, client)`                                   | 用 Node.js `readFile(path, "utf8")` 或 Deno `Deno.readTextFile(path)` 读取，再调用 `queryMultiple(sqlText).execute()`。   |

  原生查询读取器是惰性的：调用 `query()` 不会立即发送请求；调用 `execute()`、读取结果或开始迭代时才执行。单条扩展查询可通过 SQL builder 提供参数绑定和列解码；`queryMultiple()` 使用简单查询协议，不支持绑定参数。通过 `await using` 管理连接、池和事务，通过 `await using` 管理游标；池借出的连接使用同步 `using` 或显式 `release()`。

  迁移示例：

  ```ts
  import { connectFromNet, PgPool } from "@asla/pg";
  import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";

  const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

  await using connection = await connectFromNet({
    hostname: "127.0.0.1",
    port: 5432,
    user: "postgres",
    database: "app",
  });

  const rows = await connection.query(sql`SELECT id, name FROM users WHERE id = ${42}`).rows();

  await using pool = new PgPool({
    create: () =>
      connectFromNet({
        hostname: "127.0.0.1",
        port: 5432,
        user: "postgres",
        database: "app",
      }),
  });
  await pool.query(sql`SELECT id FROM users`).execute();
  ```

  旧的 `DbManage` 和 `execSqlFile` 辅助函数也一并移除。COPY 类型仍是预留声明，原生连接尚未实现 COPY 操作；异步通知回调也尚未接入。
