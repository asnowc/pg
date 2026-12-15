import { PreparedStatement } from "@/class/PreparedStatement.ts";

/**
 * 表示可以包含单条 SQL 语句的查询对象
 * @public
 */
export type SqlStatement = string | Uint8Array | PreparedStatement;
/**
 * 表示可以包含多条 SQL 语句的查询对象
 * @public
 */
export type SqlStatements = string | Uint8Array;

/**
 * @public
 * @since 0.3.0
 */
export type FieldInfo = {
  name: string;
  typeOID: number;
  typeSize: number;
  typeModifier: number;
  index: number;
};
/**
 * @public
 * @since 0.3.0
 */
export interface QueryResultInfo {
  /** 当前结果集的受影响行数 */
  rowCount: number | null;
  /**  PostgreSQL 在处理当前结果集时发出的通知。  */
  notices: string[];
  /** 当前结果集的字段元数据。  */
  fields: readonly Readonly<FieldInfo>[];
}
/**
 * @public
 * @since 0.3.0
 */
export interface QueryResult<T> extends QueryResultInfo {
  /** 当前结果集已读取的行。   */
  rows: T[];
}
/**
 * @public
 * @since 0.3.0
 */
export type RowDefined = readonly [string, unknown][];
/**
 * @public
 * @since 0.3.0
 */
export type GetObjectRow<T extends RowDefined> = {
  [P in T[number] as P[0]]: P[1];
};
/**
 * @public
 * @since 0.3.0
 */
export type GetArrayRow<T extends RowDefined> = {
  [K in keyof T]: T[K][1];
};
