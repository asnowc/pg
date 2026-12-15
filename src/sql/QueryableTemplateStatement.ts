import { PreparedStatement } from "@/class/PreparedStatement.ts";
import type { QueryableStatement } from "@/class/Queryable.ts";
import { JsDataEncodeDefined, JSDataEncoderMap } from "@/interface/js_data_encoder.ts";
import { getJsDataEncoder } from "./js_data_encoder.ts";
import { PgColumnDataDecoder, PgColumnDecoder } from "@/interface/pg_data_decoder.ts";
import { NoDecoderError } from "@/internal/error.ts";
import type { FieldInfo, RowDefined } from "@/interface/Query.ts";
import { getPgDataDecoder } from "./pg_data_decoder.ts";

export let createQueryableTemplateStatement: <T extends RowDefined>(
  chunks: readonly string[],
  args: unknown[],
  encoderMap: JSDataEncoderMap,
  decoder: ReadonlyMap<number, PgColumnDecoder<unknown>>,
) => QueryableTemplateStatement<T>;

/**
 * SQL 模板语句；普通参数单独绑定，raw 片段直接嵌入 SQL。
 * @public
 * @since 0.3.0
 */
export class QueryableTemplateStatement<T extends RowDefined = RowDefined> implements QueryableStatement<T> {
  static #createQueryableTemplateStatement<T extends RowDefined>(
    chunks: ReadonlyArray<string>,
    args: unknown[],
    encoderMap: JSDataEncoderMap,
    decoderMap: ReadonlyMap<number, PgColumnDecoder<unknown>>,
  ) {
    return new QueryableTemplateStatement<T>(chunks, args, encoderMap, decoderMap);
  }
  static {
    createQueryableTemplateStatement = this.#createQueryableTemplateStatement;
  }
  private constructor(
    chunks: ReadonlyArray<string>,
    args: unknown[],
    encoderMap: JSDataEncoderMap,
    decoderMap: ReadonlyMap<number, PgColumnDecoder<unknown>>,
  ) {
    const init = initTemplateStringsArray(chunks, args);
    this.preparedStatement = new PreparedStatement(init.chunks, {
      args: init.args,
      argsEncoders: init.args.map((arg) => getJsDataEncoderOrThrow(encoderMap, arg)),
    });
    this.#chunks = init.chunks;
    this.#decoderMap = decoderMap;
  }
  readonly preparedStatement: PreparedStatement;
  __infer?(value: T): void;
  #decoderMap: ReadonlyMap<number, PgColumnDecoder<unknown>>;
  #chunks: ReadonlyArray<string>;
  #sql?: string;
  toTemplate(): string {
    return PreparedStatement.toTemplate(this.preparedStatement);
  }
  /**
   * 返回参数已转换为 SQL 字面量的语句。
   */
  toSql(): string {
    if (!this.#sql) {
      this.#sql = templateStringsArrayToSql(
        this.#chunks,
        this.preparedStatement.args ?? [],
        this.preparedStatement.argsEncoders ?? [],
      );
    }
    return this.#sql;
  }
  decoder: (field: FieldInfo) => PgColumnDataDecoder = (field) => {
    const decoder = getPgDataDecoder(this.#decoderMap, field.typeOID);
    if (!decoder) throw new NoDecoderError(field.typeOID, field.name, field.index);
    return decoder;
  };
  toString(): string {
    return this.toSql();
  }
}

const nullEncoder: JsDataEncodeDefined = {
  oid: 0,
  byteLength: 0,
  encodeInto() {},
  encodeToText: () => "NULL",
};

function templateStringsArrayToSql(
  chunks: ReadonlyArray<string>,
  args: ReadonlyArray<unknown>,
  encoders: ReadonlyArray<JsDataEncodeDefined>,
) {
  let template = chunks[0];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const encoder = encoders[i];
    template += arg === null ? "NULL" : encoder.encodeToText(arg);
    template += chunks[i + 1];
  }
  return template;
}
/**
 * 把 String 对象参数直接嵌入 SQL，其他参数保留占位符。
 */
function initTemplateStringsArray(
  input: ReadonlyArray<string>,
  args: unknown[],
): { chunks: ReadonlyArray<string>; args: unknown[] } {
  const newChunks: string[] = [input[0]];
  const newArgs: unknown[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] instanceof String) {
      newChunks[newChunks.length - 1] += args[i] + input[i + 1];
    } else {
      newArgs.push(args[i]);
      newChunks.push(input[i + 1]);
    }
  }
  return { chunks: newChunks, args: newArgs };
}
function getJsDataEncoderOrThrow<T>(map: JSDataEncoderMap, data: T): JsDataEncodeDefined<T> {
  if (data === null) return nullEncoder;
  const encoder = getJsDataEncoder(map, data);
  if (encoder) return encoder;
  const type = typeof data;
  const dataType = type === "object" && data ? (data as {}).constructor.name : type;
  throw new TypeError(`No PostgreSQL encoder for ${dataType}`);
}
