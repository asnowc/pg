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
export type SqlStatements = string | Uint8Array | Blob;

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
  /** 当前结果集的受影响行数；结果尚未完成时为 `null`。 */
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
