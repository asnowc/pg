/** @public */
export type JsDataEncodeDefined<T = unknown> = JsDataEncoderFactory<T> | JsDataEncoder<T>;

/** @public */
export interface JsDataEncoder<T = unknown> {
  readonly oid: number;
  readonly byteLength: number;
  encodeToText(value: T): string;
  /**
   * writer.writeableLength 必定大于等于 byteLength
   */
  encodeInto(writer: WritableBuffer, value: T): void;
}
/** @public */
export interface JsDataEncoderFactory<T> {
  readonly oid: number;
  encodeToText(value: T): string;
  startEncode(value: T): {
    readonly byteLength: number;
    /**
     * @returns `false` or `undefined` if encoding is complete, `true` otherwise.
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
  JsDataEncodeDefined<unknown> | ((value: unknown) => JsDataEncodeDefined<unknown>)
>;

/** @public */
export interface WritableBuffer {
  /** The underlying buffer where data is written. */
  readonly buffer: Uint8Array;
  /** A DataView for convenient reading and writing of different data types. */
  readonly view: DataView;
  /** The current offset in the buffer where the next write will occur. */
  writeOffset: number;
  /** The number of bytes available for writing in the buffer. */
  get writableLength(): number;
}
