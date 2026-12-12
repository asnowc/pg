import { expect, vi } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";
import { PgDatabaseError, type MultipleQueryOptions } from "@asla/pg";
import { HandleUnavailableError } from "@/internal/error.ts";

const decodeRows: MultipleQueryOptions = { getResultDecoder: sql`SELECT 1`.getResultDecoder };

test("allResults() 按语句顺序返回结果、字段和受影响行数", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE reader_rows (value int)");
  const result = conn.queryMultiple(
    `SELECT 1 AS first_value;
     INSERT INTO reader_rows VALUES (2), (3);
     SELECT value AS last_value FROM reader_rows ORDER BY value`,
    decodeRows,
  );

  await expect(result.allResults()).resolves.toEqual([
    {
      rows: [{ first_value: 1 }],
      rowCount: 1,
      fields: [expect.objectContaining({ name: "first_value", index: 0 })],
      notices: [],
    },
    { rows: [], rowCount: 2, fields: [], notices: [] },
    {
      rows: [{ last_value: 2 }, { last_value: 3 }],
      rowCount: 2,
      fields: [expect.objectContaining({ name: "last_value", index: 0 })],
      notices: [],
    },
  ]);
});

test("lastResults() 只返回最后一条语句的完整结果", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1 AS first_value; SELECT 2 AS last_value", decodeRows);

  await expect(reader.lastResults()).resolves.toEqual({
    rows: [{ last_value: 2 }],
    rowCount: 1,
    fields: [expect.objectContaining({ name: "last_value", index: 0 })],
    notices: [],
  });
});

test("all() 只返回结果行", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1 AS value; SELECT 0 AS value WHERE false; SELECT 2 AS value", decodeRows);
  await expect(reader.all()).resolves.toEqual([[{ value: 1 }], [], [{ value: 2 }]]);
});
test("last() 只返回最后一条查询结果行", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1 AS value; SELECT 0 AS value WHERE false; SELECT 2 AS value", decodeRows);
  await expect(reader.last()).resolves.toEqual([{ value: 2 }]);
});
test("可直接 await 读取器，执行查询但不返回结果行", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1; SELECT 2");

  expect(await reader).toBeUndefined();
});

test("首次读取尚未完成时不能再次消费读取器", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1 AS value", decodeRows);
  const result = reader.all();

  expect(() => reader.lastResults()).toThrow(HandleUnavailableError);
  await expect(result).resolves.toEqual([[{ value: 1 }]]);
});

test("在查询结束后仍处于事务中时拒绝", async ({ conn }) => {
  const error = "Transaction not idle after MultipleQueryReader operation";
  await expect(conn.queryMultiple("BEGIN; SELECT 1").lastResults()).rejects.toThrow(error);
  expect(conn.closed, "连接倍销毁").toBe(true);
});
test("在查询结束后仍处于事务失败时拒绝", async ({ conn }) => {
  const error = "Transaction not idle after MultipleQueryReader operation";
  await expect(conn.queryMultiple("BEGIN; SELECT 1/0").lastResults()).rejects.toThrow(PgDatabaseError);
  expect(conn.closed, "连接倍销毁").toBe(true);
});

test("allResults() 在部分语句完成后仍传播数据库错误", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1 AS value; SELECT 1 / 0", decodeRows);

  await expect(reader.allResults()).rejects.toMatchObject({
    name: "PgDatabaseError",
    info: { code: "22012" },
  });
});

test("then() 将数据库错误传给拒绝回调", async ({ conn }) => {
  const onfulfilled = vi.fn();
  const onrejected = vi.fn();

  await conn.queryMultiple("SELECT 1 / 0").then(onfulfilled, onrejected);

  expect(onrejected).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: "PgDatabaseError",
      info: expect.objectContaining({ code: "22012" }),
    }),
  );
  expect(onfulfilled).not.toHaveBeenCalled();
});
