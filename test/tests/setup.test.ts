import {
  createPublicTestTable,
  getPublicTestTableById,
  insetPublicTable,
  insertTestTable,
  sql,
  test,
} from "@test/fixtures/db_connect.ts";
import { connectFromNet, NodeDuplex, PgDatabaseError, PgPool } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";
import { PUBLIC_DB_CONNECT_INFO } from "@test/utils/db.ts";
import { describe, expect } from "vitest";
import { Duplex } from "node:stream";

test("PgPool 使用示例", async () => {
  const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);
  const connectInfo = PUBLIC_DB_CONNECT_INFO;

  await using dbPool = new PgPool({
    create: () => connectFromNet(connectInfo),
    maxConnections: 4,
  });

  const rows = await dbPool.query(sql`SELECT 1 AS value`).rows();
  expect(rows).toEqual([{ value: 1 }]);
});

test("PgConnection 使用示例", async () => {
  const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);
  const connectInfo = PUBLIC_DB_CONNECT_INFO;

  await using conn = await connectFromNet(connectInfo);
  const rows = await conn.query(sql`SELECT 1 AS value`).rows();
  expect(rows).toEqual([{ value: 1 }]);
});

test("独立语句查询", async ({ conn }) => {
  //适用与互不干扰的查询场景，语句执行失败，不会影响其他语句的执行
  await conn.query("CREATE TEMP TABLE t(c VARCHAR)").execute();

  await conn.query("INSERT INTO t(c) VALUES ('s1')").execute(); // ok
  await expect(conn.query("SELECT 1/0").rowCount()).rejects.toThrow(PgDatabaseError); // error
  await conn.query("INSERT INTO t(c) VALUES ('s2')").execute(); // ok

  await expect(conn.query("SELECT * FROM t WHERE c = 's1'").rowCount()).resolves.toBe(1);
  await expect(conn.query("SELECT * FROM t WHERE c = 's2'").rowCount()).resolves.toBe(1);
});
test("独立语句流水线查询", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE t(c VARCHAR)").execute();
  //下面会触发流水线查询, 语句执行失败不会影响其他语句的执行
  await Promise.all([
    conn.query("INSERT INTO t(c) VALUES ('p1')").execute(), // ok
    expect(conn.query("SELECT 1/0").execute()).rejects.toThrow(), // error
    conn.query("INSERT INTO t(c) VALUES ('p2')").execute(), // ok
  ]);
  await expect(conn.query("SELECT * FROM  t WHERE c = 'p1'").rowCount()).resolves.toBe(1);
  await expect(conn.query("SELECT * FROM t WHERE c = 'p2'").rowCount()).resolves.toBe(1);
});

describe("事务查询", () => {
  test("begin() 事务查询", async ({ conn }) => {
    await createPublicTestTable(conn);
    {
      await using t = conn.begin("READ COMMITTED");

      // 不依赖结果，直接通过流水线查询
      const [r1, r2] = await Promise.all([insertTestTable(t, "p1"), insertTestTable(t, "p2"), t.commit()]);
      await expect(getPublicTestTableById(conn, r1)).resolves.toBe("p1");
      await expect(getPublicTestTableById(conn, r2)).resolves.toBe("p2");
    }
  });
  test("queryMultiple() 事务查询", async ({ conn }) => {
    await createPublicTestTable(conn);
    {
      // 多语句查询也可以
      const [, b, c] = await conn
        .queryMultiple(
          sql.multiple(`
          BEGIN;
          ${insetPublicTable(["p1"])};
          ${insetPublicTable(["p2"])};
          COMMIT;
        `),
        )
        .all();
      await expect(getPublicTestTableById(conn, b[0].id)).resolves.toBe("p1");
      await expect(getPublicTestTableById(conn, c[0].id)).resolves.toBe("p2");
    }
  });
  test("事务中流水线语句执行出错", async ({ conn }) => {
    // 当事务中流水线执行语句出错时，会跳过后续语句.
    // 下面的两个实例中，是等价的，最后释放连接前会自动发送 ROLLBACK 语句以恢复连接

    await conn.query("CREATE TEMP TABLE t(c VARCHAR)").execute();

    await using t = conn.begin("READ COMMITTED");

    const [a1, a2, a3, a4] = await Promise.allSettled([
      t.query("INSERT INTO t(c) VALUES ('p1')").execute(),
      t.query("SELECT 1/0").execute(), // error
      t.query("INSERT INTO t(c) VALUES ('p2')").execute(), // 跳过
      t.commit(), // 跳过
    ]);
  });
  test("事务流水线恢复异常", async ({ conn }) => {
    await conn.query("CREATE TEMP TABLE t(c VARCHAR)").execute();
    await using t = conn.begin("READ COMMITTED");

    await Promise.allSettled([
      t.query("INSERT INTO t(c) VALUES ('p1')").execute(),
      t.query("SAVEPOINT P1").execute(),
      t.query("SELECT 1/0").execute(), // error
      t.query("INSERT INTO t(c) VALUES ('p2')").execute(), // 跳过
    ]);
    await Promise.all([t.query("ROLLBACK TO SAVEPOINT P1").execute(), t.commit()]);
    await expect(conn.query("SELECT * FROM t WHERE c = 'p1'").rowCount()).resolves.toBe(1);
  });
  test("依赖语句结果的事务查询", async ({ conn }) => {
    await conn.query("CREATE TEMP TABLE u(id INT)").execute();
    await using t = conn.begin("READ COMMITTED");
    const count = await t.query("SELECT * FROM u WHERE id= 1").rowCount();

    if (count) await t.query("SELECT 2").execute();
    else await t.query("SELECT 3").execute();

    await Promise.all([t.query("SELECT 4").execute(), t.commit()]);
  });
});

test("NodeDuplex 应是 Duplex 的子集", function () {
  type TextType<T extends NodeDuplex> = never;
  type NodeDuplexType = TextType<Duplex>;
});
