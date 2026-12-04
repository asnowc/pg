import { Cursor as ICursor, QueryOptions, CursorReadResult } from "@/interface/Query.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { StatementPortal } from "@/protocol.ts";
import { QueryParserResult } from "@/protocol/QueryPortal.ts";
import { TypedSqlStatement } from "../PreparedStatement.ts";
import { PgDatabaseError } from "@/error.ts";

export default class Cursor<T> implements ICursor<T> {
  constructor(
    session: MaybePromise<PgSession>,
    private readonly onRelease: (writer: PgSession) => void,
    queryable: TypedSqlStatement,
    options: QueryOptions = {},
  ) {
    this.#portal = new StatementPortal(queryable, options);
    const prepare = (session: PgSession) => {
      this.#sessionRef = session;
      this.#session = session;
      session.queryWriter.prepare(this.#portal);
    };
    if (session instanceof Promise) {
      session.then(prepare, (e) => {
        this.#clearState({ success: false, error: e });
      });
      this.#sessionRef = session;
      this.#session = session;
    } else {
      prepare(session);
    }
  }
  readonly #portal: StatementPortal;
  /** 如果不存在，表示游标已成功关闭，或连接已销毁 */
  #sessionRef?: MaybePromise<PgSession>;
  /** 如果不存在，表示游标读取中或关闭中，或已释放 */
  #session?: MaybePromise<PgSession>;
  /**
   * undefined: 游标未关闭
   * true: 游标已成功关闭
   * Error|false: 游标关闭失败或读取出现不可恢复的错误
   * Promise<void>: 游标正在关闭中
   */
  #result?: undefined | { success: true } | { success: false; error: unknown };
  /** 游标关闭的 Promise  */
  #closePromise?: Promise<void>;
  #lockSession() {
    if (!this.#session) throw new HandleUnavailableError("Cursor session is not available");
    const session = this.#session;
    this.#session = undefined;
    return session;
  }
  async readRows(maxRows: number): Promise<T[]> {
    const { rows } = await this.read(maxRows);
    return rows;
  }
  rowsRead = 0;
  async read(maxRows: number): Promise<CursorReadResult<T>> {
    if (this.#closePromise) await this.#closePromise;
    if (this.#result) {
      if (!this.#result.success) throw new Error("Cursor read failed", { cause: this.#result.error });
      return { hasMore: false, rows: [], fields: this.#portal.fields ?? [], notices: [] };
    }

    checkMaxRow(maxRows);
    const session = await this.#lockSession();
    const result = await this.#read(maxRows, session);
    this.#session = session;
    return result;
  }
  /**
   * 如果读取完成，游标会被标记为已完成并释放连接
   * 如果读取发生错误
   *   - 可恢复错误：游标会被标记为错误状态并释放连接
   *   - 不可恢复错误：游标会被销毁，连接也会被销毁
   */
  async #read(maxRows: number, session: PgSession): Promise<CursorReadResult<T>> {
    //! 当前并发执行 read 会导致回调被覆盖，所以不能并行 read()，且并行 read 在游标中无意义
    let result: QueryParserResult<any>;
    try {
      result = await new Promise<QueryParserResult<any>>((resolve, reject) => {
        session.queryWriter.execute(this.#portal, maxRows);
        session.queryWriter.flush();
        this.#portal.resolve = resolve;
        this.#portal.reject = reject;
      });
    } catch (error) {
      if (error instanceof PgDatabaseError) {
        Error.captureStackTrace(error);
        this.#clearState({ success: false, error });
        session.queryWriter.sync();
        this.onRelease(session);
      } else {
        error = new Error("Cursor read failed", { cause: error });
        this.#setErrored(session, error);
      }
      throw error;
    }
    this.rowsRead += result.rows.length;
    const readResult = getReadResult(result);
    if (result.completed) {
      if (!this.#closePromise) this.#setCompleted(session);
    }
    return readResult;
  }

  async *eachRow(batchRows: number): AsyncIterable<T> {
    checkMaxRow(batchRows);
    let rows: CursorReadResult<T>;
    const session = await this.#lockSession();
    if (this.closed) throw new HandleUnavailableError("Cursor is closed");
    try {
      do {
        rows = await this.#read(batchRows, session);
        yield* rows.rows;
      } while (!this.closed);
    } finally {
      if (!this.#result) {
        await this.#close();
      }
    }
  }
  #setCompleted(session: PgSession) {
    this.#clearState({ success: true });
    session.queryWriter.sync();
    this.onRelease(session);
  }
  #setErrored(session: PgSession, error: unknown) {
    this.#clearState({ success: false, error: error });
    session.destroy(error);
  }
  #clearState(result: { success: true } | { success: false; error: unknown }) {
    this.#result = result;
    this.#closePromise = undefined;
    this.#session = undefined;
    this.#sessionRef = undefined;
  }

  get closed() {
    return !!(this.#result || this.#closePromise);
  }
  async #close(): Promise<void> {
    if (!this.#sessionRef) return;
    this.#closePromise = processMaybePromise(this.#sessionRef, (session) => {
      return new Promise<void>((resolve, reject) => {
        session.queryWriter.closePortal(this.#portal, resolve, reject);
        session.queryWriter.flush();
      })
        .then(
          () => this.#setCompleted(session),
          (e) => {
            this.#setErrored(session, e);
            throw e;
          },
        )
        .finally(() => {
          this.#closePromise = undefined;
        });
    });
    return this.#closePromise;
  }

  async close(): Promise<void> {
    if (this.#result) {
      if (this.#result.success) return;
      throw new Error("Close failed", { cause: this.#result.error });
    }
    if (this.#closePromise)
      return this.#closePromise.catch((e) => {
        throw new Error("Close failed", { cause: e });
      });
    await this.#close();
  }
  [Symbol.asyncDispose](): Promise<void> {
    if (this.#closePromise) return this.#closePromise.catch(() => {}); //非首轮调用，忽略错误
    return this.#close();
  }
}
function checkMaxRow(maxRows: number) {
  if (maxRows <= 0) throw new RangeError("maxRows must be greater than 0");
  if (!Number.isInteger(maxRows)) throw new RangeError("maxRows must be an integer");
  if (maxRows > 0x7fffffff) throw new RangeError("maxRows must not exceed 0x7fffffff");
}
function getReadResult(input: QueryParserResult): CursorReadResult<any> {
  return { hasMore: !input.completed, fields: input.fields, notices: input.notices, rows: input.rows };
}
