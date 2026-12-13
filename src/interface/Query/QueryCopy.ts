import type { QueryableStatement } from "@/class/Queryable.ts";
import type { SqlStatement } from "./Common.ts";
import { QueryOptions } from "./Query.ts";

/** @public */
export type CopyFromOptions = QueryOptions;

/** @public */
export type CopyToOptions = QueryOptions;

/** @public */
export type CopyQueryOperation = {
  copyFrom(queryable: SqlStatement | QueryableStatement, options?: CopyFromOptions): CopyFromHandle;
  copyTo(queryable: SqlStatement | QueryableStatement, options?: CopyToOptions): ReadableStream<Uint8Array>;
};

/** @public */
export interface CopyFromHandle {
  write(chunk: Uint8Array): Promise<void>;
  closeWrite(): Promise<{ rows: number }>;
  abort(reason?: unknown): Promise<void>;
  readonly writable: WritableStream<Uint8Array>;
  get complete(): Promise<{ rows: number }>;
}
