import type { CursorQueryOperation } from "./Query/Cursor.ts";
import type { MultipleQueryOperation, SingleQueryOperation } from "./Query/Query.ts";
import type { TransactionQueryOperation } from "./Query/Transaction.ts";

export * from "./Query/Cursor.ts";
export * from "./Query/QueryCopy.ts";
export * from "./Query/Query.ts";
export * from "./Query/QueryReader.ts";
export * from "./Query/Common.ts";
export * from "./Query/Transaction.ts";
/**
 * 可由查询对象实现的查询、事务和游标操作集合。
 * @public
 * @since 0.3.0
 */
export interface QueryOperation
  extends MultipleQueryOperation, SingleQueryOperation, CursorQueryOperation, TransactionQueryOperation {}

/** 可由连接实现的异步 PostgreSQL 消息监听接口；原生连接目前尚未接入异步消息分发。
 *
 * @public
 * @since 0.3.0
 * @experimental 原生连接当前不会分发异步消息。
 */
export interface PgListenable {
  /** 注册事件监听器；只有实现方分发相应事件时才会调用。 */
  listen(event: string, listener: (...args: any[]) => void): void;
  /** 移除已注册的消息监听器。 */
  unListen(event: string, listener: (...args: any[]) => void): void;
  /** 分发消息；当前原生连接尚未接入异步消息分发。 */
  notify(event: string, ...args: any[]): void;
}
