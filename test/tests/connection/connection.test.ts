import { expect } from "vitest";
import { sql, test } from "@test/fixtures/db_connect.ts";
import { HandleUnavailableError } from "@/internal/error.ts";

test("事务期间独占连接，结束后连接可再次使用", async ({ conn }) => {
  await using t = conn.begin("REPEATABLE READ");
  await t.query("SELECT 1");
  await expect(conn.query("SELECT 1").info()).rejects.toThrow(new HandleUnavailableError("Session is locked"));
  await t.commit();
  await expect(conn.query(`SELECT 1`).rowCount()).resolves.toBe(1);
});

test("游标打开期间独占连接，结束后连接可再次使用", async ({ conn }) => {
  await using cursor = conn.open(sql`SELECT 1`);
  await expect(conn.query("SELECT 1").rowCount()).rejects.toThrow(new HandleUnavailableError("Session is locked"));
  await Array.fromAsync(cursor.eachRow(1));
  await expect(conn.query("SELECT 1").rowCount()).resolves.toBe(1);
});
