# 游标

用 `open(statement)` 对单条带列解码器的语句分批取数。游标会占用连接，直至读完或关闭；同一游标不能并行读取，也不要在读取尚未结束时关闭。

```ts
const statement = sql.create<[["id", number]]>("SELECT generate_series(1, 10000) AS id");
await using cursor = conn.open(statement);
for await (const { id } of cursor.eachRow(250)) {
  console.log(id);
}
```

- `eachRow(n)`：每次取一批，逐行产出。
- `readRows(n)`：返回下一批行。
- `read(n)`：返回下一批行、字段和 `hasMore` 等信息。

批大小必须是 1 到 2147483647 的整数。读完时会自动释放游标；提前停止时使用 `await using` 或显式调用 `close()`。在事务中使用游标时，先结束游标，再提交或回滚事务。
