import type { PgSession } from "@/protocol.ts";
import { ConnectionSource, PgConnectOptions } from "@/interface/Connection.ts";
import { connectPgSession } from "@/protocol/connect_session.ts";
import { QueryOperation } from "./_impl/QueryOperation.ts";
import { HandleUnavailableError } from "@internal/error.ts";

export let createPgConnection: (session: PgSession) => PgConnection;
export let transferPgConnection: (operation: PgConnection) => PgSession;
export let getConnectionSession: (operation: PgConnection) => PgSession;

/**
 * 独立的 PostgreSQL 连接。由调用方关闭；await using 离开作用域时会调用 close()。事务或游标持有连接期间不能从原句柄发起新查询。
 * @public
 * @since 0.3.0
 */
export class PgConnection extends QueryOperation implements AsyncDisposable {
  private constructor(session: PgSession) {
    super(
      () => this.#getSession(),
      () => {
        const session = this.#getSession();
        this.#isLocked = true;
        return session;
      },
      () => void (this.#isLocked = false),
    );
    this.#session = session;
    this.processId = session.processId;
  }
  #session?: PgSession;
  #isLocked = false;
  #getSession() {
    if (!this.#session) throw new HandleUnavailableError("Connection no longer owns a PostgreSQL session");
    if (this.#isLocked)
      throw new HandleUnavailableError("Connection is in use by a transaction, cursor, or simple query");
    return this.#session;
  }
  /** 服务端进程 ID；未收到进程信息时为 null。 */
  readonly processId: number | null;
  /** 是否已开始关闭或已不再持有连接。 */
  get ended(): boolean {
    if (!this.#session) return true;
    return this.#session.ended;
  }
  /** 是否已结束或已不再持有连接。 */
  get closed(): boolean {
    if (!this.#session) return true;
    return this.#session.closed;
  }
  /**
   * 发起关闭；关闭后的连接不得再次使用。
   * @returns 传输关闭时兑现，关闭失败时拒绝。重复调用等待正在进行的关闭，关闭后再调用不执行新操作。
   */
  close(): Promise<void> {
    if (!this.#session) return Promise.resolve();
    return this.#session.close();
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
  /** 立即销毁连接，使待处理查询失败；重复调用无效。 */
  destroy(): void {
    if (!this.#session) return;
    this.#session.destroy();
    this.#session = undefined;
  }
  static #transferSession(conn: PgConnection): PgSession {
    const session = conn.#getSession();
    conn.#session = undefined;
    return session;
  }
  static #getConnectionSession(conn: PgConnection): PgSession {
    if (!conn.#session) throw new HandleUnavailableError("Connection no longer owns a PostgreSQL session");
    return conn.#session;
  }
  /**
   * 在既有传输上协商加密并登录 PostgreSQL。成功后由返回的连接管理传输；
   * 如果连接失败，调用方应确保原传输已关闭。
   * @returns 认证完成且服务端就绪时兑现；TLS、认证、协议或传输失败时拒绝。
   */
  static async connect<T extends ConnectionSource>(source: T, options: PgConnectOptions<T>): Promise<PgConnection> {
    const session = await connectPgSession(source, options);
    return new PgConnection(session);
  }
  static {
    createPgConnection = (session) => {
      return new this(session);
    };
    transferPgConnection = (operation) => {
      return this.#transferSession(operation);
    };
    getConnectionSession = (operation) => {
      return this.#getConnectionSession(operation);
    };
  }
}

export let createPgPoolConnection: (session: PgSession, onRelease: (session: PgSession) => void) => PgPoolConnection;
export let getPoolConnectionSession: (operation: PgPoolConnection) => PgSession;
/**
 * 从连接池独占借出的连接。通过 using 或 release() 归还；应先结束关联的事务或游标。
 * @public
 * @since 0.3.0
 */
export class PgPoolConnection extends QueryOperation implements Disposable {
  private constructor(session: PgSession, onRelease: (session: PgSession) => void) {
    super(
      () => this.#getSession(),
      () => {
        const session = this.#getSession();
        this.#isLocked = true;
        return session;
      },
      () => void (this.#isLocked = false),
    );
    this.#session = session;
    this.#onRelease = onRelease;
    this.processId = session.processId;
  }

  #session?: PgSession;
  #isLocked = false;
  #onRelease: (session: PgSession) => void;
  #getSession() {
    if (!this.#session) throw new HandleUnavailableError("Connection no longer owns a PostgreSQL session");
    if (this.#isLocked)
      throw new HandleUnavailableError("Connection is in use by a transaction, cursor, or simple query");
    return this.#session;
  }
  /** 服务端进程 ID；未收到进程信息时为 null。 */
  readonly processId: number | null;
  /** 归还连接；归还后不得使用该句柄。重复调用无效。 */
  release(): void {
    if (!this.#session) return;
    const session = this.#session;
    this.#session = undefined;
    this.#onRelease(session);
  }
  /** 立即销毁连接，使待处理查询失败；重复调用无效。 */
  destroy(): void {
    if (!this.#session) return;
    const session = this.#session;
    this.#session = undefined;
    session.destroy();
    this.#onRelease(session);
  }
  /** 此借用句柄是否已归还或销毁。 */
  get released(): boolean {
    return !this.#session;
  }

  [Symbol.dispose](): void {
    return this.release();
  }
  static #getConnectionSession(conn: PgPoolConnection): PgSession {
    return conn.#getSession();
  }
  static {
    createPgPoolConnection = (session, onRelease) => {
      return new PgPoolConnection(session, onRelease);
    };
    getPoolConnectionSession = (operation) => {
      return this.#getConnectionSession(operation);
    };
  }
}
