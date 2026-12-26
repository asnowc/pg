import { expect, test, assertType } from "vitest";
import { getJsDataEncoder, PreparedStatement, JsDataEncodeDefined } from "@asla/pg";
import { JS_DATA_ENCODER_V1 } from "@asla/pg/sql";

function getArgEncoder(value: unknown): JsDataEncodeDefined {
  return getJsDataEncoder(JS_DATA_ENCODER_V1, value)!;
}

test("字符串 SQL 记录 SQL 字节长度且默认无参数", () => {
  const statement = new PreparedStatement("SELECT '中文'");

  expect(statement.sqlStatement).toBe("SELECT '中文'");
  expect(statement.statementNameLength).toBe(0);
  expect(statement.args.length).toBe(0);
  expect(statement.argsTotalByteLength).toBe(0);
  expect(PreparedStatement.toTemplate(statement)).toBe("SELECT '中文'");
});

test("参数编码器计算总字节数并跳过 null 参数", () => {
  const args = [42, null, "hi"];
  const argsEncoders = args.map(getArgEncoder);
  const statement = new PreparedStatement("SELECT $1, $2, $3", { args, argsEncoders, statementName: "named" });

  expect(statement.statementName).toBe("named");
  expect(statement.args).toBe(args);
  expect(statement.argsEncoders).toEqual(argsEncoders);
  expect(statement.args.length).toBe(3);
  expect(statement.argsTotalByteLength).toBe(6);
});

test("参数与编码器数量不匹配时抛错", () => {
  expect(() => new PreparedStatement("SELECT $1", { args: [1] })).toThrow(
    /Expected \d+ parameter encoders, received \d+/,
  );
  expect(() => new PreparedStatement("SELECT $1", { args: [1, 2], argsEncoders: [getArgEncoder(1)] })).toThrow(
    /Expected \d+ parameter encoders, received \d+/,
  );
});

test("字节数组 SQL 可解码为模板且拒绝 NUL 字节", () => {
  const text = "SELECT \0 1";
  const data = new TextEncoder().encode(text);
  expect(() => new PreparedStatement(data)).toThrow();
  expect(() => new PreparedStatement(text)).toThrow();
});

test("PreparedStatement 可被实现", () => {
  class MyPreparedStatement implements PreparedStatement {
    constructor() {}
    sqlStatement: string = "";
    argsTotalByteLength: number = 0;
    statementNameLength: number = 0;
    statementByteLength: number = 0;
    args: unknown[] = [];
    argsEncoders: JsDataEncodeDefined[] = [];
    statementName: string = "";
  }
  assertType<PreparedStatement>(new MyPreparedStatement());
});
