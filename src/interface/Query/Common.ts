import { PreparedStatement } from "@/class/PreparedStatement.ts";
import { PgNoticeFields } from "@/interface/protocol.ts";

/**
 * 表示可以包含单条 SQL 语句；字节数组应使用 UTF-8 编码。
 * @public
 * @since 0.3.0
 */
export type SqlStatement = string | Uint8Array | PreparedStatement;
/**
 * 表示可以包含一条或多条 SQL 文本；字节数组应使用 UTF-8 编码。
 * @public
 * @since 0.3.0
 */
export type SqlStatements = string | Uint8Array;

/**
 * 服务端描述的结果列元数据。
 * @public
 * @since 0.3.0
 */
export type FieldInfo = {
  /** 列名 */
  name: string;
  /** PostgreSQL 数据类型的 OID。 */
  typeOID: number;
  /** PostgreSQL 类型在当前服务端中的长度；变长类型可能为 -1。 */
  typeSize: number;
  /** PostgreSQL 类型修饰值；没有修饰时通常为 -1。 */
  typeModifier: number;
  /** 结果集中从 0 开始的列索引。 */
  index: number;
};
/**
 * 一个结果集的完成信息。
 * @public
 * @since 0.3.0
 */
export interface QueryResultInfo {
  /** 命令完成标签中的行数；未报告行数时为 null。 */
  rowCount: number | null;
  /** 结果通知列表。当前实现不填充此列表。 */
  notices: PgNoticeFields[];
  /** 服务端返回的列描述；没有列描述时为空数组。 */
  fields: readonly Readonly<FieldInfo>[];
}
/**
 * 包含结果行和完成信息的结果集。
 * @public
 * @since 0.3.0
 */
export interface QueryResult<T> extends QueryResultInfo {
  /** 当前结果集已读取的行。 */
  rows: T[];
}
/**
 * 用有序的列名及值类型对描述查询行。
 * @public
 * @since 0.3.0
 */
export type RowDefined = readonly [string, unknown][];
/**
 * 从列定义推导对象行的类型。
 * @public
 * @since 0.3.0
 */
export type GetObjectRow<T extends RowDefined> = {
  [P in T[number] as P[0]]: P[1];
};
/**
 * 从列定义推导按列顺序排列的元组类型。
 * @public
 * @since 0.3.0
 */
export type GetArrayRow<T extends RowDefined> = {
  [K in keyof T]: T[K][1];
};
