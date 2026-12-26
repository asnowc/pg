# 事务

使用连接或连接池的 `begin(mode)` 开启事务。此方法立即返回事务对象；通过该对象查询，让所有操作在同一条连接上执行。支持 `READ COMMITTED`、`READ UNCOMMITTED`、`REPEATABLE READ` 和 `SERIALIZABLE`。

```ts
await using tx = conn.begin("READ COMMITTED");
await tx.query("CREATE TEMP TABLE work_item (id int4) ON COMMIT DROP").execute();
await tx.query(sql`INSERT INTO work_item (id) VALUES (${42})`).execute();
await tx.commit();
```

调用 `commit()` 提交，或调用 `rollback()` 放弃整个事务。离开 `await using` 作用域时，尚未结束的事务会尝试回滚。

若要在同一事务内撤销部分操作，可用 `savePoint("checkpoint")` 和 `rollbackTo("checkpoint")`。保存点名由 ASCII 字母、下划线和数字组成，不能以数字开头。遇到 PostgreSQL 查询错误后，使用保存点恢复或回滚整个事务，不要直接继续提交失败的事务。
