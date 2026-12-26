import { expect } from "vitest";
import { test, sql } from "@test/fixtures/db_connect.ts";

test("int32", async ({ conn }) => {
  const queryable = sql`SELECT ${-2147483648} AS min, ${-1} AS negative, ${0} AS zero, ${1} AS positive, ${2147483647} AS max`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS min, $2 AS negative, $3 AS zero, $4 AS positive, $5 AS max");
  expect(queryable.toSql()).toBe(
    "SELECT -2147483648 AS min, -1 AS negative, 0 AS zero, 1 AS positive, 2147483647 AS max",
  );
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ min: -2147483648, negative: -1, zero: 0, positive: 1, max: 2147483647 });
});
test("int64", async ({ conn }) => {
  const queryable = sql`SELECT ${-9223372036854775808n} AS min, ${0n} AS zero, ${9223372036854775807n} AS max`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS min, $2 AS zero, $3 AS max");
  expect(queryable.toSql()).toBe("SELECT -9223372036854775808 AS min, 0 AS zero, 9223372036854775807 AS max");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ min: -9223372036854775808n, zero: 0n, max: 9223372036854775807n });
});

test("numeric", async ({ conn }) => {
  const queryable = sql`SELECT numeric '12.34501234000000000001' AS value`;
  expect(queryable.toTemplate()).toBe("SELECT numeric '12.34501234000000000001' AS value");
  expect(queryable.toSql()).toBe("SELECT numeric '12.34501234000000000001' AS value");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: "12.34501234000000000001" });
});

test("float8", async ({ conn }) => {
  const queryable = sql`SELECT ${1.5} AS positive, ${-1.5} AS negative, ${Infinity} AS inf, ${-Infinity} AS neg_inf, ${NaN} AS nan`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS positive, $2 AS negative, $3 AS inf, $4 AS neg_inf, $5 AS nan");
  expect(queryable.toSql()).toBe(
    "SELECT 1.5 AS positive, -1.5 AS negative, Infinity AS inf, -Infinity AS neg_inf, NaN AS nan",
  );
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ positive: 1.5, negative: -1.5, inf: Infinity, neg_inf: -Infinity, nan: NaN });
});

test("bool", async ({ conn }) => {
  const queryable = sql`SELECT ${true} AS yes, ${false} AS no`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS yes, $2 AS no");
  expect(queryable.toSql()).toBe("SELECT true AS yes, false AS no");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ yes: true, no: false });
});

test("text", async ({ conn }) => {
  const long = "中文🐈".repeat(10000);
  const queryable = sql`SELECT ${""} AS empty, ${"中文"} AS chinese, ${"引号 ' 和 emoji 🐈"} AS special, ${long} AS long`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS empty, $2 AS chinese, $3 AS special, $4 AS long");
  expect(queryable.toSql()).toBe(
    `SELECT '' AS empty, '中文' AS chinese, '引号 '' 和 emoji 🐈' AS special, '${long}' AS long`,
  );
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ empty: "", chinese: "中文", special: "引号 ' 和 emoji 🐈", long });
});

test("null", async ({ conn }) => {
  const queryable = sql`SELECT ${null} AS value`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS value");
  expect(queryable.toSql()).toBe("SELECT NULL AS value");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: null });
});

test("bytea", async ({ conn }) => {
  const empty = new Uint8Array();
  const slice = Uint8Array.of(9, 0, 128, 255, 9).subarray(1, 4);
  const long = new Uint8Array(65536).fill(255);
  const queryable = sql`SELECT ${empty} AS empty, ${slice} AS slice, ${long} AS long`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS empty, $2 AS slice, $3 AS long");
  expect(queryable.toSql()).toBe(`SELECT \\x AS empty, \\x0080ff AS slice, \\x${"ff".repeat(65536)} AS long`);
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ empty, slice, long });
});

test("date", async ({ conn }) => {
  const before = Temporal.PlainDate.from("1999-12-31");
  const epoch = Temporal.PlainDate.from("2000-01-01");
  const queryable = sql`SELECT ${before} AS before, ${epoch} AS epoch, date 'infinity' AS inf`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS before, $2 AS epoch, date 'infinity' AS inf");
  expect(queryable.toSql()).toBe("SELECT 1999-12-31 AS before, 2000-01-01 AS epoch, date 'infinity' AS inf");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ before, epoch, inf: Infinity });
});

test("time", async ({ conn }) => {
  const start = Temporal.PlainTime.from("00:00");
  const end = Temporal.PlainTime.from("23:59:59.999999");
  const queryable = sql`SELECT ${start} AS start, ${end} AS finish`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS start, $2 AS finish");
  expect(queryable.toSql()).toBe("SELECT 00:00:00 AS start, 23:59:59.999999 AS finish");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ start, finish: end });
});

test("timestamp", async ({ conn }) => {
  const dateTime = Temporal.PlainDateTime.from("1999-12-31T23:59:59.999999");
  const queryable = sql`SELECT ${dateTime} AS value, timestamp '-infinity' AS neg_inf`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS value, timestamp '-infinity' AS neg_inf");
  expect(queryable.toSql()).toBe("SELECT 1999-12-31T23:59:59.999999 AS value, timestamp '-infinity' AS neg_inf");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: dateTime, neg_inf: -Infinity });
});

test("timestamptz：Temporal.Instant 和 Date", async ({ conn }) => {
  const instant = Temporal.Instant.from("2000-01-02T03:04:05.6789Z");
  const date = new Date("1999-12-31T23:59:59.123Z");
  const queryable = sql`SELECT ${instant} AS instant, ${date} AS js_date, timestamptz 'infinity' AS inf`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS instant, $2 AS js_date, timestamptz 'infinity' AS inf");
  expect(queryable.toSql()).toBe(
    "SELECT 2000-01-02T03:04:05.6789Z AS instant, 1999-12-31T23:59:59.123Z AS js_date, timestamptz 'infinity' AS inf",
  );
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ instant, js_date: Temporal.Instant.fromEpochMilliseconds(date.getTime()), inf: Infinity });
});

test("json", async ({ conn }) => {
  const queryable = sql`SELECT json '{"a":1}' AS value`;
  expect(queryable.toTemplate()).toBe(`SELECT json '{"a":1}' AS value`);
  expect(queryable.toSql()).toBe(`SELECT json '{"a":1}' AS value`);
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: { a: 1 } });
});

test("jsonb", async ({ conn }) => {
  const value = { text: "中文 ' 🐈", nested: { values: [1, null, true] }, long: "中文🐈".repeat(10000) };
  const empty = {};
  const queryable = sql`SELECT ${value} AS value, ${empty} AS empty, jsonb 'null' AS json_null`;
  expect(queryable.toTemplate()).toBe("SELECT $1 AS value, $2 AS empty, jsonb 'null' AS json_null");
  expect(queryable.toSql()).toBe(
    `SELECT '{"text":"中文 '' 🐈","nested":{"values":[1,null,true]},"long":"${value.long}"}'::jsonb AS value, '{}'::jsonb AS empty, jsonb 'null' AS json_null`,
  );
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value, empty, json_null: null });
});

test("uuid", async ({ conn }) => {
  const queryable = sql`SELECT uuid 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' AS value`;
  expect(queryable.toTemplate()).toBe("SELECT uuid 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' AS value");
  expect(queryable.toSql()).toBe("SELECT uuid 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' AS value");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11" });
});

test("bit", async ({ conn }) => {
  const queryable = sql`SELECT B'10101' AS value`;
  expect(queryable.toTemplate()).toBe("SELECT B'10101' AS value");
  expect(queryable.toSql()).toBe("SELECT B'10101' AS value");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: "10101" });
});

test("inet", async ({ conn }) => {
  const queryable = sql`SELECT inet '192.168.1.20/24' AS value`;
  expect(queryable.toTemplate()).toBe("SELECT inet '192.168.1.20/24' AS value");
  expect(queryable.toSql()).toBe("SELECT inet '192.168.1.20/24' AS value");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: "192.168.1.20/24" });
});

test("macaddr", async ({ conn }) => {
  const queryable = sql`SELECT macaddr '08:00:2b:01:02:03' AS value`;
  expect(queryable.toTemplate()).toBe("SELECT macaddr '08:00:2b:01:02:03' AS value");
  expect(queryable.toSql()).toBe("SELECT macaddr '08:00:2b:01:02:03' AS value");
  const result = await conn.query(queryable).firstRow();
  expect(result).toEqual({ value: "08:00:2b:01:02:03" });
});
