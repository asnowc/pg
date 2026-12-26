import { expect, test, vi } from "vitest";
import { createHarness } from "./utils/pg_pool_mock.ts";
import { MockPgMessageDataStream } from "@test/utils/mock_data_stream.ts";

test("pipeline 查询仅在 idle 后进入 free，借用连接不与其共享", async () => {
  const { pool, connections } = createHarness({ maxConnections: 1, defaultMaxPipeline: 2 });
  await pool.prepareConnection(1);
  const first = pool.query("SELECT 1").rowCount();
  const second = pool.query("SELECT 2").rowCount();
  const borrowing = pool.borrow();
  expect(pool.queueLength, "队列应只有 borrow()").toBe(1);

  const { session, stream } = connections[0];
  expect(session.pendingQueyNumber, "Session 中的待处理查询数应为 2").toBe(2);

  stream.mockCompletedQuery(); // 模拟第一个查询完成
  await first;
  expect(session.pendingQueyNumber, "ReadForQuery 前 Session 中的待处理查询数应为 2").toBe(2);
  expect(pool.queueLength, "borrow() 的请求应仍在队列中").toBe(1);
  stream.mockReadyForQuery();

  expect(session.pendingQueyNumber).toBe(1);
  expect(pool.queueLength, "borrow() 的请求应仍在队列中").toBe(1);

  stream.mockCompletedQuery(true);
  await expect(second).resolves.toBe(0);

  expect(pool.queueLength).toBe(0);
  await borrowing.then((c) => c.release());
});

test("冷启动排队的 pipeline 设置上限", async () => {
  const { pool, connections } = createHarness({ maxConnections: 2 });
  const maxPipeline = 2;
  const queries = Array.from({ length: 5 }, () => pool.query("SELECT 1", { maxPipeline }).rowCount());

  expect(pool.totalCount + pool.connectingCount, "触发连接创建，并受 maxConnections 限制").toBe(2);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(connections).toHaveLength(2);
  const list = connections.map(({ session, stream }) => {
    const count = session.pendingQueyNumber;
    mockCompletedQuery(stream, count);
    return count;
  });
  expect(list.reduce((acc, cur) => acc + cur, 0)).toBe(5);
  await Promise.all(queries);
  expect(pool.pipelineIdleCount).toBe(2);
});
test("pipeline 应能正确调度连接", async () => {
  const { pool, connections } = createHarness({ maxConnections: 2 });
  await pool.prepareConnection(2);
  const maxPipeline = 2;
  const queries = Array.from({ length: 5 }, () => pool.query("SELECT 1", { maxPipeline }).rowCount());
  const list = connections.map(({ session, stream }) => session.pendingQueyNumber);
  expect(list, "每个连接的待处理查询数应为 2").toEqual([3, 2]);
});
function mockCompletedQuery(stream: MockPgMessageDataStream, number: number) {
  for (let i = 0; i < number; i++) stream.mockCompletedQuery(true);
}
