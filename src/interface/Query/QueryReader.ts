import type { QueryResultInfo, QueryResult } from "./Common.ts";

/**
 * 单条查询的完成信息读取器，不读取结果行。每个读取器只能消费一次；
 * 查询失败、连接不可用或重复消费时，终结操作拒绝。
 *
 * @public
 * @since 0.3.0
 */
export interface QueryInfoReader {
  /** 查询完成后返回命令报告的行数；服务端未报告时返回 0。 */
  rowCount(): Promise<number>;
  /** 查询完成后返回字段、通知与命令报告的行数；未描述结果列时 fields 为空数组。 */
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
 * 不支持并发消费同一个读取器。除 firstRow() 外，需要结果行的方法会先缓冲全部结果行。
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
export interface QueryReader<T = unknown> extends QueryInfoReader {
  // 不用复复用 GetObjectRow，是为了能直接通过编辑器看到类型明细
  /**
   * 读取并返回所有结果行。
   *
   * @returns 本次查询返回的所有行。
   */
  rows(): Promise<T[]>;
  /**
   * 读取第一行结果。
   *
   * @returns 读取第一行并关闭查询结果后兑现；没有行时返回 null。
   */
  firstRow(): Promise<T | null>;
  /**
   * 查询完成后返回唯一结果行。
   * @throws 结果不是恰好一行时以错误拒绝。
   */
  row(): Promise<T>;

  /**
   * 读取完整的查询结果，包括行、字段信息、通知和受影响行数。
   *
   * @returns 本次查询的完整结果。
   */
  results(): Promise<QueryResult<T>>;
  /** 查询完成后逐行调用回调并返回累积值；回调抛出的错误会拒绝结果。 */
  reduce<R>(callback: (accumulator: R, row: T) => R, initialValue: R): Promise<R>;

  /**
   * 返回按行读取结果的异步迭代器。
   *
   * @returns 查询完成后依次产出缓存行；迭代结束值为查询完成信息。提前退出只停止产出，不取消查询。
   * @example
   * ```ts
   * for await (const row of query) {
   *   console.log(row);
   * }
   * ```
   */
  [Symbol.asyncIterator](): AsyncGenerator<T, QueryResultInfo, void>;
}

/**
 * 执行多语句查询并忽略结果行的单次消费读取器。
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
 * 延迟执行的简单查询结果读取器，只能消费一次；缓存所有结果集，直到整批查询完成且连接恢复空闲才兑现。
 * @example
 * ```ts
 * const reader = conn.queryMultiple("SELECT 1; SELECT 2");
 * await reader.execute();
 * ```
 *
 * @public
 * @since 0.3.0
 */
export interface MultipleQueryReader extends MultipleQueryInfoReader {
  /** 返回最后一个结果集的行；查询失败时拒绝。 */
  last<T>(): Promise<T>;
  /** 返回最后一个结果集的行和完成信息；查询失败时拒绝。 */
  lastResults<T>(): Promise<QueryResult<T>>;
  /** 按 SQL 语句顺序返回各结果集的行；查询失败时拒绝。 */
  all<T extends any[]>(): Promise<T[]>;
  /** 返回各结果集的行和完成信息。查询失败时拒绝；重复消费时可能同步抛出。 */
  allResults<T extends any[]>(): Promise<QueryResult<T[number]>[]>;
}
