import type { QueryableStatement } from "@/class/Queryable.ts";
import { QueryOptions } from "./Query.ts";
import { RowDefined, QueryResultInfo } from "./Common.ts";

/**
 * 支持打开服务端游标的查询操作。
 * @public
 * @since 0.3.0
 */
export type CursorQueryOperation = {
  /**
   * 打开一个服务端游标，以批量方式读取单条 SQL 查询的结果。
   *
   * 游标通过扩展查询协议的 `Execute.maxRows` 分批获取数据。游标本身不会限制查询结果的总行数。
   * 正常读取完全部结果后，游标会自动关闭；如果提前终止读取，应调用 `close()`，或使用 `await using` 管理资源。
   *
   * @param queryable 要执行的单条 SQL 语句。
   * @returns 立即返回游标，不等待服务端确认；游标持有连接直到读完或关闭。
   * @throws 连接或事务不可用、连接池正在关闭，或 SQL 包含 NUL 字节。
   *
   * @example
   * ```ts
   * await using cursor = conn.open(myQueryStatement);
   * for await (const row of cursor.eachRow(100)) {
   *   console.log(row);
   * }
   * ```
   */
  open<T extends RowDefined>(queryable: QueryableStatement<T>, options?: QueryOptions): Cursor<T>;
};
/**
 * 按批从服务端读取结果的独占游标；读取、迭代和关闭不能并发。
 * @public
 * @since 0.3.0
 */
export interface Cursor<T extends RowDefined = RowDefined> extends AsyncDisposable {
  /**
   * 已从 PostgreSQL 服务端读取的行数。
   *
   * 该计数包含已预取但尚未由异步迭代器产出的行。
   */
  get rowsRead(): number;
  /**
   * 指示游标是否已关闭。
   *
   * 已开始关闭、已读完或已失败时为 true。
   */
  get closed(): boolean;
  /**
   * 提前终止读取，关闭游标。
   *
   * 正常读取完全部结果后游标会自动关闭，此时无需调用；正常完成后可以重复调用。正在关闭时等待同一次关闭。
   *
   * @returns 关闭完成时兑现；关闭失败、游标已出错或存在进行中的读取时拒绝。
   *
   * @example
   * ```ts
   * await using cursor = conn.open(myQueryStatement);
   * const rows = await cursor.read(2);
   * console.log(rows);
   * // 不再需要剩余结果时提前关闭游标。
   * await cursor.close();
   * ```
   */
  close(): Promise<void>;
  /**
   * 读取下一批行数据。
   *
   * 不应并行调用 readRows()、read()、eachRow() 方法。
   * 当游标已读完时或提前关闭后，再次调用会返回空数组。
   *
   * @param maxRows 本次最多读取的行数，必须为 1 到 2147483647 的整数。
   * @returns 包含本次读取结果的数组；没有更多数据时返回空数组。
   *
   * @example
   * ```ts
   * const rows = await cursor.read(100);
   * console.log(rows.length);
   * ```
   */
  readRows(maxRows: number): Promise<
    {
      [P in T[number] as P[0]]: P[1];
    }[]
  >;

  /**
   * 读取下一批行数据，并返回本次读取的结果信息。
   *
   * 不应并行调用 readRows()、read()、eachRow() 方法。
   * 游标正常读完或关闭后返回空批次。游标不可用、查询或解码失败时拒绝。
   *
   * @param maxRows 本次最多读取的行数，必须为 1 到 2147483647 的整数。
   * @returns 包含读取完成时兑现，包含行与元数据；hasMore 为 true 表示需继续读取以确认结果结束。
   * @throws {RangeError} 批大小超出范围或不是整数时以该错误拒绝。
   */
  read(maxRows: number): Promise<
    CursorReadResult<{
      [P in T[number] as P[0]]: P[1];
    }>
  >;

  /**
   * 按批次读取行数据，并逐行产出。
   * 不应并行调用 readRows()、read()、eachRow() 方法。
   *
   * @param batchRows 每批最多读取的行数，必须为 1 到 2147483647 的整数。
   * @returns 异步迭代器；参数无效、游标关闭或查询失败时迭代操作拒绝。提前退出会尝试关闭游标。
   */
  eachRow(batchRows: number): AsyncGenerator<{
    [P in T[number] as P[0]]: P[1];
  }>;
}

/**
 * 一次游标读取的结果；无列描述时 fields 为空数组。
 * @public
 * @since 0.3.0
 */
export type CursorReadResult<T> = Pick<QueryResultInfo, "fields" | "notices"> & {
  /** 是否还有结果行可供后续读取。 */
  hasMore: boolean;
  /** 本次读取得到的结果行。 */
  rows: T[];
};
