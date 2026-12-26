/**
 * 可直接使用或按值创建的 PostgreSQL 参数编码器。
 * @public
 * @since 0.3.0
 */
export type JsDataEncodeDefined<T = unknown> = JsDataEncoderFactory<T> | JsDataEncoder<T>;

/**
 * 固定字节长度的参数编码器。
 * @public
 * @since 0.3.0
 */
export interface JsDataEncoder<T = unknown> {
  /** 此编码器写入的 PostgreSQL 类型 OID。 */
  readonly oid: number;
  /** 编码该值所需的字节数。 */
  readonly byteLength: number;
  /** 返回该值的 PostgreSQL 文本格式表示。 */
  encodeToText(value: T): string;
  /**
   * 调用时 writer.writableLength 不小于 byteLength；写完后推进 writer.writeOffset。
   */
  encodeInto(writer: WritableBuffer, value: T): void;
}
/**
 * 为当前参数值创建可分段写入的编码器。
 * @public
 * @since 0.3.0
 */
export interface JsDataEncoderFactory<T> {
  /** 此编码器写入的 PostgreSQL 类型 OID。 */
  readonly oid: number;
  /** 返回该值的 PostgreSQL 文本格式表示。 */
  encodeToText(value: T): string;
  startEncode(value: T): {
    /** 当前值编码后所需的总字节数。 */
    readonly byteLength: number;
    /**
     * @returns 完成时返回 false 或 undefined，尚未完成时返回 true。每次写入后推进 writer.writeOffset。
     */
    encodeInto(writer: WritableBuffer): boolean | undefined;
  };
}

/**
 * 按构造函数、JavaScript 类型名或显式字符串/数字类型标记查找编码器。
 * @public
 * @since 0.3.0
 */
export type JSDataEncoderMap = ReadonlyMap<
  Function | string | number,
  JsDataEncodeDefined<unknown> | ((value: unknown) => JsDataEncodeDefined<unknown> | undefined)
>;

/**
 * 供参数编码器写入的缓冲区视图。
 * @public
 * @since 0.3.0
 */
export interface WritableBuffer {
  /** 底层字节缓冲区。 */
  readonly buffer: Uint8Array;
  /** 与 buffer 对应的 DataView。 */
  readonly view: DataView;
  /** 下一个写入位置的字节偏移。 */
  writeOffset: number;
  /** 剩余可写字节数。 */
  get writableLength(): number;
}

/**
 * 将查询列的文本或二进制表示转换为应用值。
 * @public
 * @since 0.3.0
 */
export type PgColumnDataDecoder<T = unknown> = {
  /** 将 PostgreSQL 文本格式列值转换为应用值。 */
  decodeText(value: string): T;
  /** 解码并推进读取位置；返回 undefined 表示仍需更多字节，并非列值。 */
  decodeBinary(value: StreamReader, remainingByteLength: number): T | undefined;
};
/**
 * 列解码器，或按列创建独立解码器的工厂。
 * @public
 * @since 0.3.0
 */
export type PgColumnDecoder<T = unknown> = PgColumnDataDecoder<T> | (() => PgColumnDataDecoder<T>);
/**
 * 字节流读取器。执行读取操作前需要确保有足够的可读字节。
 * @public
 * @since 0.3.0
 */
export interface StreamReader {
  /** 可读取字节所在的缓冲区。 */
  readonly buffer: Uint8Array;
  /** 与缓冲区对应的 DataView。 */
  readonly view: DataView;
  /** 当前缓冲区中可读数据的结束偏移。 */
  get readableEnd(): number;
  /** 当前读取偏移量，即下一个读取操作将从该偏移量开始 */
  readableStart: number;
  /** 可读取的字节长度 */
  get readableLength(): number;
}
/**
 * 按 PostgreSQL 类型 OID 注册列解码器或工厂。
 * @public
 * @since 0.3.0
 */
export type PgDataTypeDecoderMap = ReadonlyMap<number, PgColumnDecoder<unknown>>;

/**
 * 按 OID 获取列解码器并按需调用工厂；未注册时返回 undefined。工厂异常会向上传播。
 * @public
 * @since 0.3.0
 */
export function getPgDataDecoder<T>(map: PgDataTypeDecoderMap, oid: number): PgColumnDataDecoder<T> | undefined {
  const encoder: PgColumnDecoder<any> | undefined = map.get(oid);
  if (!encoder) return undefined;
  return typeof encoder === "function" ? encoder() : encoder;
}

const DATA_TYPE_KEY = Symbol("Data type key");

/**
 * 在对象上设置显式参数编码标记并返回同一对象；不可写入时可能不生效，代理抛出的异常会向上传播。
 * @public
 * @since 0.3.0
 */
export function setJsDataTypeFlag<T extends object>(obj: T, flag: string | number): T {
  Reflect.set(obj, DATA_TYPE_KEY, flag);
  return obj;
}
function getObjectDataEncoder<C, T extends object>(map: ReadonlyMap<any, C>, data: T): C | undefined {
  const flag = Reflect.get(data, DATA_TYPE_KEY) as string | number | undefined;
  if (flag !== undefined) return map.get(flag);
  let encoder: C | undefined;
  let constructor = data.constructor;
  while (constructor) {
    encoder = map.get(constructor);
    if (encoder) return encoder;
    constructor = Object.getPrototypeOf(constructor);
  }
  return undefined;
}
const NULL_ENCODER: JsDataEncodeDefined = {
  oid: 0,
  byteLength: 0,
  encodeInto() {},
  encodeToText: () => "NULL",
};
/**
 * 按显式标记、构造函数或 JavaScript 类型名查找参数编码器；未匹配时返回 undefined。解析函数的异常会向上传播。
 * @public
 * @since 0.3.0
 */
export function getJsDataEncoder<T>(map: JSDataEncoderMap, data: T): JsDataEncodeDefined<T> | undefined {
  if (data === null) return NULL_ENCODER;
  const encoder = typeof data === "object" ? getObjectDataEncoder(map, data) : map.get(typeof data);
  if (!encoder) return undefined;
  return typeof encoder === "function" ? encoder(data) : encoder;
}
