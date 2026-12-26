import type { GetArrayRow, GetObjectRow } from "@/interface/Query.ts";
import type { QueryableStatement } from "./Queryable.ts";
import type { JsDataEncodeDefined } from "@/codec.ts";
import { calcCStringByteLength } from "@internal/string.ts";
import { NullByteError } from "@internal/error.ts";

/**
 * 预备语句的名称、参数及其编码器。
 * @public
 * @since 0.3.0
 */
export type CreatePrepareOptions = {
  /** 对应 SQL 占位符的参数；省略时不绑定参数。创建后不要修改数组。 */
  args?: unknown[];
  /** 与 args 等长并按相同顺序排列（包括 null 的位置）。创建后不要修改数组。 */
  argsEncoders?: JsDataEncodeDefined[];
  /** 服务端语句名，不可包含 NUL；省略时使用未命名语句。 */
  statementName?: string;
};

/**
 * 保存 SQL、参数及其编码器。参数与编码器必须一一对应；NULL 不编码。
 * @public
 * @since 0.3.0
 */
export class PreparedStatement {
  /**
   * 创建一条可绑定参数的语句。
   * @param sqlStatement SQL 文本、由占位符连接的文本片段，或 UTF-8 字节。创建后不要修改传入的字节。
   * @throws SQL 或语句名含 NUL、参数与编码器数量不匹配，或编码器无法计算参数字节长度。
   */
  constructor(sqlStatement: string | ReadonlyArray<string> | Uint8Array, options: CreatePrepareOptions = {}) {
    const { args = [], argsEncoders, statementName = "" } = options;
    if (sqlStatement instanceof Array) {
      sqlStatement = templateStringsArrayToTemplate(sqlStatement);
    }
    if (typeof sqlStatement === "string") {
      this.statementByteLength = calcCStringByteLength(sqlStatement);
    } else {
      if (sqlStatement.includes(0)) throw new NullByteError("SQL text");
      this.statementByteLength = sqlStatement.byteLength;
    }
    if (args.length) {
      if (!argsEncoders || args.length !== argsEncoders.length)
        throw new Error(`Expected ${args.length} parameter encoders, received ${argsEncoders?.length ?? 0}`);
      this.argsEncoders = argsEncoders;
      this.argsTotalByteLength = calcArgsTotalByteLength(argsEncoders, args);
    } else {
      this.argsEncoders = [];
      this.argsTotalByteLength = 0;
    }
    this.args = args;
    this.statementName = statementName;
    this.statementNameLength = this.statementName ? calcCStringByteLength(this.statementName) : 0;
    this.sqlStatement = sqlStatement;
  }

  /** PostgreSQL prepared statement 名称。 */
  readonly statementName: string;
  /** 语句名的 UTF-8 字节数，不含终止字节。 */
  readonly statementNameLength: number;
  /** SQL 模板文本或其 UTF-8 字节表示。 */
  readonly sqlStatement: string | Uint8Array;
  /** SQL 的 UTF-8 字节数，不含终止字节。 */
  readonly statementByteLength: number;
  /** 按占位符顺序绑定的参数；未提供时为 undefined。 */
  readonly args: readonly unknown[];
  /** 与 args 一一对应的参数编码器；未提供时为 undefined。 */
  readonly argsEncoders: readonly JsDataEncodeDefined[];
  /** 各非 NULL 参数编码后的字节数之和，不含协议长度字段。 */
  readonly argsTotalByteLength: number;

  /**
   * 返回包含参数占位符的 SQL 模板。
   */
  static toTemplate({ sqlStatement }: PreparedStatement): string {
    if (typeof sqlStatement === "string") return sqlStatement;
    return textDecoder.decode(sqlStatement);
  }
}
const textDecoder = new TextDecoder();

/**
 * 推断查询结果的类型
 * @public
 * @since 0.3.0
 */
export type InferQueryObjectRow<T> = T extends QueryableStatement<infer R> ? GetObjectRow<R> : unknown;

/**
 * 推断查询结果的数组行类型
 * @public
 * @since 0.3.0
 */
export type InferQueryArrayRow<T> = T extends QueryableStatement<infer R> ? GetArrayRow<R> : unknown;

function templateStringsArrayToTemplate(chunks: ReadonlyArray<string>) {
  let template = chunks[0];
  for (let i = 1; i < chunks.length; i++) {
    template += `$${i}`;
    template += chunks[i];
  }
  return template;
}
function calcArgsTotalByteLength(argsEncoders: readonly JsDataEncodeDefined[], args: unknown[]) {
  let byteLength = 0;
  for (let i = 0; i < argsEncoders.length; i++) {
    if (args[i] === null) continue;
    const encoder = argsEncoders[i];
    byteLength += "byteLength" in encoder ? encoder.byteLength : encoder.startEncode(args[i]).byteLength;
  }
  return byteLength;
}
