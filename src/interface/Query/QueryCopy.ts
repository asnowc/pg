import type { SqlStatement } from "./Common.ts";
import { QueryOptions } from "./Query.ts";

/**
 * COPY 操作的预留类型声明；当前连接和连接池尚未实现 COPY IN、COPY OUT 或 COPY BOTH。
 * @public
 * @since 0.3.0
 * @experimental 当前原生连接和连接池不提供这些操作。
 */
export type CopyQueryOperation = {
  copyFrom(queryable: SqlStatement, options?: QueryOptions): WritableStream<Uint8Array>;
  copyTo(queryable: SqlStatement, options?: QueryOptions): ReadableStream<Uint8Array>;
  copyBoth(queryable: SqlStatement, options?: QueryOptions): TransformStream<Uint8Array, Uint8Array>;
};
