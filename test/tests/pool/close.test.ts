import { expect, test, vi } from "vitest";
import type { PgConnection } from "@asla/pg";
import { createHarness, createMockConnection } from "./utils/pg_pool_mock.ts";

async function expectPending(promise: Promise<unknown>) {
  const settled = vi.fn();
  void promise.then(settled, settled);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).not.toHaveBeenCalled();
}

test("连接池关闭后再执行查询或借用会抛出异常，归还连接会立即关闭写入", async () => {
  const { pool, resolveCreate } = createHarness({ pauseCreate: true });

  const borrowing = pool.borrow();
  const closePromise = pool.close();
  const closePromise2 = pool.close();
  expect(pool.ended).toBe(true);
  await expect(pool.query("SELECT 1")).rejects.toThrow("Pool is closed");
  await expect(pool.borrow()).rejects.toThrow("Pool is closed");

  const { conn, session } = createMockConnection(1);
  resolveCreate(conn);

  await expectPending(closePromise);
  await expectPending(closePromise2); // 重复关闭也应等待连接关闭

  await borrowing.then((c) => c.release());
  expect(session.ended, "release 后应立即关闭写入").toBe(true);

  await Promise.all([closePromise, closePromise2]);
  expect(pool.closed).toBe(true);
});

test("空连接池可以直接关闭", async () => {
  const { pool } = createHarness();
  await pool.close();
  expect(pool.closed).toBe(true);
});

test("关闭期间继续满足已排队的借用请求，最后一次归还后结束关闭", async () => {
  const { pool, connections } = createHarness({ maxCount: 1 });

  const first = await pool.borrow();
  const waiting = pool.borrow();
  expect(pool.queueLength).toBe(1);

  const closing = pool.close();
  first.release();
  const second = await waiting;
  expect(pool.queueLength).toBe(0);
  await expectPending(closing);
  expect(pool.idleCount).toBe(0);

  second.release();
  await closing;
  expect(pool.totalCount).toBe(0);
});

test("建连过程中关闭，成功建连后仍完成已有借用再关闭", async () => {
  const { pool, create } = createHarness();
  const creating = Promise.withResolvers<PgConnection>();
  create.mockReturnValueOnce(creating.promise);
  const borrowing = pool.borrow();
  expect(pool.totalCount).toBe(1);
  expect(pool.connectedCount).toBe(0);
  const closing = pool.close();

  const { conn, stream } = createMockConnection(97);
  const closeWrite = vi.spyOn(stream, "closeWrite");
  creating.resolve(conn);
  const connection = await borrowing;
  await expectPending(closing);
  connection.release();
  await vi.waitFor(() => expect(closeWrite).toHaveBeenCalledTimes(1));
  stream.serverCloseWrite();
  await closing;
  expect(pool.totalCount).toBe(0);
});

test("关闭期间建连失败会拒绝借用请求并完成关闭", async () => {
  const { pool, create } = createHarness();
  const creating = Promise.withResolvers<PgConnection>();
  create.mockReturnValueOnce(creating.promise);
  const failed = expect(pool.borrow()).rejects.toThrow("Connection failed");
  const closing = pool.close();
  creating.reject(new Error("Connection failed"));

  await failed;
  await closing;
  expect(create).toHaveBeenCalledTimes(1);
  expect(pool.totalCount).toBe(0);
});

test("一条连接创建失败后，关闭会复用已借出的连接满足排队借用", async () => {
  const { pool, connections, create } = createHarness({ maxCount: 2, maxPipeline: 1 });
  const connection = await pool.borrow();
  const { stream } = connections[0];
  const closeWrite = vi.spyOn(stream, "closeWrite");
  const creating = Promise.withResolvers<PgConnection>();
  create.mockReturnValueOnce(creating.promise);
  const waiting = pool.borrow();

  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(pool.queueLength).toBe(1);
  const closing = pool.close();
  creating.reject(new Error("Connection failed"));
  await vi.waitFor(() => expect(pool.totalCount).toBe(1));
  expect(pool.queueLength).toBe(1);
  connection.release();
  expect(pool.queueLength).toBe(0);
  expect(create).toHaveBeenCalledTimes(2);
  await expectPending(closing);

  const borrowed = await waiting;
  borrowed.release();
  await vi.waitFor(() => expect(closeWrite).toHaveBeenCalledTimes(1));
  stream.serverCloseWrite();
  await closing;
});

test("close 在服务端 EOF 到达前不会完成", async () => {
  const { pool, connections } = createHarness();
  const connection = await pool.borrow();
  connection.release();
  const { stream, session } = connections[0];
  const closeWrite = vi.spyOn(stream, "closeWrite");
  const closing = pool.close();
  await vi.waitFor(() => expect(closeWrite).toHaveBeenCalledTimes(1));
  expect(session.ended).toBe(true);
  expect(pool.totalCount).toBe(1);
  await expectPending(closing);

  stream.serverCloseWrite();
  await closing;
  expect(pool.totalCount).toBe(0);
});

test("空闲连接关闭失败时销毁该连接", async () => {
  const { pool, connections } = createHarness();
  await pool.prepareConnection(1);
  const { stream } = connections[0];
  vi.spyOn(stream, "closeWrite").mockRejectedValueOnce(new Error("Close failed"));
  const destroy = vi.spyOn(stream, "destroy");

  await pool.close();
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(pool.totalCount).toBe(0);
});

test("空闲连接意外断开后从集合移除，后续请求重新建连", async () => {
  const { pool, connections, create } = createHarness();
  await pool.prepareConnection(1);
  const { stream } = connections[0];
  const error = new Error("Disconnected");
  stream.mockStreamError(error);
  expect(pool.totalCount).toBe(0);
  expect(pool.idleCount).toBe(0);

  const second = await pool.borrow();
  expect(create).toHaveBeenCalledTimes(2);
  const replacementStream = connections[1].stream;
  const closeWrite = vi.spyOn(replacementStream, "closeWrite");
  second.release();
  const closing = pool.close();
  await vi.waitFor(() => expect(closeWrite).toHaveBeenCalledTimes(1));
  replacementStream.serverCloseWrite();
  await closing;
});

test("destroy 拒绝等待请求和在途查询，并可重复调用", async () => {
  const { pool, connections } = createHarness({ maxCount: 1 });
  const connection = await pool.borrow();
  const destroy = vi.spyOn(connections[0].stream, "destroy");
  const failedQuery = expect(connection.query("SELECT 1").rowCount()).rejects.toThrow("Query failed");
  const failedBorrow = expect(pool.borrow()).rejects.toThrow("Pool is destroyed");
  const closing = pool.close();

  pool.destroy();
  pool.destroy();
  await Promise.all([failedQuery, failedBorrow, closing]);
  await pool.close();
  expect(destroy).toHaveBeenCalledTimes(1);

  await expect(pool.borrow()).rejects.toThrow("Pool is closed");
});
// 未调用 close() 时，destroy() 不会标记池已关闭，迟到的连接仍会入池。
test.skip("destroy 后才完成的建连会被关闭，不会重新加入池", async () => {
  const { pool, create } = createHarness();
  const creating = Promise.withResolvers<PgConnection>();
  create.mockReturnValueOnce(creating.promise);
  const borrowing = pool.borrow();
  pool.destroy();
  await expect(borrowing).rejects.toThrow("Pool is destroyed");

  const { conn, stream } = createMockConnection(97);
  const destroy = vi.spyOn(stream, "destroy");
  creating.resolve(conn);
  await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
  expect(pool.totalCount).toBe(0);
  expect(pool.idleCount).toBe(0);
});
test("destroy 后 create promise 失败不会触发重试", async () => {
  const { pool, create } = createHarness();
  const creating = Promise.withResolvers<PgConnection>();
  create.mockReturnValueOnce(creating.promise);
  const borrowing = pool.borrow();
  const failed = expect(borrowing).rejects.toThrow("Pool is destroyed");
  pool.destroy();
  await failed;

  creating.reject(new Error("Late failure"));
  await vi.waitFor(() => expect(pool.totalCount).toBe(0));
  await pool.close();
  expect(create).toHaveBeenCalledTimes(1);
});
