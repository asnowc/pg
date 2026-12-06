import type { PgSession } from "@/protocol.ts";
import { ConnectionSource, PgConnectOptions } from "@/interface/Connection.ts";
import { connectPgSession } from "@/protocol/connect_session.ts";
import { SingleQueryOperation } from "@/interface/Query.ts";
import { QueryOperation } from "@/class/QueryOperation.ts";
import { HandleUnavailableError } from "@/internal/error.ts";

export let createPgConnection: (session: PgSession) => PgConnection;
export let transferPgConnection: (operation: PgConnection) => PgSession;
export let getConnectionSession: (operation: PgConnection) => PgSession;

/**
 * @public
 */
export class PgConnection extends QueryOperation implements AsyncDisposable, SingleQueryOperation {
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
    if (!this.#session) throw new HandleUnavailableError("Session is not available");
    if (this.#isLocked) throw new HandleUnavailableError("Session is locked");
    return this.#session;
  }
  readonly processId: number | null;
  get ended(): boolean {
    if (!this.#session) return true;
    return this.#session.ended;
  }
  get closed(): boolean {
    if (!this.#session) return true;
    return this.#session.closed;
  }
  /** 关闭连接。如果存在正则查询的操作，会被中断 */
  close(): Promise<void> {
    if (!this.#session) return Promise.resolve();
    return this.#session.close();
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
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
    if (!conn.#session) throw new HandleUnavailableError("Session is not available");
    return conn.#session;
  }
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
 * @public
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
    if (!this.#session) throw new HandleUnavailableError("Session is not available");
    if (this.#isLocked) throw new HandleUnavailableError("Session is locked");
    return this.#session;
  }
  readonly processId: number | null;
  release(): void {
    if (!this.#session) return;
    const session = this.#session;
    this.#session = undefined;
    this.#onRelease(session);
  }
  destroy(): void {
    if (!this.#session) return;
    const session = this.#session;
    this.#session = undefined;
    session.destroy();
    this.#onRelease(session);
  }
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
