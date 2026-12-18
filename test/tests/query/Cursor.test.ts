import { expect } from "vitest";
import { createConn, sql, test } from "@test/fixtures/db_connect.ts";
import { PgDatabaseError, type CursorReadResult } from "@asla/pg";
import { getRejectError } from "@test/utils/error.ts";
import { describe } from "node:test";
import { HandleUnavailableError } from "@/internal/error.ts";

test("按批 read() 并在完成后归还连接", async ({ conn }) => {
  const cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);
  let result: CursorReadResult<any>;

  result = await cursor.read(1);
  expect(result).toMatchObject({
    rows: [{ value: 1 }],
    hasMore: true,
  } satisfies Partial<CursorReadResult<any>>);
  expect(cursor.rowsRead).toBe(1);
  expect(cursor.closed).toBe(false);

  result = await cursor.read(4);
  expect(result).toMatchObject({
    rows: [{ value: 2 }, { value: 3 }],
    hasMore: false,
  } satisfies Partial<CursorReadResult<any>>);
  expect(cursor.rowsRead).toBe(3);
  expect(cursor.closed).toBe(true);

  result = await cursor.read(1);
  expect(result, "游标关闭后再调用 read() 返回空行").toMatchObject({
    rows: [],
    hasMore: false,
  } satisfies Partial<CursorReadResult<any>>);
});
test("按批 readRows() 并在完成后归还连接", async ({ conn }) => {
  const cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);

  await expect(cursor.readRows(1)).resolves.toEqual([{ value: 1 }]);
  expect(cursor.rowsRead).toBe(1);
  await expect(cursor.readRows(2)).resolves.toEqual([{ value: 2 }, { value: 3 }]);
  expect(cursor.rowsRead).toBe(3);
  await expect(cursor.readRows(1), "游标关闭后再调用 readRows() 会返回空数组").resolves.toEqual([]);
});
test("并行 read() 应抛出异常", async ({ conn }) => {
  const cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);
  const r1 = cursor.readRows(1);
  const r2 = cursor.read(2);
  await Promise.all([
    expect(r1).resolves.toEqual([{ value: 1 }]),
    expect(r2).rejects.toThrow("Cursor session is not available"),
  ]);
  expect(cursor.closed).toBe(false);
  const error = await getRejectError(r2);
  expect(error, "异常应包含正确的堆栈信息").stackIncludeFile(import.meta.filename);
});
test("显式关闭游标会归还连接且重复关闭安全", async ({ conn }) => {
  const cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);

  await expect(cursor.readRows(1)).resolves.toEqual([{ value: 1 }]);
  const closePromise = cursor.close();
  expect(cursor.closed, "关闭后closed 立即改为 true").toBe(true);
  await closePromise;
  expect(cursor.closed).toBe(true);
  await expect(cursor.close(), "游标可被重复关闭").resolves.toBeUndefined();

  await expect(conn.query(`SELECT 4`).rowCount()).resolves.toBe(1);
});
test("异步迭代完整读取", async ({ pool }) => {
  const cursor = await pool.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);

  await expect(Array.fromAsync(cursor.eachRow(1))).resolves.toEqual([{ value: 1 }, { value: 2 }, { value: 3 }]);
  expect(cursor.rowsRead).toBe(3);
  expect(cursor.closed).toBe(true);
});
test("异步迭代提前退出会关闭游标", async ({ conn }) => {
  const cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 4) AS value`);

  for await (const row of cursor.eachRow(1)) {
    expect(row).toEqual({ value: 1 });
    break;
  }
  expect(cursor.rowsRead).toBe(1);
  expect(cursor.closed).toBe(true);
  await expect(cursor.read(6)).resolves.toMatchObject({ hasMore: false, rows: [] });
  await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
});
test("打开后立即关闭", async ({ conn }) => {
  const cursor = conn.open<[["value", number]]>(sql`SELECT 1`);
  await cursor.close();
  expect(cursor.closed).toBe(true);
  await expect(conn.query(`SELECT 1`).rowCount()).resolves.toBe(1);
});
test("Symbol.asyncDispose() 关闭游标", async ({ conn }) => {
  {
    await using cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);
    await cursor.readRows(1);
  }
  await expect(conn.query(`SELECT 1`).rowCount()).resolves.toBe(1);
});

describe("edge cases for Cursor", function () {
  test("parse 失败", async ({ conn }) => {
    const exec = async () => {
      await using cursor = conn.open(sql`SELECTEEE`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await cursor.readRows(10);
    };
    await expect(exec()).rejects.toThrow(PgDatabaseError);
    await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
  });
  test("Symbol.asyncDispose() 游标关闭失败会抛出异常", async ({ conn }) => {
    const exec = async () => {
      await using cursor = conn.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);
      await cursor.readRows(1);
      conn.destroy();
    };
    await expect(exec()).rejects.toThrow();
  });

  test("游标非致命异常不会导连接关闭", async ({ conn }) => {
    const cursor = conn.open(sql`SELECT * FROM missing_pool_open_table`);
    await expect(cursor.readRows(1)).rejects.toThrow();
    await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
  });
  test("无效的读取行数", async ({ pool }) => {
    await using cursor = await pool.open<[["value", number]]>(sql`SELECT generate_series(1, 3) AS value`);
    await expect(cursor.read(0)).rejects.toThrow();
    await expect(cursor.read(-1)).rejects.toThrow();
    await expect(cursor.read(1.5)).rejects.toThrow();
    await expect(cursor.read(0x80000000)).rejects.toThrow();
    await expect(cursor.read(1)).resolves.toMatchObject({ hasMore: true, rows: [{ value: 1 }] });
  });

  test("如果连接被销毁，Symbol.asyncDispose 不应抛出异常", async ({}) => {
    const exec = async (read: boolean) => {
      const conn = await createConn();
      await using cursor = conn.open(sql`SELECT generate_series(1, 3) AS value`);
      conn.destroy();
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (read) await expect(cursor.read(1)).rejects.toThrow();
    };

    await expect(exec(true), "read() 处理了异常，Symbol.asyncDispose 不应抛出异常").resolves.toBeUndefined();
    await expect(exec(false), "异常由 Symbol.asyncDispose 触发，应该抛出异常").rejects.toThrow();
  });
  test("游标发生异常后，再次读取应抛出异常", async ({ conn }) => {
    const cursor = conn.open(sql`SELECT 1/0`);
    await expect(cursor.readRows(1)).rejects.toThrow();
    await expect(cursor.readRows(1)).rejects.toThrow();
  });
  test("迭代器和 read() 不能同时调用", async ({ conn }) => {
    const cursor = conn.open(sql`SELECT generate_series(1, 3) AS value`);
    const iter = cursor.eachRow(1);
    await iter.next();
    await expect(cursor.readRows(1)).rejects.toThrow(HandleUnavailableError);
  });
  test("read() 不能并行调用", async ({ conn }) => {
    const cursor = conn.open(sql`SELECT generate_series(1, 3) AS value`);
    await Promise.all([
      expect(cursor.readRows(1)).resolves.toHaveLength(1),
      expect(cursor.readRows(1)).rejects.toThrow(HandleUnavailableError),
    ]);
  });
  test("锁定的游标尝试关闭会销毁连接", async ({ conn }) => {
    const cursor = conn.open(sql`SELECT generate_series(1, 3) AS value`);
    const iter = cursor.eachRow(1);
    await iter.next();
    await expect(cursor.close()).rejects.toThrow();
    expect(conn.closed).toBe(true);
  });
});
