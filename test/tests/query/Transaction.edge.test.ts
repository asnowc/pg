import { expect } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError, SessionDestroyedError } from "@/internal/error.ts";
import { getRejectError } from "@test/utils/error.ts";

test("无效保存点名称不会终止事务", async ({ conn }) => {
  await using t = conn.begin("READ COMMITTED");

  await expect(t.savePoint("safe; ROLLBACK")).rejects.toThrow("Invalid save point name");
  await expect(t.rollbackTo("bad-name")).rejects.toThrow("Invalid save point name");
  await expect(conn).sessionInTransaction();
  await t.rollback();
  await expect(conn.query(`SELECT 1 AS value`).rowCount()).resolves.toBe(1);
});

test("释放事务失败时，应销毁连接并抛出错误", async ({ conn }) => {
  const t = conn.begin("READ COMMITTED");
  const cursor = t.open(sql`SELECT 1`);
  await expect(t[Symbol.asyncDispose]()).rejects.toThrow(HandleUnavailableError);
  expect(conn.closed, "连接应已关闭").toBe(true);
  const error = await getRejectError(cursor.read(1));
  expect(error, "应包含调用栈信息").stackIncludeFile(import.meta.filename);
  expect(error.cause, "链接被销毁").instanceof(SessionDestroyedError);
});

test("如果连接被销毁，Symbol.asyncDispose 不应抛出异常", async ({ conn }) => {
  const t = conn.begin("READ COMMITTED");
  conn.destroy();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const error = await getRejectError(t.query("SELECT 1").then());
  expect(error).toBeInstanceOf(Error);
  expect(error.cause).toBeInstanceOf(SessionDestroyedError);

  await expect(t[Symbol.asyncDispose](), "asyncDispose() 应不抛出异常").resolves.toBeUndefined();
});
test("事务关闭中， Symbol.asyncDispose 应等待事务关闭", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)");
  {
    await using t = conn.begin("READ COMMITTED");
    await t.query("INSERT INTO t (value) VALUES (1)");
    t.commit(); // 跳过 await
  }
  await expect(conn.query(`SELECT * FROM t`).rowCount()).resolves.toBe(1);
});
test("立即释放事务", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)");
  const t = conn.begin("READ COMMITTED");
  await t.rollback();
  await expect(conn).not.sessionInTransaction();
});
