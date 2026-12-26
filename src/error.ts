import type { PgErrorFields } from "@/interface/protocol.ts";
import { PgSessionRecoverableError } from "./internal/error.ts";

/**
 * 由服务端 ErrorResponse 转换的数据库错误；message 保留服务端消息。
 * @public
 * @since 0.3.0
 */
export class PgDatabaseError extends PgSessionRecoverableError {
  /**
   * 从服务端 ErrorResponse 字段创建数据库错误。
   * @param fields 服务端返回的错误字段；message 同时用作 Error.message。
   * @param options 可选的 cause。
   */
  constructor(fields: PgErrorFields, options?: ErrorOptions) {
    super(fields.message, options);
    this.name = "PgDatabaseError";
    Object.assign(this, fields);
  }
}
export declare interface PgDatabaseError extends PgErrorFields {}

/**
 * PostgreSQL 拒绝登录，或客户端未完成所要求的认证或加密协商。
 * @public
 * @since 0.3.0
 */
export class PgAuthenticationError extends Error {
  /** 已知时提供 SASL 机制名称。 */
  readonly mechanism?: string;
  /**
   * 创建 PostgreSQL 认证错误。
   * @param message 面向调用方的错误消息。
   * @param options 可选的 cause 和服务端 SASL 机制名称。
   */
  constructor(message: string, options?: ErrorOptions & { mechanism?: string }) {
    super(message, options);
    this.name = "PgAuthenticationError";
    this.mechanism = options?.mechanism;
  }
}

/**
 * 前一请求失败，PostgreSQL 因此跳过当前请求；cause 指向导致跳过的数据库错误。
 * @public
 * @since 0.3.0
 */
export class PreviousQueryError extends PgSessionRecoverableError {
  /**
   * 创建表示 PostgreSQL 跳过当前操作的错误。
   * @param options 可选的 cause。
   */
  constructor(options?: ErrorOptions) {
    super("PostgreSQL skipped this operation because a previous query failed", options);
    this.name = "PreviousQueryError";
  }
}
