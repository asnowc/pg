import { TypedSqlStatement } from "@/class/PreparedStatement.ts";
import type { MultipleQueryReader, MultipleQueryInfoReader, QueryReader, QueryInfoReader } from "./QueryReader.ts";
import type { SqlStatement, SqlStatements, FieldInfo } from "./Common.ts";
import { PgColumnDataDecoder } from "../pg_data_decoder.ts";

/**
 * 扩展查询的解码选项。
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
   * await conn.query(sql); // 执行查询并忽略结果
   * const rows = await conn.query(sql).getRows();
   * ```
   */
  query<T>(queryable: TypedSqlStatement<T>, options?: QueryOptions): QueryReader<T>;
  /**
   * 这不会返回行数据
   */
  query(queryable: SqlStatement, options?: QueryOptions): QueryInfoReader;
}

/**
 * @public
 * @since 0.3.0
 */
export type MultipleQueryOptions = QueryOptions & {
  getResultDecoder?: (field: FieldInfo) => PgColumnDataDecoder;
};

/**
 * 支持简单查询的操作。
 *
 * @public
 * @since 0.3.0
 */
export interface MultipleQueryOperation {
  /**
   * 执行简单查询，并按 PostgreSQL 返回的每个结果集依次产生读取器。
   * 改方法执行结束后不能处于事务中，否则抛出异常
   * 改方法定义为独立的查询操作，不应依赖多个查询的上下文。
   *
   * @param queryable 一条或多条 SQL 语句。
   * @returns 按结果集顺序产生读取器的异步可迭代对象。
   * @since 0.3.0
   */
  queryMultiple<T extends any[] = unknown[]>(
    queryable: SqlStatements,
    options: MultipleQueryOptions & {
      getResultDecoder: (field: FieldInfo) => PgColumnDataDecoder;
    },
  ): MultipleQueryReader<T>;
  queryMultiple(queryable: SqlStatements, options?: QueryOptions): MultipleQueryInfoReader;
}
