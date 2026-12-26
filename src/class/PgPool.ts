import { createPgPoolConnection, PgPoolConnection, transferPgConnection } from "./PgConnection.ts";
import {
  RowDefined,
  Cursor as ICursor,
  QueryOptions,
  QueryReader as IQueryReader,
  SqlStatement,
  Transaction as ITransaction,
  TransactionMode,
  MultipleQueryReader as IMultipleQueryReader,
  MultipleQueryInfoReader,
  SqlStatements,
  QueryInfoReader,
  QueryOperation,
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
/**
 * 按需创建 PostgreSQL 连接的连接池。池级查询无需手动归还连接；借用的连接、事务和游标必须释放。await using 离开作用域时会调用 close()。
 * @public
 * @since 0.3.0
 */
export class PgPool implements QueryOperation, AsyncDisposable {
  #core: PoolCore;

  /** 正在创建的连接数量。 */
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
  /** 空闲或已参与池级流水线的连接数量，不代表每条连接都还有流水线名额。 */
  get pipelineIdleCount(): number {
    return this.#core.idle.size + this.#core.pipeline.size;
  }
  /** 等待队列中的请求数量 */
  get queueLength(): number {
    return this.#core.queueLength;
  }

  /** 是否已开始关闭。 */
  get ended(): boolean {
    return this.#core.ended;
  }
  /** 是否已完成关闭流程。 */
  get closed(): boolean {
    return this.#core.closed;
  }

  /**
   * 创建连接池，不立即建连。
   * @throws {RangeError} 连接数、默认流水线深度、重试次数或空闲回收时间超出允许的范围。
   */
  constructor(options: CreatePoolOptions) {
    checkOptions(options);

    this.#maxConnection = options.maxConnections ?? 3;
    this.#defaultMaxPipeline = options.defaultMaxPipeline ?? 0;
    const createConn = options.create;
    this.#timeoutChecker = new TimeoutChecker((time) => {
      checkTimeout(this.#core.pool, this.#core.idle, time);
      return this.#core.idle.size > 0 && !this.ended;
    }, options.idleTimeout ?? 0);
    this.#core = new PoolCore(
      () => createConn().then(transferPgConnection),
      (session) => this.#onSessionIdle(session),
      () => this.clearTimer(),
    );
  }

  /**
   * 停止接受新请求，等待连接结束。请归还借用连接，并结束事务和游标。
   * @returns 关闭完成时兑现；重复调用等待同一次关闭，关闭后再调用不执行新操作。
   */
  close(): Promise<void> {
    return this.#core.close();
  }
  /** 中断现有连接上的操作、销毁连接并拒绝尚在排队的请求。 */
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
  /**
   * 尝试预先建立连接，不超过剩余连接槽位。
   * @param number 要尝试建立的连接数，应为非负整数。
   * @returns 尝试结束时兑现，不表示全部建连成功。
   */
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
    if (this.ended) throw new Error("Pool is closed or closing; it cannot accept new connection requests");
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

  /**
   * 独占借用一条连接；必须调用 release() 或使用 using 释放。
   * @returns 分配到连接时兑现；连接池关闭或建连失败时拒绝。
   */
  async borrow(): Promise<PgPoolConnection> {
    const session = await this.#getSession();
    return createPgPoolConnection(session, this.#onRelease);
  }
  /** 延迟执行单条扩展查询并解码结果行；消费读取器时才获取连接。 */
  query<T extends RowDefined>(
    queryable: QueryableStatement<T>,
    options?: PoolQueryOptions,
  ): IQueryReader<{ [P in T[number] as P[0]]: P[1] }>;
  /** 延迟执行单条扩展查询，只提供完成信息。 */
  query<T>(queryable: SqlStatement, options?: PoolQueryOptions): QueryInfoReader;
  query<T extends RowDefined>(
    queryable: SqlStatement | QueryableStatement<T>,
    options?: PoolQueryOptions,
  ): IQueryReader {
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
        this.#core.pipeline.add(session);
        return waitForSync(session);
      },
      queryable,
      options,
    );
  }

  /**
   * 获取独占连接并开启事务，立即返回事务对象。
   * @throws 连接池不再接受新请求。
   */
  begin(mode: TransactionMode): ITransaction {
    return new Transaction(this.#getSession(), this.#onRelease, mode);
  }
  /**
   * 获取独占连接并准备游标；必须读完或关闭游标。
   * @throws 连接池不再接受新请求，或 SQL 包含 NUL 字节。
   */
  open<T extends RowDefined>(queryable: QueryableStatement<T>, options?: QueryOptions): ICursor<T> {
    return new Cursor<T>(this.#getSession(), this.#onRelease, queryable, options);
  }
  /** 延迟执行简单查询并解码结果行；整批完成且连接空闲后才归还连接。 */
  queryMultiple(queryable: QueryableStatements, options?: QueryOptions): IMultipleQueryReader;
  /** 延迟执行简单查询，不提供结果行解码。 */
  queryMultiple(queryable: SqlStatements, options?: QueryOptions): MultipleQueryInfoReader;
  queryMultiple(queryable: QueryableStatements | SqlStatements, options?: QueryOptions): IMultipleQueryReader {
    return new MultipleQueryReader(this.#getSession, this.#onRelease, queryable, options);
  }
}
/**
 * 连接池上的单条扩展查询选项。
 * @public
 * @since 0.3.0
 */
export type PoolQueryOptions = QueryOptions & {
  /** 覆盖池的默认流水线深度；大于 1 时允许复用繁忙连接，Infinity 不限制。 */
  maxPipeline?: number;
};

function waitForSync(session: PgSession) {
  return new Promise((resolve, reject) => session.queryWriter.sync(resolve, reject));
}
