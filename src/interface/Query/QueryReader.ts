import type { GetObjectRow, QueryResultInfo, QueryResult, RowDefined } from "./Common.ts";

/**
 * 执行单条查询，不读取结果行。
 *
 * @public
 * @since 0.3.0
 */
export interface QueryInfoReader {
  /** 读取查询完成信息中的受影响行数。 */
  rowCount(): Promise<number>;
  info(): Promise<QueryResultInfo>;
  /**
   * 发起查询并忽略结果行。
   * @returns 查询执行完成时兑现的 Promise；查询失败时拒绝。
   */
  execute(): Promise<void>;
}
/**
 * 延迟执行的扩展查询结果读取器。
 *
 * 一个读取器只对应一次查询执行。调用任何终结操作（包括 `execute()`、结果读取方法或异步迭代）后，不能再次使用该读取器。
 * 不支持并发消费同一个读取器。
 *
 * @example
 * ```ts
 * const reader = conn.query(myStatement);
 * for await (const row of reader) {
 *   console.log(row);
 * }
 * ```
 *
 * @public
 * @since 0.3.0
 */
export interface QueryReader<T extends RowDefined = RowDefined>
  extends AsyncIterable<GetObjectRow<T>>, QueryInfoReader {
  // 不用复复用 GetObjectRow，是为了能直接通过编辑器看到类型明细
  /**
   * 读取并返回所有结果行。
   *
   * @returns 本次查询返回的所有行。
   */
  rows(): Promise<
    {
      [P in T[number] as P[0]]: P[1];
    }[]
  >;
  /**
   * 读取第一行结果。
   *
   * @returns 第一行；查询未返回任何行时为 `null`。
   */
  firstRow(): Promise<
    | {
        [P in T[number] as P[0]]: P[1];
      }
    | null
  >;
  /**
   * 读取完整的查询结果，包括行、字段信息、通知和受影响行数。
   *
   * @returns 本次查询的完整结果。
   */
  results(): Promise<
    QueryResult<{
      [P in T[number] as P[0]]: P[1];
    }>
  >;
  /**
   * 以指定字段的值为键，读取所有行并构建映射。
   *
   * @param key 用作映射键的字段名。
   * @returns 键为字段值、值为对应行的 `Map`。
   */
  map<K extends keyof GetObjectRow<T>>(
    key: K,
  ): Promise<
    Map<
      GetObjectRow<T>[K],
      {
        [P in T[number] as P[0]]: P[1];
      }
    >
  >;

  /**
   * 返回按行读取结果的异步迭代器。
   *
   * @returns 查询行，以及完成时的查询完成信息。
   * @example
   * ```ts
   * for await (const row of query) {
   *   console.log(row);
   * }
   * ```
   */
  [Symbol.asyncIterator](): AsyncGenerator<
    {
      [P in T[number] as P[0]]: P[1];
    },
    QueryResultInfo,
    void
  >;
}

/**
 * @public
 * @since 0.3.0
 */
export interface MultipleQueryInfoReader {
  /**
   * 发起多语句查询并忽略结果集。每个读取器只能执行一次。
   * @returns 查询完成且连接恢复空闲时兑现的 Promise；查询失败或事务未结束时拒绝。
   */
  execute(): Promise<void>;
}
/**
 * 延迟执行的简单查询结果读取器，只能消费一次。
 * @example
 * ```ts
 * const reader = conn.queryMultiple("SELECT 1; SELECT 2");
 * await reader.execute();
 * ```
 *
 * @public
 * @since 0.3.0
 */
export interface MultipleQueryReader<T extends any[] = unknown[]> extends MultipleQueryInfoReader {
  last<R>(): Promise<R>;
  lastResults<T>(): Promise<QueryResult<T>>;
  all(): Promise<T[]>;
  allResults(): Promise<QueryResult<T[number]>[]>;
}
