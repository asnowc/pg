import { expect } from "vitest";
import {
  createConn,
  createPublicTestTable,
  getPublicTestTableById,
  insetPublicTable,
  sql,
  test,
} from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError } from "@/internal/error.ts";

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
