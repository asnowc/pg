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
        this.#isLocked = false;
        return session;
      },
      () => void (this.#isLocked = false),
    );
    this.#session = session;
  }
  #session?: PgSession;
  #isLocked = false;
  #getSession() {
    if (!this.#session) throw new HandleUnavailableError("Session is not available");
    if (this.#isLocked) throw new HandleUnavailableError("Session is locked");
    return this.#session;
  }
  #getSessionSafe() {
    if (!this.#session) throw new HandleUnavailableError("Session is not available");
    return this.#session;
  }
  get processId(): number | null {
    const session = this.#getSessionSafe();
    if (!session) return null;
    return session.processId;
  }
  get closed(): boolean {
    const session = this.#getSessionSafe();
    if (!session) return true;
    return session.ended;
  }
  close(): Promise<void> {
    const session = this.#getSessionSafe();
    if (!session) return Promise.resolve();
    return session.close();
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
  destroy(): void {
    return this.#getSessionSafe()?.destroy();
  }
  static #transferSession(conn: PgConnection): PgSession {
    const session = conn.#getSession();
    conn.#session = undefined;
    return session;
  }
  static #getConnectionSession(conn: PgConnection): PgSession {
    return conn.#getSession();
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
        this.#isLocked = false;
        return session;
      },
      () => void (this.#isLocked = false),
    );
    this.#session = session;
    this.#onRelease = onRelease;
  }

  #session?: PgSession;
  #isLocked = false;
  #onRelease: (session: PgSession) => void;
  #getSessionSafe() {
    if (!this.#session) throw new HandleUnavailableError("Session is not available");
    return this.#session;
  }
  #getSession() {
    if (!this.#session) throw new HandleUnavailableError("Session is not available");
    if (this.#isLocked) throw new HandleUnavailableError("Session is locked");
    return this.#session;
  }
  get processId(): number | null {
    const session = this.#getSessionSafe();
    if (!session) return null;
    return session.processId;
  }
  release(): void {
    const session = this.#getSession();
    this.#session = undefined;
    this.#onRelease(session);
  }
  get released(): boolean {
    return !this.#getSessionSafe();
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
