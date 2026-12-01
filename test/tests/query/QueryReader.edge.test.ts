import { expect } from "vitest";
import { test } from "@test/fixtures/db_connect.ts";
import { PgDatabaseError, QueryReader } from "@asla/pg";

test("非 TypedSqlStatement 不支持 results 和 firstRow", async ({ conn }) => {
  const reader = conn.query("SELECT 1 AS value") as QueryReader<any>;

  await expect(reader.results()).rejects.toThrow("this method requires TypedSqlStatement");
  await expect(reader.firstRow()).rejects.toThrow("this method requires TypedSqlStatement");
});

test("查询错误时，Error 对象携带正确的调用堆栈", async ({ conn }) => {
  const error: PgDatabaseError = await conn
    .query("SELECT 1/0")
    .rowCount()
    .then(expectReject, (e) => e);
  expect(error.stack, "stack 应被重写，能正确展示调用栈").include("throwRewrittenError");
});
function expectReject() {
  throw new Error("Expected query to fail");
}
