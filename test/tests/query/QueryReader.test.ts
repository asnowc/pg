import { expect, assertType } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError } from "@internal/error.ts";
import { PgDatabaseError, type QueryReader } from "@asla/pg";
import { getRejectError } from "@test/utils/error.ts";

test("execute() 查询成功时不返回结果", async ({ conn }) => {
  await expect(conn.query("SELECT 1").execute()).resolves.toBeUndefined();
});
test("execute() 查询失败时拒绝 Promise，连接仍可用", async ({ conn }) => {
  await expect(conn.query("SELECT 1/0").execute()).rejects.toThrow(PgDatabaseError);
  await expect(conn.query("SELECT 1").rowCount(), "query 识别后可以继续查询").resolves.toBe(1);
});
test("execute() 语句解析失败后连接仍可用", async ({ conn }) => {
  await expect(conn.query(`SE`).execute()).rejects.toThrow(PgDatabaseError);
  await expect(conn.query("SELECT 1").rowCount(), "query 识别后可以继续查询").resolves.toBe(1);
});
test("execute() 可以执行不返回行的语句", async ({ conn }) => {
  await conn.query(`CREATE TEMP TABLE t(t1 VARCHAR)`).execute();
  await expect(conn.query(`INSERT INTO t (t1) VALUES ('test')`).rowCount()).resolves.toBe(1);
});

test("rows() 返回所有行", async ({ conn }) => {
  const statement = sql<[["value", number]]>`SELECT 3 AS value`;
  const result = await conn.query(statement).rows();
  expect(result).toEqual([{ value: 3 }]);
  assertType<{ value: number }[]>(result);
  await expect(conn.query(sql`SELECT 1 AS value WHERE false`).rows()).resolves.toEqual([]);
});
test("firstRow() 返回首行", async ({ conn }) => {
  const result = await conn.query<[["value", number]]>(sql`SELECT 3 AS value`).firstRow();
  expect(result).toEqual({ value: 3 });
  assertType<{ value: number } | null>(result);

  await expect(conn.query(sql`SELECT 1 AS value WHERE false`).firstRow()).resolves.toBeNull();
  await expect(conn.query(sql`SELECT generate_series(1, 4) AS value`).firstRow()).resolves.toEqual({ value: 1 });
});
test("rowCount() 返回 CommandComplete 中的行数", async ({ conn }) => {
  const count = await conn.query("SELECT generate_series(1, 4)").rowCount();
  assertType<number>(count);
  expect(count).toBe(4);
  await expect(conn.query("SELECT 1 AS value WHERE false").rowCount()).resolves.toBe(0);
  await expect(conn.query("CREATE TEMP TABLE t(t1 VARCHAR)").rowCount()).resolves.toBe(0);
});
test("results() 返回行、字段和完成信息", async ({ conn }) => {
  const result = await conn
    .query<[["value", number], ["label", string]]>(sql`SELECT 7 AS value, 'seven' AS label`)
    .results();

  expect(result.rows).toEqual([{ value: 7, label: "seven" }]);
  expect(result.rowCount).toBe(1);
  expect(result.notices).toEqual([]);
  expect(result.fields).toMatchObject([
    expect.objectContaining({ index: 0, name: "value" }),
    expect.objectContaining({ index: 1, name: "label" }),
  ]);
});

test("reduce() 使用指定字段构建映射", async ({ conn }) => {
  const rows = await conn
    .query<[["id", number], ["value", string]]>(sql`SELECT * FROM (VALUES (1, 'one'), (2, 'two')) AS values(id, value)`)
    .reduce((acc, item) => {
      acc.set(item["id"], item);
      return acc;
    }, new Map<number, { id: number; value: string }>());
  assertType<Map<number, { id: number; value: string }>>(rows);
  expect(rows).toEqual(
    new Map([
      [1, { id: 1, value: "one" }],
      [2, { id: 2, value: "two" }],
    ]),
  );
});

test("异步迭代逐行返回数据并返回完成信息", async ({ conn }) => {
  const iterator = conn.query<[["value", number]]>(sql`SELECT generate_series(1, 2) AS value`)[Symbol.asyncIterator]();
  await expect(iterator.next()).resolves.toEqual({ done: false, value: { value: 1 } });
  await expect(iterator.next()).resolves.toEqual({ done: false, value: { value: 2 } });
  await expect(iterator.next()).resolves.toMatchObject({ done: true, value: { rowCount: 2, notices: [] } });

  const list = await Array.fromAsync(conn.query<[["value", number]]>(sql`SELECT generate_series(1, 2) AS value`));
  assertType<{ value: number }[]>(list);
  expect(list).toEqual([{ value: 1 }, { value: 2 }]);
});

test("QueryReader 只能消费一次", async ({ conn }) => {
  const q1 = conn.query(`SELECT 1`);

  const r1 = q1.rowCount();
  const r2 = q1.rowCount();
  r2.catch(() => {});
  await expect(r1).resolves.toBe(1);
  await expect(r2).rejects.toThrow(HandleUnavailableError);

  const q2 = conn.query(`SELECT 1/0`);
  const r3 = q2.rowCount();
  const r4 = q2.rowCount();
  r4.catch(() => {});
  await expect(r3).rejects.toThrow(PgDatabaseError);
  await expect(r4).rejects.toThrow(HandleUnavailableError);
});

test("执行两条查询", async ({ conn }) => {
  const result1 = await conn.query(sql`SELECT 1 AS value`).firstRow();
  const result2 = await conn.query(sql`SELECT 2 AS value`).firstRow();
  expect(result1).toEqual({ value: 1 });
  expect(result2).toEqual({ value: 2 });
});
test("执行孤立的流水线查询", async ({ conn }) => {
  const results = await Promise.all([
    conn.query(sql`SELECT 1 AS value`).firstRow(),
    conn.query(sql`SELECT 2 AS value`).firstRow(),
    conn.query(sql`SELECT 3 AS value`).firstRow(),
  ]);
  expect(results[0]).toEqual({ value: 1 });
  expect(results[1]).toEqual({ value: 2 });
  expect(results[2]).toEqual({ value: 3 });
});

test("查询错误时，应抛出 DatabaseError", async ({ conn }) => {
  const error = await getRejectError(conn.query("SELECT 1/0").execute());
  expect(error, "应为 PgDatabaseError 实例").toBeInstanceOf(PgDatabaseError);
  expect(error).stackIncludeFile(import.meta.filename);
});

test("非 QueryableStatement 不支持 results 和 firstRow", async ({ conn }) => {
  const reader = conn.query("SELECT 1 AS value") as QueryReader<any>;

  await expect(reader.results()).rejects.toThrow("Reading result rows requires a QueryableStatement");
  await expect(reader.firstRow()).rejects.toThrow("Reading result rows requires a QueryableStatement");
});
