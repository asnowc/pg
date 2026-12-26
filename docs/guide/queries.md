# 查询

## 单语句查询

用 `conn.query()` 执行一条 SQL。传入字符串只会得到完成信息读取器；要读取结果行，请传入带列解码器的语句。模板的普通插值会单独绑定，不拼入 SQL 文本。

```ts
await conn.query("SELECT 1").execute(); // 执行并丢弃结果

const id = 42;
const row = await conn.query(sql<[["id", number]]>`SELECT ${id}::int4 AS id`).row();
```

## 多语句查询

`queryMultiple()` 接收一批可信 SQL（也可以只有一条）。传字符串时用 `execute()` 忽略所有结果；需要解码结果时，用 `sql.multiple()` 包装。它不支持参数绑定；不要把外部输入拼入这些语句。

```ts
const batch = sql.multiple("SELECT 1 AS value; SELECT 2 AS value");
const results = await conn.queryMultiple(batch).allResults();
// results 按 SQL 语句顺序包含各结果集及完成信息。
```

批次结束时连接必须恢复空闲。要在多次 API 调用之间保留事务，请使用[事务对象](./transaction.md)。

## 查询读取器

构造读取器不会立即提交 SQL。调用终结操作或开始迭代时才执行，同一个读取器不能再次消费。需要第二次执行时，重新调用 `query()` 或 `queryMultiple()`。

| 想要的结果                 | 读取方法                                                                   |
| -------------------------- | -------------------------------------------------------------------------- |
| 执行但不保留结果           | `execute()`                                                                |
| 单条语句的完成信息         | `info()` 或 `rowCount()`                                                   |
| 恰好一行                   | `row()`；零行或多行都会失败                                                |
| 至多取第一行               | `firstRow()`；没有行时返回 `null`                                          |
| 单条语句的全部行           | `rows()`；也可用 `results()` 同时读取字段和完成信息                        |
| 批次的全部或最后一个结果集 | `all()` / `last()` 取行，`allResults()` / `lastResults()` 同时保留完成信息 |

普通读取器的 `rows()` 和异步迭代会先缓冲全部行。数据量较大时使用[游标](./cursor.md)分批读取。数据库错误可从 `PgDatabaseError.info.code` 取得 SQLSTATE。
