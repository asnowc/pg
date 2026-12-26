import { expect } from "vitest";
import { createConn, sql, test } from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError } from "@internal/error.ts";

test("事务期间独占连接，结束后连接可再次使用", async ({ conn }) => {
  await using t = conn.begin("REPEATABLE READ");
  await t.query("SELECT 1").execute();
  await expect(conn.query("SELECT 1").info()).rejects.toThrow(
    new HandleUnavailableError("Connection is in use by a transaction, cursor, or simple query"),
  );
  await t.commit();
  await expect(conn.query(`SELECT 1`).rowCount()).resolves.toBe(1);
});

test("游标打开期间独占连接，结束后连接可再次使用", async ({ conn }) => {
  await using cursor = conn.open(sql`SELECT 1`);
  await expect(conn.query("SELECT 1").rowCount()).rejects.toThrow(
    new HandleUnavailableError("Connection is in use by a transaction, cursor, or simple query"),
  );
  await Array.fromAsync(cursor.eachRow(1));
  await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
});
test("queryMultiple() 结束后，如果事务处于非空闲状态，连接应被销毁", async ({ conn }) => {
  await expect(conn.queryMultiple("BEGIN").execute()).rejects.toThrow(); // 导致下一个查询出现非预期状态
  expect(conn.closed).toBe(true);
  {
    await using conn = await createConn();
    await expect(conn.queryMultiple("BEGIN;SELECT 1/0").execute()).rejects.toThrow();
    expect(conn.closed).toBe(true);
  }
});
test("queryMultiple() parse 失败，可以继续使用连接", async ({ conn }) => {
  await expect(conn.queryMultiple("BEGIN;SELEC").execute()).rejects.toThrow();
  await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
});
