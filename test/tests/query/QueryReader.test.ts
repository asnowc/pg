import { expect, expectTypeOf, vi } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { PgDatabaseError, QueryReader } from "@asla/pg";

test("then() 查询成功时调用 resolve", async ({ conn }) => {
  const resolve = vi.fn();
  const reject = vi.fn();
  await expect(conn.query(`SELECT 1`).then(resolve, reject)).resolves.toBeUndefined();
  expect(resolve).toHaveBeenCalledOnce();
  expect(reject).not.toHaveBeenCalled();
});
test("then() 查询失败时调用 reject", async ({ conn }) => {
  const resolve = vi.fn();
  const reject = vi.fn();
  await expect(conn.query(`SELECT 1/0`).then(resolve, reject)).resolves.toBeUndefined();
  expect(resolve).not.toHaveBeenCalled();
  expect(reject).toHaveBeenCalledOnce();
});
test("可直接 await ", async ({ conn }) => {
  await conn.query(`CREATE TEMP TABLE t(t1 VARCHAR)`);
  await expect(conn.query(`INSERT INTO t (t1) VALUES ('test')`).rowCount()).resolves.toBe(1);
  try {
    await conn.query(`SELECT 1/0`);
    expect.fail("Expected query to throw");
  } catch (error) {}
});

test("rows() 返回所有行", async ({ conn }) => {
  const result = await conn.query<{ value: number }>(sql`SELECT 3 AS value`).rows();
  expect(result).toEqual([{ value: 3 }]);
  expectTypeOf(result).toEqualTypeOf<Array<{ value: number }>>();
  await expect(conn.query(sql`SELECT 1 AS value WHERE false`).rows()).resolves.toEqual([]);
});
test("firstRow() 返回首行", async ({ conn }) => {
  const result = await conn.query<{ value: number }>(sql`SELECT 3 AS value`).firstRow();
  expect(result).toEqual({ value: 3 });
  expectTypeOf(result).toEqualTypeOf<{ value: number } | null>();

  await expect(conn.query(sql`SELECT 1 AS value WHERE false`).firstRow()).resolves.toBeNull();
  await expect(conn.query(sql`SELECT generate_series(1, 4) AS value`).firstRow()).resolves.toEqual({ value: 1 });
});
test("rowCount() 返回 CommandComplete 中的行数", async ({ conn }) => {
  await expect(conn.query("SELECT generate_series(1, 4)").rowCount()).resolves.toBe(4);
  await expect(conn.query("SELECT 1 AS value WHERE false").rowCount()).resolves.toBe(0);
  await expect(conn.query("CREATE TEMP TABLE t(t1 VARCHAR)").rowCount()).resolves.toBe(0);
});
test("results() 返回行、字段和完成信息", async ({ conn }) => {
  const result = await conn.query<{ value: number; label: string }>(sql`SELECT 7 AS value, 'seven' AS label`).results();

  expect(result.rows).toEqual([{ value: 7, label: "seven" }]);
  expect(result.rowCount).toBe(1);
  expect(result.notices).toEqual([]);
  expect(result.fields).toMatchObject([
    expect.objectContaining({ index: 0, name: "value" }),
    expect.objectContaining({ index: 1, name: "label" }),
  ]);
});

test("getMap() 使用指定字段构建映射", async ({ conn }) => {
  const rows = await conn
    .query<{ id: number; value: string }>(sql`SELECT * FROM (VALUES (1, 'one'), (2, 'two')) AS values(id, value)`)
    .map("id");
  expect(rows).toEqual(
    new Map([
      [1, { id: 1, value: "one" }],
      [2, { id: 2, value: "two" }],
    ]),
  );
});

test("异步迭代逐行返回数据并返回完成信息", async ({ conn }) => {
  const iterator = conn.query<{ value: number }>(sql`SELECT generate_series(1, 2) AS value`)[Symbol.asyncIterator]();
  await expect(iterator.next()).resolves.toEqual({ done: false, value: { value: 1 } });
  await expect(iterator.next()).resolves.toEqual({ done: false, value: { value: 2 } });
  await expect(iterator.next()).resolves.toMatchObject({ done: true, value: { rowCount: 2, notices: [] } });

  const list = await Array.fromAsync(conn.query<{ value: number }>(sql`SELECT generate_series(1, 2) AS value`));
  expect(list).toEqual([{ value: 1 }, { value: 2 }]);
});

test("QueryReader 只能消费一次", async ({ conn }) => {
  const q1 = conn.query(`SELECT 1`);

  const r1 = q1.rowCount();
  const r2 = q1.rowCount();
  r2.catch(() => {});
  await expect(r1).resolves.toBe(1);
  await expect(r2).rejects.toThrow(new HandleUnavailableError("QueryReader has already been consumed"));

  const q2 = conn.query(`SELECT 1/0`);
  const r3 = q2.rowCount();
  const r4 = q2.rowCount();
  r4.catch(() => {});
  await expect(r3).rejects.toThrow(PgDatabaseError);
  await expect(r4).rejects.toThrow(new HandleUnavailableError("QueryReader has already been consumed"));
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

test("非 TypedSqlStatement 不支持 results 和 firstRow", async ({ conn }) => {
  const reader = conn.query("SELECT 1 AS value") as QueryReader<any>;

  await expect(reader.results()).rejects.toThrow("this method requires TypedSqlStatement");
  await expect(reader.firstRow()).rejects.toThrow("this method requires TypedSqlStatement");
});

test("查询错误时，应抛出 DatabaseError", async ({ conn }) => {
  await expect(conn.query("SELECT 1/0").rowCount()).rejects.toThrow(PgDatabaseError);
});
test("查询错误时，Error 对象携带正确的调用堆栈", async ({ conn }) => {
  const error: PgDatabaseError = await conn
    .query("SELECT 1/0")
    .rowCount()
    .then(expectReject, (e) => e);
  expect(error.stack, "stack 应被重写，能正确展示调用栈").include("throwRewrittenError");
});
function expectReject() {
  throw new Error("Expected query to fail");
}
