import type { QueryableStatement } from "@/class/Queryable.ts";
import { QueryOptions } from "./Query.ts";
import { RowDefined, QueryResultInfo } from "./Common.ts";

/**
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
   * @param options 游标读取和通知处理选项。
   * @returns 已打开的游标。
   *
   * @example
   * ```ts
   * await using cursor = await conn.open(myQueryStatement);
   * for await (const row of cursor.eachRow(100)) {
   *   console.log(row);
   * }
   * ```
   */
  open<T extends RowDefined>(queryable: QueryableStatement<T>, options?: QueryOptions): Cursor<T>;
};
/**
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
   * 当游标已正常读取完全部结果或被显式关闭后，该属性为 `true`。
   * 一到显示关闭后，该属性也会为 `true`。
   */
  get closed(): boolean;
  /**
   * 提前终止读取，关闭游标。
   *
   * 正常读取完全部结果后游标会自动关闭，此时无需调用此方法。重复调用会被忽略。
   *
   * @returns 在游标关闭完成后兑现的 Promise。
   *
   * @example
   * ```ts
   * await using cursor = await conn.open(myQueryStatement);
   * const rows = await cursor.read(2);
   * console.log(rows);
   * // 不再需要剩余结果时提前关闭游标。
   * await cursor.close();
   * ```
   * @since 0.3.0
   */
  close(): Promise<void>;
  /**
   * 读取下一批行数据。
   *
   * 不应并行调用 readRows()、read()、eachRow() 方法。
   * 当游标已读完时或提前关闭后，再次调用会返回空数组。
   *
   * @param maxRows 本次最多读取的行数，必须为大于 `0` 的整数。
   * @returns 包含本次读取结果的数组；没有更多数据时返回空数组。
   *
   * @example
   * ```ts
   * const rows = await cursor.read(100);
   * console.log(rows.length);
   * ```
   * @since 0.3.0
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
   * 游标读取完成或提前关闭后，再次调用改方法会抛出异常
   *
   * @param maxRows 本次最多读取的行数，必须为大于 `0` 的整数。
   * @returns 包含本次读取结果的对象；`hasMore` 为 `true` 时表示还有更多数据。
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
   * @param batchRows 每批最多读取的行数，必须为大于 `0` 的整数。
   * @returns 按读取顺序逐行产出结果的异步可迭代对象。
   */
  eachRow(batchRows: number): AsyncGenerator<{
    [P in T[number] as P[0]]: P[1];
  }>;
}

export type CursorReadResult<T> = Pick<QueryResultInfo, "fields" | "notices"> & {
  hasMore: boolean;
  rows: T[];
};
