# 连接与连接池

## 独立连接

`connectFromNet()` 打开 TCP 连接，完成认证后返回 `PgConnection`。使用 `await using` 或显式 `close()` 关闭；`destroy()` 用于立即终止连接。

TCP 连接默认不协商加密。需要 TLS 时，设置 `encryption: [{ mode: "TLS" }]`。TLS 协商失败不会回退到明文；自定义 CA 通过对应条目的 `ca` 传入 PEM 内容，而不是文件路径。

已有 Node.js 双工流或 Deno TCP 连接时，可用 `PgConnection.connect(source, options)`。若要求 TLS，由 `upgradeTLS` 回调负责升级传输和验证证书。

## 连接池

池按需调用 `create` 获取新建且已认证的连接。直接使用池执行查询时，不需要手动归还连接；独占借用时用 `using` 或 `release()` 归还。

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

await pool.query("SELECT 1").execute();

{
  using borrowed = await pool.borrow();
  await borrowed.query("SELECT 1").execute();
}
```

`maxConnections` 限制已连接与连接中的总数，默认 3。`idleTimeout` 以毫秒计，默认 0（不回收）。`defaultMaxPipeline` 大于 1 时允许普通池级查询复用忙碌连接；独占借用不参与流水线。关闭池前，应结束占用连接的事务或游标并归还借用连接。
