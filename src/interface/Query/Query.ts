import type { QueryableStatement, QueryableStatements } from "@/class/Queryable.ts";
import type { MultipleQueryReader, MultipleQueryInfoReader, QueryReader, QueryInfoReader } from "./QueryReader.ts";
import type { FieldInfo, SqlStatement, SqlStatements } from "./Common.ts";
import type { PgColumnDataDecoder } from "../pg_data_decoder.ts";

/**
 * 查询选项。
 *
 * @public
 * @since 0.3.0
 */
export type QueryOptions = {
  /**
   * @since 0.3.0
   */
  onNotice?: (info: { notice: string }) => void;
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
   * @param queryable 单条 SQL 语句。
   * @example
   * ```ts
   * await conn.query(statement).execute(); // 执行查询并忽略结果
   * const rows = await conn.query(statement).rows();
   * ```
   */
  query<T>(queryable: QueryableStatement<T>, options?: QueryOptions): QueryReader<T>;
  /**
   * 这不会返回行数据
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
   * @since 0.3.0
   */
  queryMultiple<T extends any[] = unknown[]>(
    queryable: QueryableStatements,
    options?: QueryOptions,
  ): MultipleQueryReader<T>;
  /** 创建延迟执行的简单查询，不读取结果集。 */
  queryMultiple(queryable: SqlStatements, options?: QueryOptions): MultipleQueryInfoReader;
}
