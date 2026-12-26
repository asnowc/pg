import { JSDataEncoderMap, PgColumnDecoder, QueryableStatements, RowDefined, getPgDataDecoder } from "@asla/pg";
import { createQueryableTemplateStatement, QueryableTemplateStatement } from "./QueryableTemplateStatement.ts";
import { NoDecoderError } from "@internal/error.ts";

/**
 * 创建单条参数化语句、原样 SQL 或简单查询语句批次的 SQL 构造器。
 * @public
 * @since 0.3.0
 */
export interface SqlGenerator extends SqlGeneratorPrototype {
  /**
   * 把模板插值绑定为参数，生成带结果列解码器的语句。
   * @throws SQL 含 NUL 字节、参数类型未注册编码器，或参数编码器抛出异常。
   */
  <T extends RowDefined = RowDefined>(chunks: TemplateStringsArray, ...args: unknown[]): QueryableTemplateStatement<T>;
  /** 把可信 SQL 片段原样嵌入模板，不进行转义或参数绑定。 */
  raw(value: string): String;
  /**
   * 将完整 SQL 文本包装为单条可解码的语句，不绑定参数。
   * @throws SQL 含 NUL 字节。
   */
  create<T extends RowDefined = RowDefined>(value: string): QueryableTemplateStatement<T>;
  /** 将一条或多条 SQL 文本包装为带列解码器的简单查询输入，不绑定参数。 */
  multiple(value: string): QueryableStatements;
}

interface SqlGeneratorPrototype {
  raw(value: string): String;
}

/**
 * 使用给定的参数编码与结果列解码映射创建 SQL 构造器。
 * @throws {TypeError} 任一映射不是 Map 实例。
 * @param encoderMap 按 JavaScript 值类型查找参数编码器的映射。
 * @param decoderMap 按 PostgreSQL 类型 OID 查找结果列解码器的映射。
 *
 * @example
 * ```ts
 * import type { PgConnection } from "@asla/pg";
 * import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";
 *
 * async function find(conn: PgConnection, name: string) {
 *   const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);
 *   return conn.query(sql`SELECT name FROM users WHERE name = ${name}`).rows();
 * }
 * ```
 * @public
 * @since 0.3.0
 */
export function createSqlBuilder(
  encoderMap: JSDataEncoderMap,
  decoderMap: ReadonlyMap<number, PgColumnDecoder<unknown>>,
): SqlGenerator {
  if (!(encoderMap instanceof Map)) {
    throw new TypeError("createSqlBuilder requires an encoder Map as its first argument");
  }
  if (!(decoderMap instanceof Map)) {
    throw new TypeError("createSqlBuilder requires a decoder Map as its second argument");
  }
  function sqlBuilder<T extends RowDefined = RowDefined>(
    chunks: TemplateStringsArray,
    ...args: unknown[]
  ): QueryableTemplateStatement<T> {
    return createQueryableTemplateStatement<T>(chunks, args, encoderMap, decoderMap);
  }
  sqlBuilder.raw = sqlGeneratorPrototype.raw;
  sqlBuilder.create = (value: string) => createQueryableTemplateStatement([value], [], encoderMap, decoderMap);
  sqlBuilder.multiple = (value: string): QueryableStatements => {
    return {
      statements: value,
      getDecoder: (field) => {
        const decode = getPgDataDecoder(decoderMap, field.typeOID);
        if (!decode) throw new NoDecoderError(field.typeOID, field.name, field.index);
        return decode;
      },
    };
  };
  return sqlBuilder;
}
const sqlGeneratorPrototype: SqlGeneratorPrototype = {
  raw(value: string): String {
    return new String(value);
  },
};
export { QueryableTemplateStatement };
