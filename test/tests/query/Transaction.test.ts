import { expect } from "vitest";
import {
  createConn,
  createPublicTestTable,
  getPublicTestTableById,
  insetPublicTable,
  sql,
  test,
} from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError, SessionDestroyedError } from "@/internal/error.ts";
import { describe } from "node:test";
import { getRejectError } from "@test/utils/error.ts";
import { Cursor } from "@asla/pg";

test("提交事务持久化修改并释放连接", async ({ conn }) => {
  await createPublicTestTable(conn);
  await using observer = await createConn();

  await using t = conn.begin("SERIALIZABLE");
  expect(t.mode).toBe("SERIALIZABLE");
  await expect(conn).sessionInTransaction("SERIALIZABLE");
  const record = await t.query<any>(insetPublicTable(["1"])).firstRow();
  await expect(getPublicTestTableById(observer, record!.id)).resolves.toBeNull();
  await t.commit();
  await conn.query("SELECT 1");
  await expect(conn).not.sessionInTransaction();
  await expect(getPublicTestTableById(observer, record!.id)).resolves.toEqual({ id: record!.id, c: "1" });
});

test("回滚事务撤销修改并释放连接", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)");

  await using t = conn.begin("READ COMMITTED");
  await t.query("INSERT INTO t VALUES (1)");
  await t.rollback();
  await expect(conn.query(`SELECT value FROM t`).rowCount()).resolves.toBe(0);
});

test("离开作用域时自动回滚未提交的事务", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)");

  {
    await using t = conn.begin("READ COMMITTED");
    await t.query("INSERT INTO t VALUES (1)");
  }

  await expect(conn.query(`SELECT value FROM t`).rowCount()).resolves.toBe(0);
});

test("查询失败后回滚到保存点并继续提交", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)");

  await using t = conn.begin("READ COMMITTED");
  await t.query("INSERT INTO t VALUES (1)");
  await t.savePoint("before_error");
  await t.query("INSERT INTO t VALUES (2)");
  await expect(t.query("SELECT 1 / 0")).rejects.toThrow();
  await t.rollbackTo("before_error");
  await expect(conn).sessionInTransaction();
  await t.query("INSERT INTO t VALUES (3)");
  await t.commit();

  await expect(conn.query(`SELECT * FROM t where value = 2`).rowCount()).resolves.toBe(0);
  await expect(conn.query(`SELECT value FROM t`).rowCount()).resolves.toBe(2);
});

test("在事务中执行游标查询", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)");
  {
    await using t = conn.begin("READ COMMITTED");
    await using cursor = t.open(sql`INSERT INTO t(value) SELECT generate_series(1, 2) AS value RETURNING *`);

    await expect(t.query("SELECT 1"), "锁定的事务，尝试查询应抛出异常").rejects.toThrow(HandleUnavailableError);

    await expect(Array.fromAsync(cursor.eachRow(1))).resolves.toEqual([{ value: 1 }, { value: 2 }]);

    await expect(t.query("SELECT * FROM t").rowCount(), "游标关闭后，可继续事务查询").resolves.toBe(2);
    await expect(conn).sessionInTransaction();

    await t.commit();
  }
  await expect(conn).not.sessionInTransaction();
  await expect(conn.query("SELECT * FROM t").rowCount()).resolves.toBe(2);
});

test("不执行任何操作", async ({ conn }) => {
  await using t = conn.begin("READ COMMITTED");
  await t.commit();
  await expect(conn).not.sessionInTransaction();
});

test("事务并发查询", async ({ conn }) => {
  await createPublicTestTable(conn);

  await using t = conn.begin("READ COMMITTED");
  const [r1] = await Promise.all([t.query(insetPublicTable(["a"])).firstRow(), t.commit()]);
  await expect(conn).not.sessionInTransaction();

  await using conn2 = await createConn();
  await expect(getPublicTestTableById(conn2, r1!.id)).resolves.toEqual({ id: r1!.id, c: "a" });
});

describe("edge cases for transactions", () => {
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
});
