interface PgMessageFieldsBase {
  /** 严重级别；ErrorResponse 与 NoticeResponse 的取值类别不同，也可能是本地化文本。 */
  severityText: string;
  /** 不可本地化的 SQLSTATE 代码。 */
  code: string;
  /** 主要的人类可读错误或通知消息，应准确且简洁（通常一行）。 */
  message: string;
  /** 可选的补充错误详情，可包含多行。 */
  detail?: string;
  /** 可选的处理建议（建议而非事实），可包含多行。 */
  hint?: string;
  /** 原始查询文本中的错误位置；协议以从 1 开始的十进制 ASCII 整数传输，按字符而非字节计数，并转成 number */
  position?: number;
  /** 错误发生时的上下文；通常包含过程语言调用栈及内部查询，每行一项，最近的在前。 */
  where?: string;
  /** 相关对象所在的 schema。 */
  schema?: string;
  /** 相关表名。 */
  table?: string;
  /** 相关列名。 */
  column?: string;
  /** 相关数据类型名。 */
  dataType?: string;
  /** 相关约束名；索引也按约束处理。 */
  constraint?: string;
  /** 报告错误的源代码文件名。 */
  file?: string;
  /** 报告错误的源代码行号。 */
  line?: number;
  /** 报告错误的源代码例程名。 */
  routine?: string;
  internal?: { position: number; query: string };
  unknowns: Record<string, string>;
}

/**
 * PostgreSQL ErrorResponse 字段。对象名称字段只对有限的错误类型提供，彼此不保证同时出现，也不保证指向当前数据库中的对象。
 * @public
 * @since 0.3.0
 * @see https://www.postgresql.org/docs/current/protocol-error-fields.html
 */
export type PgErrorFields = PgMessageFieldsBase & {
  /** 与 severity 含义相同但不本地化；PostgreSQL 9.6 及更高版本生成的消息才提供。 */
  severityCode: "ERROR" | "FATAL" | "PANIC" | string;
};

/**
 * PostgreSQL NoticeResponse 字段。对象名称字段只对有限的错误类型提供，彼此不保证同时出现，也不保证指向当前数据库中的对象。
 * @public
 * @since 0.3.0
 * @see https://www.postgresql.org/docs/current/protocol-error-fields.html
 */
export type PgNoticeFields = PgMessageFieldsBase & {
  /** 与 severity 含义相同但不本地化；PostgreSQL 9.6 及更高版本生成的消息才提供。 */
  severityCode: "WARNING" | "NOTICE" | "DEBUG" | "INFO" | "LOG" | string;
};
