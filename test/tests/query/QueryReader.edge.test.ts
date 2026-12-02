import { expect } from "vitest";
import { test } from "@test/fixtures/db_connect.ts";
import { QueryReader } from "@asla/pg";

test("非 TypedSqlStatement 不支持 results 和 firstRow", async ({ conn }) => {
  const reader = conn.query("SELECT 1 AS value") as QueryReader<any>;

  await expect(reader.results()).rejects.toThrow("this method requires TypedSqlStatement");
  await expect(reader.firstRow()).rejects.toThrow("this method requires TypedSqlStatement");
});
