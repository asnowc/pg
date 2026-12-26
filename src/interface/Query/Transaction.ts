import type { CursorQueryOperation } from "./Cursor.ts";
import type { SingleQueryOperation } from "./Query.ts";

/**
 * 支持创建独占事务的查询操作。
 * @public
 * @since 0.3.0
 */
export interface TransactionQueryOperation {
  /**
   * 开始获取独占连接并发送 BEGIN，立即返回事务对象，不等待服务端确认。
   * @throws 连接不可用、已被事务或游标占用，或连接池已开始关闭。
   */
  begin(mode: TransactionMode): Transaction;
}

/**
 * 独占一条连接的 SQL 事务。提交或回滚后不再可用。
 * 必须结束事务以释放连接。使用 await using 时，尚未结束的事务会尝试回滚。
 * 事务上的游标应先读完或关闭，再结束事务。
 *
 * @example
 * ```ts
 * await using tx = pool.begin("READ COMMITTED");
 * await tx.query(statement).execute();
 * await tx.commit();
 * ```
 * @public
 * @since 0.3.0
 */
export interface Transaction extends SingleQueryOperation, CursorQueryOperation, AsyncDisposable {
  /** 开启事务时请求的隔离级别。 */
  readonly mode: TransactionMode;
  /**
   * 回滚整个事务并释放连接。
   * @returns 服务端完成回滚时兑现；协议或传输失败时拒绝。
   * @throws 事务不可用、已有结束操作，或游标仍占用事务。
   */
  rollback(): Promise<void>;
  /**
   * 提交整个事务并释放连接。
   * @returns 提交完成时兑现；事务此前已失败并被回滚，或结束操作失败时拒绝。
   * @throws 事务不可用、已有结束操作，或游标仍占用事务。
   */
  commit(): Promise<void>;
}

/**
 * 开启事务时可请求的 PostgreSQL 隔离级别。
 * @public
 * @since 0.3.0
 */
export type TransactionMode = "SERIALIZABLE" | "REPEATABLE READ" | "READ COMMITTED" | "READ UNCOMMITTED";
