import { describe, expect } from "vitest";
import {
  createConn,
  createPublicTestTable,
  getPublicTestTableById,
  insertTestTable,
  sql,
  test,
} from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError, SessionDestroyedError } from "@/internal/error.ts";
import { getRejectError } from "@test/utils/error.ts";
import { getTransactionIsolation } from "@test/utils/query.ts";
import { PgDatabaseError } from "@/error.ts";

test("提交事务持久化修改并释放连接", async ({ conn }) => {
  await createPublicTestTable(conn);
  await using observer = await createConn();

  await using t = conn.begin("SERIALIZABLE");
  expect(t.mode).toBe("SERIALIZABLE");
  await expect(getTransactionIsolation(t)).resolves.toBe("SERIALIZABLE");
  const record = await insertTestTable(t, "1");
  await expect(getPublicTestTableById(observer, record)).resolves.toBeNull();
  await t.commit();
  await conn.query("SELECT 1").execute();
  await expect(conn).not.sessionInTransaction();
  await expect(getPublicTestTableById(observer, record)).resolves.toBe("1");
});

test("回滚事务撤销修改并释放连接", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)").execute();

  await using t = conn.begin("READ COMMITTED");
  await t.query("INSERT INTO t VALUES (1)").execute();
  await t.rollback();
  await expect(conn.query(`SELECT value FROM t`).rowCount()).resolves.toBe(0);
});

test("离开作用域时自动回滚未提交的事务", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)").execute();

  {
    await using t = conn.begin("READ COMMITTED");
    await t.query("INSERT INTO t VALUES (1)").execute();
  }

  await expect(conn.query(`SELECT value FROM t`).rowCount()).resolves.toBe(0);
});

test("查询失败后回滚到保存点并继续提交", async ({ conn }) => {
  await createPublicTestTable(conn);

  await using t = conn.begin("READ COMMITTED");
  const record1 = await insertTestTable(t, "1");
  await t.savePoint("before_error");
  await insertTestTable(t, "2");
  await expect(t.query("SELECT 1 / 0").execute()).rejects.toThrow();
  await t.rollbackTo("before_error");
  const record3 = await insertTestTable(t, "3");
  await t.commit();

  await expect(getPublicTestTableById(conn, record1)).resolves.toBe("1");
  await expect(getPublicTestTableById(conn, record3)).resolves.toBe("3");
});
describe("事务查询时发生异常", () => {
  test("查询发生语句异常后可继续查询", async ({ conn }) => {
    await createPublicTestTable(conn);
    let id1: number | undefined;
    {
      await using t = conn.begin("READ COMMITTED");
      id1 = await insertTestTable(t, "1");
      await expect(t.query("SELECT 1 / 0").execute()).rejects.toThrow();

      await expect(t.query("SELECT 1").execute(), "事务发生异常，后续所有查询都会失败").rejects.toThrow();
    }

    await expect(getPublicTestTableById(conn, id1)).resolves.toBe(null);
  });
  test("Symbol.asyncDisposable() 不会抛出由其他方法触发的异常", async ({ conn }) => {
    await createPublicTestTable(conn);
    const exec = async () => {
      await using t = conn.begin("READ COMMITTED");
      await insertTestTable(t, "1");

      await expect(t.query("SELECT 1 / 0").execute()).rejects.toThrow();
    };
    await expect(exec(), "查询失败后，Symbol.asyncDisposable() 不应抛出异常").resolves.toBeUndefined();

    await expect(conn).not.sessionInTransaction();
  });
  test("并行查询发生异常", async ({ conn }) => {
    await createPublicTestTable(conn);
    let id1: number | undefined, id2: number | undefined;

    await using t = conn.begin("READ COMMITTED");
    const [insertA, insertB, query, insertC] = await Promise.allSettled([
      insertTestTable(t, "a").then((id) => (id1 = id)),
      insertTestTable(t, "b").then((id) => (id2 = id)),
      t.query("SELECT 1 / 0").execute(), // errored
      insertTestTable(t, "c"),
    ]);
    expect(query.status).toBe("rejected");
    expect(insertC.status).toBe("rejected");
    await expect(t.commit()).rejects.toThrow();

    await expect(conn).not.sessionInTransaction();
    await expect(getPublicTestTableById(conn, id1!)).resolves.toBe(null);
    await expect(getPublicTestTableById(conn, id2!)).resolves.toBe(null);
  });

  test("并行查询带 commit() 发生异常", async ({ conn }) => {
    await createPublicTestTable(conn);
    let id1: number | undefined, id2: number | undefined;

    await using t = conn.begin("READ COMMITTED");
    const [insert1, insert2, query, insert3, commit] = await Promise.allSettled([
      insertTestTable(t, "a").then((id) => (id1 = id)),
      insertTestTable(t, "b").then((id) => (id2 = id)),
      t.query("SELECT 1 / 0").execute(), // errored
      insertTestTable(t, "c"),
      t.commit(),
    ]);
    expect(query.status).toBe("rejected");
    expect(insert3.status).toBe("rejected");
    expect(commit.status).toBe("rejected");

    await expect(conn).not.sessionInTransaction();
    await expect(getPublicTestTableById(conn, id1!)).resolves.toBe(null);
    await expect(getPublicTestTableById(conn, id2!)).resolves.toBe(null);
  });
});

test("在事务中执行游标查询", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t (value integer)").execute();
  {
    await using t = conn.begin("READ COMMITTED");
    await using cursor = t.open(sql`INSERT INTO t(value) SELECT generate_series(1, 2) AS value RETURNING *`);

    await expect(t.query("SELECT 1").execute(), "锁定的事务，尝试查询应抛出异常").rejects.toThrow(
      HandleUnavailableError,
    );

    await expect(Array.fromAsync(cursor.eachRow(1))).resolves.toEqual([{ value: 1 }, { value: 2 }]);

    await expect(t.query("SELECT * FROM t").rowCount(), "游标关闭后，可继续事务查询").resolves.toBe(2);
    await expect(conn).sessionInTransaction();

    await t.commit();
  }
  await expect(conn).not.sessionInTransaction();
  await expect(conn.query("SELECT * FROM t").rowCount()).resolves.toBe(2);
});

test("事务并行查询", async ({ conn }) => {
  await createPublicTestTable(conn);
  await using t = conn.begin("READ COMMITTED");

  const [r1, r2] = await Promise.all([insertTestTable(t, "a"), insertTestTable(t, "b"), t.commit()]);
  await expect(conn).not.sessionInTransaction();

  await using conn2 = await createConn();
  await expect(getPublicTestTableById(conn2, r1)).resolves.toBe("a");
  await expect(getPublicTestTableById(conn2, r2)).resolves.toBe("b");
});

describe("edge cases for transactions", () => {
  test("parse 失败", async ({ conn }) => {
    const exec = async () => {
      await using t = conn.begin("READ COMMITTED");
      await t.query("SELECTEEE").execute();
    };
    await expect(exec()).rejects.toThrow(PgDatabaseError);
    await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
    await expect(conn).not.sessionInTransaction();
  });
  test("不执行任何操作", async ({ conn }) => {
    {
      await using t = conn.begin("READ COMMITTED");
      await t.commit();
      await expect(conn).not.sessionInTransaction();
    }

    {
      await using t = conn.begin("READ COMMITTED");
    }
    await expect(conn).not.sessionInTransaction();
  });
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
  });

  test("如果连接被销毁，Symbol.asyncDispose 不应抛出异常", async ({}) => {
    const exec = async (read: boolean) => {
      const conn = await createConn();
      await using t = conn.begin("READ COMMITTED");
      conn.destroy();
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (read) await expect(t.query("SELECT 1").execute()).rejects.toThrow();
    };

    await expect(exec(true)).rejects.toThrow();
    await expect(exec(false)).rejects.toThrow();
  });
  test("事务关闭中， Symbol.asyncDispose 应等待事务关闭", async ({ conn }) => {
    await conn.query("CREATE TEMP TABLE t (value integer)").execute();
    {
      await using t = conn.begin("READ COMMITTED");
      await t.query("INSERT INTO t (value) VALUES (1)").execute();
      t.commit(); // 跳过 await
    }
    await expect(conn.query(`SELECT * FROM t`).rowCount()).resolves.toBe(1);
  });
});
