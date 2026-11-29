import { expect, vi } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";

test("提交事务持久化修改并归还连接", async ({ pool }) => {
  await pool.query("CREATE TEMP TABLE transaction_commit_test (value integer)");
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));

  await using transaction = pool.begin("SERIALIZABLE");
  expect(transaction.mode).toBe("SERIALIZABLE");
  const isolation = await transaction
    .query<{ level: string }>(sql`SELECT current_setting('transaction_isolation') AS level`)
    .rows();
  expect(isolation).toEqual([{ level: "serializable" }]);
  await transaction.query("INSERT INTO transaction_commit_test VALUES (1)");
  await transaction.commit();

  expect(transaction.released).toBe(true);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
  expect(await pool.query<{ value: number }>(sql`SELECT value FROM transaction_commit_test`).rows()).toEqual([
    { value: 1 },
  ]);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});

test("回滚事务撤销修改并归还连接", async ({ pool }) => {
  await pool.query("CREATE TEMP TABLE transaction_rollback_test (value integer)");
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));

  await using transaction = pool.begin();
  await transaction.query("INSERT INTO transaction_rollback_test VALUES (1)");
  await transaction.rollback();

  expect(transaction.released).toBe(true);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
  expect(await pool.query<{ value: number }>(sql`SELECT value FROM transaction_rollback_test`).rows()).toEqual([]);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});

test("离开作用域时自动回滚未提交的事务", async ({ pool }) => {
  await pool.query("CREATE TEMP TABLE transaction_dispose_test (value integer)");
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));

  {
    await using transaction = pool.begin();
    await transaction.query("INSERT INTO transaction_dispose_test VALUES (1)");
  }

  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
  expect(await pool.query<{ value: number }>(sql`SELECT value FROM transaction_dispose_test`).rows()).toEqual([]);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});

test("查询失败后回滚到保存点并继续提交", async ({ pool }) => {
  await pool.query("CREATE TEMP TABLE transaction_savepoint_test (value integer)");
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));

  await using transaction = pool.begin();
  await transaction.query("INSERT INTO transaction_savepoint_test VALUES (1)");
  await transaction.savePoint("before_error");
  await transaction.query("INSERT INTO transaction_savepoint_test VALUES (2)");
  await expect(transaction.query("SELECT 1 / 0")).rejects.toThrow();
  await transaction.rollbackTo("before_error");
  await transaction.query("INSERT INTO transaction_savepoint_test VALUES (3)");
  await transaction.commit();

  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
  expect(
    await pool.query<{ value: number }>(sql`SELECT value FROM transaction_savepoint_test ORDER BY value`).rows(),
  ).toEqual([{ value: 1 }, { value: 3 }]);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});

test("无效保存点名称不会终止事务", async ({ pool }) => {
  await using transaction = pool.begin();

  await expect(transaction.savePoint("safe; ROLLBACK")).rejects.toThrow("Invalid savepoint name");
  await expect(transaction.rollbackTo("bad-name")).rejects.toThrow("Invalid savepoint name");
  await transaction.savePoint("valid_name");
  await transaction.rollback();

  expect(transaction.released).toBe(true);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});

test("连接尚未取得时提交不会重新标记为未释放", async ({ pool }) => {
  await using transaction = pool.begin("REPEATABLE READ");
  const committing = transaction.commit();

  expect(transaction.released).toBe(true);
  await committing;
  expect(transaction.released).toBe(true);
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
  expect(pool.totalCount).toBe(1);
  await expect(pool.query<{ value: number }>(sql`SELECT 1 AS value`).firstRow()).resolves.toEqual({ value: 1 });
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});
