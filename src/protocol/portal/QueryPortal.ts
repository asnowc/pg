import { ReceiverType } from "./QueryTask.ts";
import { ReadableBuffer } from "@/internal/ReadBuffer.ts";
import { PgColumnDataDecoder } from "@/interface/pg_data_decoder.ts";
import { skipData } from "../parsers/common.ts";
import { FieldInfo, QueryResult } from "@/interface/Query.ts";
import { decodeUTF16String } from "@/internal/string.ts";
import { DecodeRowDescriptionResult, RowDescriptionDecoder } from "./RowDescriptionDecoder.ts";
import { DataRowDecoder } from "./DataRowDecoder.ts";
import { PgSessionRecoverableError } from "@/internal/error.ts";

export interface QueryPortalOptions {
  onNotice?: (info: { notice: string }) => void;
  /** 如果不指定，则使用默认的列数据解码器。 */
  getResultDecoder?: (field: FieldInfo) => PgColumnDataDecoder;
}
export type PortalSuccessResult = number | null;
export type PortalResult = number | null | Error;

export class QueryPortal<D = unknown> {
  private getResultDecoder?: (field: FieldInfo) => PgColumnDataDecoder;
  readonly portalName?: string;
  parseCompleted: boolean = false;
  bindCompleted: boolean = false;
  fields?: DecodeRowDescriptionResult[];
  private dataRowDecoder?: DataRowDecoder<Record<string, unknown>>;
  private decodeError?: PgSessionRecoverableError;
  rows: D[] = [];
  notices: string[] = [];
  /** 如果存在， 表示 Portal 是 commandComplete 或 errorResponse */
  result?: PortalResult;
  get error() {
    return this.result instanceof Error ? this.result : undefined;
  }
  get rowCount() {
    if (this.result instanceof Error) return undefined;
    return this.result;
  }

  onNotice?: (info: { notice: string }) => void;

  constructor(
    readonly taskType: ReceiverType.ExtendedQuery | ReceiverType.SimpleQuery,
    options: QueryPortalOptions,
  ) {
    this.onNotice = options.onNotice;
    this.getResultDecoder = options.getResultDecoder;
  }
  setListener(
    onComplete?: (result: PortalSuccessResult) => void,
    onError?: (error: unknown) => void,
    onSuspended?: () => void,
  ) {
    this.onComplete = onComplete;
    this.#onError = onError;
    this.onSuspended = onSuspended;
  }
  resetRows() {
    this.rows = [];
    this.notices = [];
  }
  skipDecodeRow() {
    this.getResultDecoder = undefined;
    this.dataRowDecoder = undefined;
  }

  #onError?: (error: unknown) => void;
  private onComplete?: (result: PortalSuccessResult) => void;
  private onSuspended?: () => void;
  reject(error: unknown) {
    this.setError(error instanceof Error ? error : new Error(String(error)));
  }

  reset() {
    // 只有简单查询才需要重置这些状态
    this.rows = [];
    this.notices = [];
    this.result = undefined;
    this.decodeError = undefined;
    this.fields = undefined;
    this.dataRowDecoder?.reset();
    this.rowDescriptionDecoder.reset();
  }

  private readonly rowDescriptionDecoder = new RowDescriptionDecoder();
  rowDescription(reader: ReadableBuffer, remainingByteLength: number): void {
    const fields = this.rowDescriptionDecoder.next(reader);
    if (!fields) return;
    this.fields = fields;
    const statement = this.getResultDecoder;
    if (!statement) return;
    const decoders: PgColumnDataDecoder[] = fields.map((item) => statement(item));
    this.dataRowDecoder = new DataRowDecoder(decoders, fields);
  }

  dataRow(reader: ReadableBuffer, remainingByteLength: number): void {
    if (this.decodeError || !this.dataRowDecoder) return skipData(reader, remainingByteLength);
    let row: unknown;
    const start = reader.readableStart;
    try {
      row = this.dataRowDecoder.next(reader, remainingByteLength);
    } catch (error) {
      this.decodeError = new PgSessionRecoverableError("Failed to decode row", { cause: error });
      const remaining = remainingByteLength - (reader.readableStart - start);
      return skipData(reader, Math.max(0, remaining));
    }
    if (row === undefined) return;
    this.dataRowDecoder.reset();
    this.rows.push(row as D);
  }

  commandComplete(body: Uint8Array) {
    const rowCount = decodeRowCount(decodeUTF16String(body)) ?? null;
    if (this.decodeError) return this.#onError?.(this.decodeError);
    this.onComplete?.(rowCount);
  }
  emptyQueryResponse(): void {
    const error = new PgSessionRecoverableError("Unsupported empty query");
    this.result = error;
    this.#onError?.(error);
  }
  setError(error: Error): void {
    this.result = error;
    this.#onError?.(error);
  }
  portalSuspended(): void {
    this.onSuspended?.();
  }
}

function decodeRowCount(commandTag: string): number | null {
  const match = / (\d+)\0?$/.exec(commandTag);
  return match ? Number(match[1]) : null;
}
export type QueryParserResult<T = unknown> = Pick<QueryResult<T>, "rows" | "notices" | "rowCount"> & {
  fields: readonly Readonly<DecodeRowDescriptionResult>[];
  completed: boolean;
};
