import type { QueryableStatement, QueryableStatements } from "@/class/Queryable.ts";
import type { MultipleQueryReader, MultipleQueryInfoReader, QueryReader, QueryInfoReader } from "./QueryReader.ts";
import type { RowDefined, SqlStatement, SqlStatements } from "./Common.ts";
import { PgNoticeFields } from "../protocol.ts";

/**
 * 查询选项。
 *
 * @public
 * @since 0.3.0
 */
export type QueryOptions = {
  /**
   * 结果通知回调，当前查询实现尚不调用。
   * @experimental
   */
  onNotice?: (info: PgNoticeFields) => void;
};

/**
 * 支持扩展查询的操作。
 *
 * @public
 * @since 0.3.0
 */
export interface SingleQueryOperation {
  /**
   * 创建延迟执行的扩展查询。调用本方法不会立即向 PostgreSQL 发送请求；首次消费返回的 `QueryReader` 时才会执行查询。
   * 不能通过该方法开启事务。
   *
   * @returns 单次消费的查询读取器；读取结果时可能因连接状态、数据库或编解码错误而拒绝。
   * @throws 构造查询时发现 SQL 包含 NUL 字节。
   * @example
   * ```ts
   * await conn.query(statement).execute(); // 执行查询并忽略结果
   * const rows = await conn.query(statement).rows();
   * ```
   */
  query<T extends RowDefined>(
    queryable: QueryableStatement<T>,
    options?: QueryOptions,
  ): QueryReader<{ [P in T[number] as P[0]]: P[1] }>;
  /**
   * 使用单条无解码器的语句创建读取器；只能执行或读取完成信息。
   */
  query(queryable: SqlStatement, options?: QueryOptions): QueryInfoReader;
}

/**
 * 支持简单查询的操作。
 *
 * @public
 * @since 0.3.0
 */
export interface MultipleQueryOperation {
  /**
   * 创建延迟执行的简单查询。消费读取器时才发送 SQL，并按语句顺序返回结果集。
   * 整批查询结束时不能留下未结束的事务，否则查询会失败。
   *
   * @param queryable 一条或多条 SQL 语句及其结果列解码器。
   * @returns 可执行查询或读取结果集的单次消费对象。
   * @throws SQL 包含 NUL 字节或内部 SQL 文本不是字符串或 UTF-8 字节。
   */
  queryMultiple(queryable: QueryableStatements, options?: QueryOptions): MultipleQueryReader;
  /** 创建延迟执行的简单查询，不读取结果集。 */
  queryMultiple(queryable: SqlStatements, options?: QueryOptions): MultipleQueryInfoReader;
}
