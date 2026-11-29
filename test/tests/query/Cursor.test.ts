import { expect, vi } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";

test("按批读取游标并在完成后归还连接", async ({ pool }) => {
  const cursor = await pool.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);

  expect(pool.totalCount).toBe(1);
  expect(pool.idleCount).toBe(0);
  expect(await cursor.readRows(1)).toEqual([{ value: 1 }]);
  expect(cursor.rowsRead).toBe(1);
  expect(await cursor.readRows(2)).toEqual([{ value: 2 }, { value: 3 }]);
  expect(cursor.rowsRead).toBe(3);
  expect(await cursor.readRows(1)).toEqual([]);
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));
});

test("显式关闭游标会归还连接且重复关闭安全", async ({ pool }) => {
  const cursor = await pool.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);

  expect(await cursor.readRows(1)).toEqual([{ value: 1 }]);
  expect(pool.idleCount).toBe(0);
  await cursor.close();
  await cursor.close();

  await vi.waitFor(() => expect(pool.idleCount).toBe(1));
  await expect(pool.query<{ value: number }>(sql`SELECT 4 AS value`).firstRow()).resolves.toEqual({ value: 4 });
  expect(pool.idleCount).toBe(1);
});
test("异步迭代完整读取", async ({ pool }) => {
  const cursor = await pool.open<{ value: number }>(sql`SELECT generate_series(1, 3) AS value`);

  expect(await Array.fromAsync(cursor.eachRow(1))).toEqual([{ value: 1 }, { value: 2 }, { value: 3 }]);
  expect(cursor.rowsRead).toBe(3);
  await vi.waitFor(() => expect(pool.idleCount).toBe(1));
});
test("异步迭代提前退出会关闭游标并归还连接", async ({ pool }) => {
  const cursor = await pool.open<{ value: number }>(sql`SELECT generate_series(1, 4) AS value`);

  for await (const row of cursor.eachRow(1)) {
    expect(row).toEqual({ value: 1 });
    break;
  }

  expect(pool.idleCount).toBe(1);
  await expect(pool.query("SELECT 1")).resolves.toBeUndefined();
});

test("打开游标失败后归还连接并可继续查询", async ({ pool }) => {
  const cursor = pool.open(sql`SELECT * FROM missing_pool_open_table`);
  await expect(cursor.readRows(1)).rejects.toThrow();

  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
  await expect(pool.query<{ value: number }>(sql`SELECT 1 AS value`).firstRow()).resolves.toEqual({ value: 1 });
  await vi.waitFor(() => expect(pool.idleCount).toBe(pool.totalCount));
});
