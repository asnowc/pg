import { expect } from "vitest";
import { createConn, sql, test } from "@test/fixtures/db_connect.ts";
import { CursorReadResult } from "@asla/pg";
import { getRejectError } from "@test/utils/error.ts";

test("按批 read() 并在完成后归还连接", async ({ conn }) => {
  const cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);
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
  const cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);

  await expect(cursor.readRows(1)).resolves.toEqual([{ value: 1 }]);
  expect(cursor.rowsRead).toBe(1);
  await expect(cursor.readRows(2)).resolves.toEqual([{ value: 2 }, { value: 3 }]);
  expect(cursor.rowsRead).toBe(3);
  await expect(cursor.readRows(1), "游标关闭后再调用 readRows() 会返回空数组").resolves.toEqual([]);
});
test("并行 read() 应抛出异常", async ({ conn }) => {
  const cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);
  const r1 = cursor.readRows(1);
  const r2 = cursor.read(2);
  await Promise.all([
    expect(r1).resolves.toEqual([{ value: 1 }]),
    expect(r2).rejects.toThrow("Concurrent read is not allowed"),
  ]);
  expect(cursor.closed).toBe(false);
  const error = await getRejectError(r2);
  expect(error, "异常应包含正确的堆栈信息").stackIncludeFile(import.meta.filename);
});
test("显式关闭游标会归还连接且重复关闭安全", async ({ conn }) => {
  const cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);

  await expect(cursor.readRows(1)).resolves.toEqual([{ value: 1 }]);
  const closePromise = cursor.close();
  expect(cursor.closed, "关闭后closed 立即改为 true").toBe(true);
  await closePromise;
  expect(cursor.closed).toBe(true);
  await expect(cursor.close(), "游标可被重复关闭").resolves.toBeUndefined();

  await expect(conn.query(`SELECT 4`).rowCount()).resolves.toBe(1);
});
test("异步迭代完整读取", async ({ pool }) => {
  const cursor = await pool.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);

  await expect(Array.fromAsync(cursor.eachRow(1))).resolves.toEqual([{ value: 1 }, { value: 2 }, { value: 3 }]);
  expect(cursor.rowsRead).toBe(3);
  expect(cursor.closed).toBe(true);
});
test("异步迭代提前退出不会关闭游标", async ({ conn }) => {
  const cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 4) AS value`);

  for await (const row of cursor.eachRow(1)) {
    expect(row).toEqual({ value: 1 });
    break;
  }
  expect(cursor.rowsRead).toBe(1);
  expect(cursor.closed).toBe(false);
  await expect(cursor.readRows(6)).resolves.toHaveLength(3);
  await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
});
test("游标非致命异常不会导连接关闭", async ({ conn }) => {
  const cursor = conn.open(sql`SELECT * FROM missing_pool_open_table`);
  await expect(cursor.readRows(1)).rejects.toThrow();
  await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
});
test("连接关闭后，游标可以被打开，但是读取会失败", async ({ conn }) => {
  await conn.close();
  const cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);
  await expect(cursor.readRows(1)).rejects.toThrow();
});

test("游标打开期间发生异常时，游标的 Symbol.asyncDispose() 不会抛出异常", async ({ conn }) => {
  {
    await using cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);
    conn.destroy();
    await expect(cursor.close()).rejects.toThrow();
  }
  {
    await using conn = await createConn();
    await using cursor = conn.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);
    await cursor.readRows(1);
    conn.destroy();
  }
});
