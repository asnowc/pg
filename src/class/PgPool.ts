import { createPgPoolConnection, PgPoolConnection, transferPgConnection } from "./PgConnection.ts";
import {
  GetObjectRow,
  RowDefined,
  Cursor as ICursor,
  CursorQueryOperation,
  QueryOptions,
  QueryReader as IQueryReader,
  SingleQueryOperation,
  MultipleQueryOperation,
  SqlStatement,
  Transaction as ITransaction,
  TransactionMode,
  TransactionQueryOperation,
  MultipleQueryReader as IMultipleQueryReader,
  MultipleQueryInfoReader,
  SqlStatements,
  QueryInfoReader,
} from "@/interface/Query.ts";
import type { QueryableStatement, QueryableStatements } from "./Queryable.ts";
import {
  checkOptions,
  checkTimeout,
  closeByteStream,
  getMinQueryNumberSession,
  prepareConnection,
  shiftSet,
  TimeoutChecker,
} from "./_impl/Pool.ts";
import type { CreatePoolOptions } from "./_impl/Pool.ts";
import Transaction from "./_impl/Transaction.ts";
import Cursor from "./_impl/Cursor.ts";
import MultipleQueryReader from "./_impl/MultipleQueryReader.ts";
import { PgSession } from "@/protocol.ts";
import QueryReader from "./_impl/QueryReader.ts";
import { PoolCore } from "./_impl/PoolCore.ts";

export type { CreatePoolOptions } from "./_impl/Pool.ts";
/** @public */
export class PgPool
  implements
    SingleQueryOperation,
    MultipleQueryOperation,
    CursorQueryOperation,
    TransactionQueryOperation,
    AsyncDisposable,
    AsyncDisposable
{
  #core: PoolCore;

  /** 连接中的的连接数量 */
  get connectingCount(): number {
    return this.#core.connectingCount;
  }
  /** 已连接的数量，不包含连接中数量。 */
  get totalCount(): number {
    return this.#core.pool.size;
  }
  /** 空闲连接数 */
  get idleCount(): number {
    return this.#core.idle.size;
  }
  /** 可用于流水线的空闲连接数 */
  get pipelineIdleCount(): number {
    return this.#core.idle.size + this.#core.pipeline.size;
  }
  /** 等待队列中的请求数量 */
  get queueLength(): number {
    return this.#core.queueLength;
  }

  /**  如果连接池已开始关闭或已关闭，返回 true。否则返回 false。  */
  get ended(): boolean {
    return this.#core.ended;
  }
  /**  如果连接池是否已完全关闭。  */
  get closed(): boolean {
    return this.#core.closed;
  }

  /**
   * 创建惰性建连的原生连接池。池级查询自动归还连接；事务、游标和 COPY 必须结束或取消。
   * QueryReader 的行会先物化，再归还连接，因此延迟消费结果不会读取其他借用者的数据。
   * @public
   */
  constructor(options: CreatePoolOptions) {
    checkOptions(options);

    this.#maxConnection = options.maxCount ?? 3;
    this.#defaultMaxPipeline = options.defaultMaxPipeline ?? 0;
    const createConn = options.create;
    this.#timeoutChecker = new TimeoutChecker((time) => {
      checkTimeout(this.#core.pool, this.#core.idle, time);
      return this.#core.idle.size > 0 && !this.ended;
    }, options.idleTimeout ?? 0);
    this.#core = new PoolCore(
      () => createConn().then(transferPgConnection),
      options.createRetry ?? 0,
      (session) => this.#onSessionIdle(session),
      () => this.clearTimer(),
    );
  }

  /** 关闭连接池。关闭后不再接受新的连接请求。Promise 在所有连接关闭后完成。 */
  close(): Promise<void> {
    return this.#core.close();
  }
  /** 销毁连接池，立即关闭所有连接并释放资源。 */
  destroy(): void {
    return this.#core.destroy();
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  /** 最大连接数 */
  #maxConnection: number;
  readonly #defaultMaxPipeline: number;
  readonly #timeoutChecker: TimeoutChecker;
  private clearTimer() {
    this.#timeoutChecker.clearTimer();
  }
  #checkCreate() {
    if (this.connectingCount + this.totalCount < this.#maxConnection) this.#core.create();
  }

  #onRelease = (session: PgSession) => {
    if (session.ended) return; // 创建时，已经订阅连接的生命周期，所以这里可以直接丢弃
    if (session.pendingQueyNumber === 0) this.#onSessionIdle(session);
    else this.#core.pipeline.add(session);
  };
  async prepareConnection(number: number) {
    const size = Math.min(number, this.#maxConnection - (this.connectingCount + this.totalCount));
    if (size <= 0) return;
    await prepareConnection(size, () => this.#core.create());
  }

  #onSessionIdle(session: PgSession) {
    let next = this.#core.waitQueueHead;
    if (next) {
      if (next.pipeline) {
        this.#core.pipeline.add(session);
        do {
          this.#core.shiftWaitQueue();
          next.resolve(session);
          next = this.#core.waitQueueHead;
        } while (next && next.pipeline && session.pendingQueyNumber < next.pipeline);
      } else {
        this.#core.shiftWaitQueue();
        next.resolve(session);
        return;
      }
      return;
    }

    if (this.ended) return void closeByteStream(session);
    this.#core.idle.set(session, Date.now());
    this.#timeoutChecker.setTimeIfNoSet();
  }
  #getIdleSession(): PgSession | undefined {
    if (this.ended) throw new Error("Pool is closed");
    if (this.#core.idle.size) return shiftSet(this.#core.idle.keys(), this.#core.idle);
    return undefined;
  }

  #getSession = (): PgSession | Promise<PgSession> => {
    const session = this.#getIdleSession();
    if (session) return session;
    return new Promise((resolve, reject) => {
      this.#core.pushWaitQueue({ resolve, reject });
      this.#checkCreate();
    });
  };
  #getSessionForPipeline(maxPipeline: number): PgSession | Promise<PgSession> {
    const session = this.#getIdleSession();
    if (session) {
      this.#core.pipeline.add(session);
      return session;
    }
    // 对于接受 pipeline 的请求，尝试从 pipeline 中获取最小查询数的 session
    const minSession = getMinQueryNumberSession(this.#core.pipeline, maxPipeline);
    if (minSession) {
      this.#checkCreate();
      return minSession;
    }
    return new Promise((resolve, reject) => {
      this.#core.pushWaitQueue({ pipeline: maxPipeline, resolve, reject });
      this.#checkCreate();
    });
  }

  /** 借用连接；必须 release() 或使用 using / await using 释放。 */
  async borrow(): Promise<PgPoolConnection> {
    const session = await this.#getSession();
    return createPgPoolConnection(session, this.#onRelease);
  }
  query<T extends RowDefined>(queryable: QueryableStatement<T>, options?: PoopQueryOptions): IQueryReader<T>;
  query<T>(queryable: SqlStatement, options?: PoopQueryOptions): QueryInfoReader;
  query<T extends RowDefined>(
    queryable: SqlStatement | QueryableStatement<T>,
    options?: PoopQueryOptions,
  ): IQueryReader<T> {
    const pipeline = options?.maxPipeline ?? this.#defaultMaxPipeline;
    if (pipeline > 1)
      return new QueryReader(
        () => this.#getSessionForPipeline(pipeline),
        (session) => session.queryWriter.sync(),
        queryable,
        options,
      );

    return new QueryReader(
      this.#getSession,
      (session) => {
        session.queryWriter.sync();
        this.#core.pipeline.add(session);
      },
      queryable,
      options,
    );
  }

  begin(mode: TransactionMode): ITransaction {
    return new Transaction(this.#getSession(), this.#onRelease, mode);
  }
  open<T extends RowDefined>(queryable: QueryableStatement<T>, options?: QueryOptions): ICursor<GetObjectRow<T>> {
    return new Cursor<GetObjectRow<T>>(this.#getSession(), this.#onRelease, queryable, options);
  }
  queryMultiple<T extends any[] = unknown[]>(
    queryable: QueryableStatements,
    options?: QueryOptions,
  ): IMultipleQueryReader<T>;
  queryMultiple(queryable: SqlStatements, options?: QueryOptions): MultipleQueryInfoReader;
  queryMultiple<T extends any[] = unknown[]>(
    queryable: QueryableStatements | SqlStatements,
    options?: QueryOptions,
  ): IMultipleQueryReader<T> {
    return new MultipleQueryReader<T>(this.#getSession, this.#onRelease, queryable, options);
  }
}
export type PoopQueryOptions = QueryOptions & {
  maxPipeline?: number;
};
