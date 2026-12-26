import { expect, test } from "vitest";
import { PgOid } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";
import { NoDecoderError, NoEncoderError } from "@internal/error.ts";

const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

test("普通参数保留占位符并按参数顺序绑定", () => {
  const statement = sql`SELECT ${42}::int, ${"name: a'-\""}::text, ${null}`;

  expect(statement.toTemplate()).toBe("SELECT $1::int, $2::text, $3");
  expect(statement.toSql()).toBe(`SELECT 42::int, 'name: a''-"'::text, NULL`);
  expect(statement.preparedStatement.args).toEqual([42, "name: a'-\"", null]);
});

test("raw 不参与参数绑定", () => {
  const statement = sql`SELECT ${sql.raw("CURRENT_TIMESTAMP")}`;
  expect(statement.toTemplate()).toBe("SELECT CURRENT_TIMESTAMP AS value, $1 AS nullable");
  expect(statement.toSql()).toBe("SELECT CURRENT_TIMESTAMP AS value, NULL AS nullable");
  expect(statement.preparedStatement.args).toBe(undefined);
});

test("toString 返回 SQL 且缺少参数编码器时抛出错误", () => {
  const statement = sql`SELECT ${true}`;
  expect(statement.toString()).toBe("SELECT true");

  expect(() => sql`SELECT ${{}}`).toThrow(NoEncoderError);
});

test("getDecoder 根据字段 OID 查找，未注册时抛错", () => {
  const statement = sql`SELECT 1`;

  expect(statement.getDecoder({ typeOID: PgOid.TEXT, name: "value", index: 0 } as never)).toBeDefined();
  expect(() => statement.getDecoder({ typeOID: 999999, name: "value", index: 2 } as never)).toThrow(NoDecoderError);
});
test("undefined 仍然报错", () => {
  expect(() => sql`SELECT ${undefined}`).toThrow(NoEncoderError);
});
