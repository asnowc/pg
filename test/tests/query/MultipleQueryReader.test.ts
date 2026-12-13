import { expect } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";
import { PgDatabaseError } from "@asla/pg";

test("allResults() 按语句顺序返回结果、字段和受影响行数", async ({ conn }) => {
  await conn.query("CREATE TEMP TABLE reader_rows (value int)").execute();
  const result = conn.queryMultiple(
    sql.multiple(`SELECT 1 AS first_value;
     INSERT INTO reader_rows VALUES (2), (3);
     SELECT value AS last_value FROM reader_rows ORDER BY value`),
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
  const reader = conn.queryMultiple(sql.multiple("SELECT 1 AS first_value; SELECT 2 AS last_value"));

  await expect(reader.lastResults()).resolves.toEqual({
    rows: [{ last_value: 2 }],
    rowCount: 1,
    fields: [expect.objectContaining({ name: "last_value", index: 0 })],
    notices: [],
  });
});

test("all() 只返回结果行", async ({ conn }) => {
  const reader = conn.queryMultiple(
    sql.multiple("SELECT 1 AS value; SELECT 0 AS value WHERE false; SELECT 2 AS value"),
  );
  await expect(reader.all()).resolves.toEqual([[{ value: 1 }], [], [{ value: 2 }]]);
});
test("last() 只返回最后一条查询结果行", async ({ conn }) => {
  const reader = conn.queryMultiple(
    sql.multiple("SELECT 1 AS value; SELECT 0 AS value WHERE false; SELECT 2 AS value"),
  );
  await expect(reader.last()).resolves.toEqual([{ value: 2 }]);
});
test("execute() 执行多语句查询但不返回结果", async ({ conn }) => {
  const reader = conn.queryMultiple("SELECT 1; SELECT 2");

  await expect(reader.execute()).resolves.toBeUndefined();
});

test("首次读取尚未完成时不能再次消费读取器", async ({ conn }) => {
  const reader = conn.queryMultiple(sql.multiple("SELECT 1 AS value"));
  const result = reader.all();

  await expect(reader.lastResults()).rejects.toThrow();
  await expect(result).resolves.toEqual([[{ value: 1 }]]);
});

test("allResults() 在部分语句完成后仍传播数据库错误", async ({ conn }) => {
  const reader = conn.queryMultiple(sql.multiple("SELECT 1 AS value; SELECT 1 / 0"));

  await expect(reader.allResults()).rejects.toThrow(PgDatabaseError);
});

test("execute() 返回拒绝的 Promise 并保留数据库错误码", async ({ conn }) => {
  await expect(conn.queryMultiple("SELECT 1 / 0").execute()).rejects.toMatchObject({
    name: "PgDatabaseError",
    info: { code: "22012" },
  });
});
