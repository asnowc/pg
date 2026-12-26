import { expect, onTestFinished, test, vi } from "vitest";
import { createHarness } from "./utils/pg_pool_mock.ts";

test("惰性建连", async () => {
  const { pool, create } = createHarness();
  expect(pool.connectingCount + pool.totalCount).toBe(0);
  using connection = await pool.borrow();
  expect(create).toHaveBeenCalledTimes(1);
});

test("连接池数量到上限后排队", async () => {
  const { pool, create } = createHarness({ maxConnections: 2 });
  const [c1, c2] = await Promise.all([pool.borrow(), pool.borrow()]);
  expect(pool.totalCount).toBe(2);

  const waiting = pool.borrow();
  expect(pool.connectingCount).toBe(0);

  c1.release();
  c2.release();
  await waiting.then((c) => c.release());
  expect(create).toHaveBeenCalledTimes(2);
});

test("空闲连接超时时自动回收", async () => {
  const { pool } = createHarness({ maxConnections: 2, idleTimeout: 10 });
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  await pool.prepareConnection(2);
  using second = await pool.borrow();

  expect(pool.totalCount).toBe(2);
  expect(pool.idleCount).toBe(1);

  await vi.advanceTimersByTimeAsync(30);
  expect(pool.totalCount).toBe(1);
  expect(pool.idleCount).toBe(0);
});
test("借用连接释放后进入空闲队列，重复释放不改变计数", async () => {
  const { pool } = createHarness();
  const connection = await pool.borrow();
  expect(pool.totalCount).toBe(1);
  expect(pool.idleCount).toBe(0);

  connection.release();
  expect(pool.idleCount).toBe(1);
  connection.release();
  expect(pool.idleCount).toBe(1);

  await pool.close();
});
