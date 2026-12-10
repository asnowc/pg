import { ReceiverType } from "./QueryTask.ts";
import { ReadableBuffer } from "@/internal/ReadBuffer.ts";
import { PgColumnDataDecoder } from "@/interface/pg_data_decoder.ts";
import { skipData } from "../parsers/common.ts";
import { FieldInfo, QueryResult } from "@/interface/Query.ts";
import { decodeUTF16String } from "@/internal/string.ts";
import { DecodeRowDescriptionResult, RowDescriptionDecoder } from "./RowDescriptionDecoder.ts";
import { DataRowDecoder } from "./DataRowDecoder.ts";

export interface QueryPortalOptions {
  onNotice?: (info: { notice: string }) => void;
  /** 如果不指定，则使用默认的列数据解码器。 */
  getResultDecoder?: (field: FieldInfo) => PgColumnDataDecoder;
  resolve?: (data: QueryParserResult<any>) => void;
  reject?: (error: unknown) => void;
}

export class QueryPortal<D = unknown> {
  private readonly getResultDecoder?: (field: FieldInfo) => PgColumnDataDecoder;
  readonly portalName?: string;
  get hasRowDescription() {
    return this.fields !== undefined;
  }
  parseCompleted: boolean = false;
  bindCompleted: boolean = false;
  fields?: DecodeRowDescriptionResult[];
  private dataRowDecoder?: DataRowDecoder<Record<string, unknown>>;
  private failed = false;
  private rows: D[] = [];
  private notices: string[] = [];
  private rowCount: number | null = null;

  onNotice?: (info: { notice: string }) => void;

  constructor(
    readonly taskType: ReceiverType.ExtendedQuery | ReceiverType.SimpleQuery,
    options: QueryPortalOptions,
  ) {
    this.resolve = options.resolve;
    this.#reject = options.reject;
    this.onNotice = options.onNotice;
    this.getResultDecoder = options.getResultDecoder;
  }
  setListener(resolve?: (data: QueryParserResult<D>) => void, reject?: (error: unknown) => void) {
    this.resolve = resolve;
    this.#reject = reject;
  }
  #reject?: (error: unknown) => void;
  private resolve?: (resolver: QueryParserResult<D>) => void;
  reject(error: unknown) {
    this.errored = error instanceof Error ? error : new Error(String(error));
    this.#reject?.(error);
  }
  errored?: Error;

  finish(completed: boolean) {
    this.resolve?.({
      completed: completed,
      notices: this.notices,
      rows: this.rows,
      fields: this.fields ?? [],
      rowCount: this.rowCount,
    });
  }
  skipDecodeRow() {
    this.dataRowDecoder = undefined;
  }

  reset() {
    this.rows = [];
    this.notices = [];
    this.rowCount = null;
    this.failed = false;
    this.fields = undefined;
    this.parseCompleted = false;
    this.bindCompleted = false;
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
    if (this.failed || !this.dataRowDecoder) return skipData(reader, remainingByteLength);
    let row: unknown;
    const start = reader.readableStart;
    try {
      row = this.dataRowDecoder.next(reader, remainingByteLength);
    } catch (error) {
      this.failed = true;
      this.reject?.(error);
      const remaining = remainingByteLength - (reader.readableStart - start);
      return skipData(reader, Math.max(0, remaining));
    }
    if (row === undefined) return;
    this.dataRowDecoder.reset();
    this.rows.push(row as D);
  }

  commandComplete(body: Uint8Array) {
    this.rowCount = decodeRowCount(decodeUTF16String(body));
    this.finish(true);
  }
  emptyQueryResponse(): void {
    this.rowCount = 0;
    this.finish(true);
  }
  portalSuspended(): void {
    this.finish(false);
    this.rows = [];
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
