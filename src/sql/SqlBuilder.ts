import type { RowDefined } from "@/interface/Query.ts";
import type { JSDataEncoderMap } from "@/interface/js_data_encoder.ts";
import { createQueryableTemplateStatement, QueryableTemplateStatement } from "./QueryableTemplateStatement.ts";
import { PgColumnDecoder } from "@/interface/pg_data_decoder.ts";
import { QueryableStatements } from "@/class.ts";
import { NoDecoderError } from "@/internal/error.ts";
import { getPgDataDecoder } from "./pg_data_decoder.ts";

/**
 * @example
 *  import { sql, PgConnection } from "@asla/pg";
 *  declare const conn: PgConnection;
 *
 *  const statement = sql`SELECT * FROM t1 WHERE id = ${"1"}`;  // SELECT * FROM t1 WHERE id = $1 , ["'1'"]
 *  const rows = await conn.query(statement).rows();
 *
 *  console.log(statement.toTemplate(), statement.args);
 * @public
 * @since 0.2.5
 */
export interface SqlGenerator extends SqlGeneratorPrototype {
  <T extends RowDefined = RowDefined>(chunks: TemplateStringsArray, ...args: unknown[]): QueryableTemplateStatement<T>;
  raw(value: string): String;
  create<T extends RowDefined = RowDefined>(value: string): QueryableTemplateStatement<T>;
  multiple(value: string): QueryableStatements;
}
/**
 * @since 0.2.5
 */
interface SqlGeneratorPrototype {
  /**
   * @example
   *  import { sql } from "@asla/pg";
   *  const statement = sql`SELECT * FROM ${sql.raw("t1")} WHERE id = ${"1"}`;  // SELECT * FROM t1 WHERE id = $1 , ["'1'"]
   *  console.log(statement.toTemplate(), statement.args);
   */
  raw(value: string): String;
}

/**
 * @example
 *  import { JS_DATA_ENCODER_V1, createSqlBuilder, PgConnection } from "@asla/pg";
 *  declare const conn: PgConnection;
 *  const sql = createSqlBuilder(JS_DATA_ENCODER_V1);
 *
 *  const statement = sql`SELECT * FROM t1 WHERE id = ${"1"}`;
 *  const rows = await conn.query(statement).rows();
 *  console.log(statement.toTemplate(), statement.args); // SELECT * FROM t1 WHERE id = $1 , ["1"]
 * @public
 * @since 0.2.5
 */
export function createSqlBuilder(
  encoderMap: JSDataEncoderMap,
  decoderMap: ReadonlyMap<number, PgColumnDecoder<unknown>>,
): SqlGenerator {
  if (!(encoderMap instanceof Map)) {
    throw new TypeError("No encoder map provided");
  }
  if (!(decoderMap instanceof Map)) {
    throw new TypeError("No decoder map provided");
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
      decoder: (field) => {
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
