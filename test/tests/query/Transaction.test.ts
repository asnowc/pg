import { expect } from "vitest";
import { ConnQueryOperation } from "@/class/QueryOperation.ts";
import {
  createConn,
  createPublicTestTable,
  getPublicTestTableById,
  insetPublicTable,
  sql,
  test,
} from "@test/fixtures/db_connect.ts";

test("提交事务持久化修改并释放连接", async ({ conn }) => {
  await createPublicTestTable(conn);
  await using observer = await createConn();

  await using transaction = conn.begin("SERIALIZABLE");
  expect(transaction.mode).toBe("SERIALIZABLE");
  await expect(conn).sessionInTransaction("SERIALIZABLE");
  const id = await transaction.query<any>(insetPublicTable(["1"])).firstRow();
  await expect(getPublicTestTableById(observer, id!.id)).resolves.toBeNull();
  await transaction.commit();
  expect(transaction.released).toBe(true);
  await conn.query("SELECT 1");
  await expect(conn).not.sessionInTransaction();
  await expect(getPublicTestTableById(observer, id!.id)).resolves.toEqual({ id: id!.id, c: "1" });
});

test("回滚事务撤销修改并释放连接", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE transaction_rollback_test (value integer)");

  await using transaction = conn.begin("READ COMMITTED");
  await transaction.query("INSERT INTO transaction_rollback_test VALUES (1)");
  await expect(conn).sessionInTransaction();
  await transaction.rollback();

  expect(transaction.released).toBe(true);
  await expect(conn.query(`SELECT value FROM transaction_rollback_test`).rowCount()).resolves.toBe(0);
});

test("离开作用域时自动回滚未提交的事务", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE transaction_dispose_test (value integer)");

  {
    await using transaction = conn.begin("READ COMMITTED");
    await transaction.query("INSERT INTO transaction_dispose_test VALUES (1)");
  }

  await expect(conn.query(`SELECT value FROM transaction_dispose_test`).rowCount()).resolves.toBe(0);
});

test("查询失败后回滚到保存点并继续提交", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE transaction_savepoint_test (value integer)");

  await using transaction = conn.begin("READ COMMITTED");
  await transaction.query("INSERT INTO transaction_savepoint_test VALUES (1)");
  await transaction.savePoint("before_error");
  await transaction.query("INSERT INTO transaction_savepoint_test VALUES (2)");
  await expect(transaction.query("SELECT 1 / 0")).rejects.toThrow();
  await transaction.rollbackTo("before_error");
  await expect(conn).sessionInTransaction();
  await transaction.query("INSERT INTO transaction_savepoint_test VALUES (3)");
  await transaction.commit();

  await expect(conn.query(`SELECT value FROM transaction_savepoint_test ORDER BY value`).rowCount()).resolves.toBe(2);
});

test("无效保存点名称不会终止事务", async ({ conn }) => {
  await using transaction = conn.begin("READ COMMITTED");

  await expect(transaction.savePoint("safe; ROLLBACK")).rejects.toThrow("Invalid savepoint name");
  await expect(transaction.rollbackTo("bad-name")).rejects.toThrow("Invalid savepoint name");
  await transaction.savePoint("valid_name");
  await transaction.rollback();

  expect(transaction.released).toBe(true);
  await expect(conn.query(`SELECT 1 AS value`).rowCount()).resolves.toBe(1);
});

test("事务期间独占连接，结束后连接可再次使用", async ({ conn }) => {
  await using transaction = conn.begin("REPEATABLE READ");
  await transaction.query("SELECT 1");
  await expect(conn).sessionInTransaction();
  await expect(expect(conn).not.sessionInTransaction()).rejects.toThrow("not to be");
  await expect(conn.query("SELECT 1").info()).rejects.toThrow("Session is locked");
  await transaction.commit();
  expect(transaction.released).toBe(true);
  await expect(conn.query(`SELECT 1 AS value`).rowCount()).resolves.toBe(1);
});

test("独立连接检查事务状态不会中断正在使用的游标", async ({ conn }) => {
  await using transaction = conn.begin("READ COMMITTED");
  {
    await using cursor = transaction.open<{ value: number }>(sql`SELECT generate_series(1, 2) AS value`);
    await expect(cursor.readRows(1)).resolves.toEqual([{ value: 1 }]);
    await expect(conn).sessionInTransaction();
    await expect(cursor.readRows(1)).resolves.toEqual([{ value: 2 }]);
  }
  await transaction.rollback();
});
