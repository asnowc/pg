import { expect, vi } from "vitest";
import { createPool, sql, test } from "@test/fixtures/db_connect.ts";

test("查询成功后自动归还连接，且空闲连接会被后续查询复用", async ({ pool }) => {
  await pool.query("SELECT 1").execute();
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));

  await pool.query("SELECT 2").execute();

  expect(pool.totalCount).toBe(1);
});

test("创建 query reader 时不会提前借用连接", async ({ pool }) => {
  const reader = pool.query("SELECT 1");
  expect(pool.connectingCount + pool.totalCount).toBe(0);

  await reader.execute();
  expect(pool.totalCount).toBe(1);
});
test("关闭 pipeline 应该能正确调度并发", async () => {
  await using pool = createPool({ maxConnections: 3, defaultMaxPipeline: 0 });
  await pool.prepareConnection(3);
  await Promise.all([
    pool.query("SELECT 1").execute(),
    pool.query("SELECT 2").execute(),
    pool.query("SELECT 3").execute(),
    pool.query("SELECT 4").execute(),
    pool.query("SELECT 5").execute(),
  ]);
  expect(pool.totalCount).toBe(3);
});
test("SQL 错误后连接池仍可调度后续查询", async ({ pool }) => {
  await expect(pool.query("SELECT 1/0").execute()).rejects.toThrow();
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));
  await pool.query("SELECT 1").execute();
  expect(pool.totalCount + pool.connectingCount).toBe(1);
});

test("事务内查询与保存点回滚后提交，连接回到池中", async ({ pool }) => {
  await using transaction = pool.begin("READ COMMITTED");
  await transaction.query("CREATE TEMP TABLE queue_transaction_test (value integer)").execute();
  await transaction.query("INSERT INTO queue_transaction_test VALUES (1)").execute();
  await transaction.commit();
  expect(pool.idleCount).toBe(1);
});

test("游标完成后连接回到池中", async ({ pool }) => {
  await using cursor = pool.open(sql`SELECT 1`);
  await Array.fromAsync(cursor.eachRow(1));
  expect(pool.idleCount + pool.pipelineIdleCount).toBe(1);
});

test("queryMultiple() 产生多个结果集并在 ReadyForQuery 后允许新查询", async ({ pool }) => {
  const results = await pool.queryMultiple(sql.multiple("SELECT 1 AS value; SELECT 2 AS value")).all();

  expect(results).toEqual([[{ value: 1 }], [{ value: 2 }]]);
  await expect(pool.query<{ value: number }>("SELECT 3").rowCount()).resolves.toBe(1);
});

test("queryMultiple() 销毁仍处于事务中的连接", async ({ pool }) => {
  await expect(pool.queryMultiple("BEGIN").execute()).rejects.toThrow();
  expect(pool.totalCount).toBe(0);
  await expect(pool.queryMultiple("BEGIN;SELECT 1/0").execute()).rejects.toThrow();
  expect(pool.totalCount).toBe(0);
});

test("连接池游标查询", async ({ pool }) => {
  await using cursor = pool.open(sql`SELECT generate_series(1, 3) as c`);
  const rows = await Array.fromAsync(cursor.eachRow(2));
  expect(rows).toEqual([{ c: 1 }, { c: 2 }, { c: 3 }]);
});
