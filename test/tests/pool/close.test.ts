import { expect, test, vi } from "vitest";
import { createHarness, createMockConnection } from "./utils/pg_pool_mock.ts";
import { Duplex } from "node:stream";
import { DuplexBufferStream } from "@internal/DuplexBufferStream.ts";
import { PgSession } from "@/protocol.ts";
import { createPgConnection } from "@/class/PgConnection.ts";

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
  await expect(pool.query("SELECT 1").execute()).rejects.toThrow("Pool is closed");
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
  const { pool, connections } = createHarness({ maxConnections: 1 });

  const first = await pool.borrow();
  const waiting = pool.borrow();
  expect(pool.queueLength).toBe(1);

  const closing = pool.close();
  first.release();
  const second = await waiting;
  expect(pool.queueLength).toBe(0);
  expect(pool.idleCount).toBe(0);
  expect(pool.closed).toBe(false);

  second.release();
  await closing;
  expect(pool.totalCount + pool.connectingCount).toBe(0);
  expect(connections.length, "从始至终只创建过1个连接").toBe(1);
});

test("建连过程中关闭，成功建连后仍完成已有借用再关闭", async () => {
  const { pool, resolveCreate } = createHarness({ pauseCreate: true });
  const borrowing = pool.borrow();
  const closing = pool.close();
  expect(pool.connectingCount).toBe(1);

  const { conn, stream, session } = createMockConnection(97);
  resolveCreate(conn);
  const connection = await borrowing;
  expect(pool.closed).toBe(false);
  connection.release();
  expect(session.ended, "release 后应立即关闭写入").toBe(true);
  await closing;
  expect(pool.closed).toBe(true);
  expect(pool.totalCount + pool.connectingCount).toBe(0);
});

test("关闭期间建连失败会拒绝借用请求并完成关闭", async () => {
  const { pool, rejectCreate } = createHarness({ pauseCreate: true });

  const failed = expect(pool.borrow()).rejects.toThrow("Connection failed");
  const closing = pool.close();
  rejectCreate(new Error("Connection failed"));

  await failed;
  await closing;
  expect(pool.connectingCount + pool.totalCount).toBe(0);
  expect(pool.closed).toBe(true);
});

test("一条连接创建失败后，关闭连接池会复用已借出的连接满足排队借用", async () => {
  const { pool, connections, create } = createHarness({ maxConnections: 2, defaultMaxPipeline: 1 });
  const connection = await pool.borrow();

  create.mockRejectedValue(new Error("Connection failed"));
  const c2 = pool.borrow();
  const c3 = pool.borrow();
  const closing = pool.close();

  await vi.waitFor(() => expect(pool.connectingCount).toBe(0));
  connection.release();

  await c2.then((connection) => connection.destroy());
  await expect(c3, "剩余连接断开后，会拒绝剩余的借用请求").rejects.toThrow("Pool is closed");
  await closing;
  expect(connections.length, "从始至终只创建过1个连接").toBe(1);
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
  const { session } = connections[0];
  session.destroy(new Error("Disconnected"));
  expect(pool.totalCount).toBe(0);

  using second = await pool.borrow();
  expect(create, "空闲连接断开后，后续请求会重新建连").toHaveBeenCalledTimes(2);
});

test("destroy 会拒绝等待请求和在途查询，并可重复调用", async () => {
  const { pool, connections } = createHarness({ maxConnections: 2 });
  const connection = await pool.borrow();

  const failedQuery = expect(connection.query("SELECT 1").rowCount()).rejects.toThrow("Query failed");
  const failedBorrow = expect(pool.borrow()).rejects.toThrow("Pool is destroyed");
  const closing = pool.close();
  expect(pool.connectingCount).toBe(1);
  pool.destroy();
  expect(pool.closed).toBe(true);
  pool.destroy();
  await Promise.all([failedQuery, failedBorrow, closing]);
  expect(pool.connectingCount + pool.totalCount, "destroy 后才完成的建连会被关闭，不会重新加入池").toBe(0);
  expect(connections[0].session.closed).toBe(true);
});

test("destroy 后 create promise 失败不会触发重试", async () => {
  const { pool, create, rejectCreate } = createHarness({ pauseCreate: true });
  const borrowing = pool.borrow();
  await new Promise((resolve) => setTimeout(resolve, 0));
  pool.destroy();
  await expect(borrowing).rejects.toThrow("Pool is destroyed");
  rejectCreate(new Error("Late failure"));
  await vi.waitFor(() => expect(pool.connectingCount).toBe(0));
  expect(create).toHaveBeenCalledTimes(1);
});
test("关闭写入后查询失败，但连接仍可正常关闭", async () => {
  const duplex = new Duplex({
    read() {},
    write(_chunk, _encoding, callback) {
      callback();
    },
    allowHalfOpen: true,
  });
  const stream = new DuplexBufferStream(duplex);
  const session = new PgSession({
    stream,
    authResult: { newestMinorVersion: 0, unsupportedOptions: [] },
  });
  const conn = createPgConnection(session);
  const closing = conn.close();
  await expect(conn.query("SELECT 3").rowCount()).rejects.toThrow();
  expect(conn.closed).toBe(false);
  duplex.push(null);
  await expect(closing).resolves.toBeUndefined();
  await expect(conn.query("SELECT 4").rowCount()).rejects.toThrow();
});
