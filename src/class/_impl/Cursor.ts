import { Cursor as ICursor, QueryOptions, CursorReadResult, RowDefined, GetObjectRow } from "@/interface/Query.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import { MaybePromise, processMaybePromise } from "@internal/AsyncAble.ts";
import { HandleUnavailableError, PgSessionRecoverableError } from "@internal/error.ts";
import { StatementPortal } from "@/protocol.ts";
import type { QueryableStatement } from "../Queryable.ts";
import { PgDatabaseError } from "@/error.ts";
import { ClosingState } from "@internal/ResultState.ts";

export default class Cursor<T extends RowDefined> implements ICursor<T> {
  constructor(
    session: MaybePromise<PgSession>,
    private readonly onRelease: (writer: PgSession) => void,
    queryable: QueryableStatement,
    options: QueryOptions = {},
  ) {
    this.#portal = new StatementPortal(queryable, options);
    const prepare = (session: PgSession) => {
      this.#setState(session);
      session.queryWriter.prepare(this.#portal);
      if (!this.#portal.fields) session.queryWriter.describePortal(this.#portal);
    };
    if (session instanceof Promise) {
      session.then(prepare, (e) => this.#setState(e instanceof Error ? e : new Error(String(e))));
      this.#state = session;
    } else {
      prepare(session);
    }
  }
  readonly #portal: StatementPortal;
  /**
   * Promise: Initializing
   * PgSession: Available
   * ClosingState: Closing
   * undefined: Closed
   * Error: Errored
   */
  #state?: MaybePromise<PgSession> | ClosingState | Error;
  #locked = false;
  #setState(session: undefined | MaybePromise<PgSession> | ClosingState | Error) {
    this.#state = session;
  }
  async #startRead() {
    if (this.#state instanceof PgSession || this.#state instanceof Promise) {
      if (this.#locked)
        throw new HandleUnavailableError("Cursor session is not available: a read or iteration is already in progress");
      this.#locked = true;
      return this.#state;
    }
    if (!this.#state) return;
    if (this.#state instanceof Error) throw new Error("Cursor read failed", { cause: this.#state });
    await this.#state;
  }
  readRows(maxRows: number): Promise<GetObjectRow<T>[]> {
    return this.read(maxRows).then((res) => res.rows);
  }
  rowsRead = 0;
  async read(maxRows: number): Promise<CursorReadResult<GetObjectRow<T>>> {
    checkMaxRow(maxRows);
    const session = await this.#startRead();
    if (!session) {
      return { hasMore: false, rows: [], fields: this.#portal.fields ?? [], notices: [] };
    }
    return await this.#read(maxRows, session).finally(() => void (this.#locked = false));
  }

  /**
   * 如果读取完成，游标会被标记为已完成并释放连接
   * 如果读取发生错误
   *   - 可恢复错误：游标会被标记为错误状态并释放连接
   *   - 不可恢复错误：游标会被销毁，连接也会被销毁
   */
  #read(maxRows: number, session: PgSession): Promise<CursorReadResult<GetObjectRow<T>>> {
    //! 当前并发执行 read 会导致回调被覆盖，所以不能并行 read()，且并行 read 在游标中无意义
    const promise = new Promise<CursorReadResult<GetObjectRow<T>>>((resolve, reject) => {
      const error = this.#portal.error;
      if (error) return reject(error);

      const { queryWriter } = session;
      queryWriter.execute(this.#portal, maxRows);
      queryWriter.flush();
      this.#portal.setListener(
        () => {
          const portal = this.#portal;
          this.rowsRead += portal.rows.length;
          const result = getReadResult(portal, false);
          this.#setCompleted(session, undefined);
          resolve(result);
        },
        reject,
        () => {
          const portal = this.#portal;
          this.rowsRead += portal.rows.length;
          resolve(getReadResult(portal, true));
          portal.resetRows();
        },
      );
    });

    return promise.catch((error) => {
      if (error instanceof PgSessionRecoverableError) {
        this.#setState(error instanceof Error ? error : new Error(String(error)));
        session.queryWriter.sync();
        this.onRelease(session);
      } else {
        this.#destroy(session, error);
      }
      if (error instanceof PgDatabaseError) {
        Error.captureStackTrace(error);
        throw error;
      }
      throw new Error("Cursor read failed", { cause: error });
    });
  }

  async *eachRow(batchRows: number): AsyncGenerator<GetObjectRow<T>> {
    checkMaxRow(batchRows);
    const session = await this.#startRead();
    if (!session) {
      throw new HandleUnavailableError("Cannot iterate a closed cursor");
    }
    let result: CursorReadResult<GetObjectRow<T>>;
    try {
      do {
        result = await this.#read(batchRows, session);
        yield* result.rows;
      } while (result.hasMore);
    } finally {
      this.#locked = false;
      if (!this.closed) await this.#close(session);
    }
  }
  #setCompleted(session: PgSession, result: undefined | Error) {
    this.#setState(result);
    session.queryWriter.sync();
    this.onRelease(session);
  }

  #destroy(session: PgSession, error: unknown) {
    this.#setState(error instanceof Error ? error : new Error(String(error)));
    session.destroy(error);
  }
  get closed() {
    return !(this.#state instanceof PgSession || this.#state instanceof Promise);
  }
  #close(session: MaybePromise<PgSession>): Promise<void> {
    const promise = processMaybePromise(session, (session) => {
      if (this.#locked) {
        const error = new Error("Cannot close the cursor while reading; the connection was destroyed");
        this.#destroy(session, error);
        return Promise.reject(error);
      }
      if (session.sessionError) session.queryWriter.sync(); // parse error 直接 close() 可能会导致这个情况
      return new Promise<void>((resolve, reject) => {
        session.queryWriter.closePortal(this.#portal, resolve, reject);
        session.queryWriter.flush();
      }).then(
        () => this.#setCompleted(session, undefined),
        (e) => {
          this.#destroy(session, e);
          throw new Error("Cursor close failed", { cause: e });
        },
      );
    });
    this.#setState(new ClosingState(promise));
    return promise;
  }

  async close(): Promise<void> {
    if (!this.#state) return;
    if (this.#state instanceof Error)
      throw new Error("Cursor close failed because an earlier cursor operation failed", { cause: this.#state });
    if (this.#state instanceof ClosingState) return await this.#state.promise;
    await this.#close(this.#state);
  }
  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.#state) return;
    if (this.#state instanceof Error) return;
    if (this.#state instanceof ClosingState) return this.#state.promise.catch(() => {});
    await this.#close(this.#state);
  }
}
function checkMaxRow(maxRows: number) {
  if (maxRows <= 0) throw new RangeError("Cursor batch size must be greater than zero");
  if (!Number.isInteger(maxRows)) throw new RangeError("Cursor batch size must be an integer");
  if (maxRows > 0x7fffffff) throw new RangeError("Cursor batch size must not exceed 2147483647");
}
function getReadResult(input: StatementPortal<any>, hasMore: boolean): CursorReadResult<any> {
  return {
    hasMore: hasMore,
    fields: input.fields ?? [],
    notices: input.notices,
    rows: input.rows,
  };
}
