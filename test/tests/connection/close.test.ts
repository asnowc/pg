import { test } from "@test/fixtures/db_connect.ts";
import { expect } from "vitest";

test("主动断开连接", async ({ conn }) => {
  const promise = conn.close();
  expect(conn.ended).toBe(true);
  expect(conn.closed).toBe(false);
  await promise;
  expect(conn.closed).toBe(true);
});
test("重复关闭已关闭的连接会被忽略", async ({ conn }) => {
  await Promise.all([conn.close(), conn.close()]);
  await conn.close();
  expect(conn.closed).toBe(true);
});

test("关闭连接后再执行查询会报错", async ({ conn }) => {
  await Promise.all([
    conn.close(),
    expect(conn.query("SELECT 3").rowCount(), "关闭连接后再执行查询会报错").rejects.toThrow(),
  ]);
  expect(conn.closed).toBe(true);

  await expect(conn.query("SELECT 4").rowCount()).rejects.toThrow();
});

test("重复销毁连接将被忽略，销毁后再执行查询会报错", async ({ conn }) => {
  conn.destroy();
  expect(conn.closed).toBe(true);
  conn.destroy();
  expect(conn.closed).toBe(true);

  await expect(conn.query("SELECT 4").rowCount()).rejects.toThrow();
});

test("查询中销毁连接", async ({ conn }) => {
  const p1 = conn.query("SELECT pg_sleep(1)").rowCount();
  const p2 = conn.query("SELECT 2").rowCount();
  await new Promise((resolve) => setTimeout(resolve, 100));

  const p3 = conn.query("SELECT 3").rowCount();
  const p4 = conn.query("SELECT 4").rowCount();

  Promise.allSettled([p1, p2, p3, p4]); // 防止 unhandled promise rejection
  await new Promise((resolve) => setTimeout(resolve, 0)); // 让 p3 和 p4 进入写入状态
  conn.destroy();

  await expect(p1, "正在执行中的查询在销毁后立即抛出异常").rejects.toThrow();
  await expect(p2, "排队执行的查询在销毁后立即抛出异常").rejects.toThrow();
  await expect(p3, "排队发送的查询在销毁后立即抛出异常").rejects.toThrow();
  await expect(p4, "排队发送的查询在销毁后立即抛出异常").rejects.toThrow();
});
