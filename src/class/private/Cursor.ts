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
    this.#session = session;
    const prepare = (session: PgSession) => {
      this.#session = session;
      session.queryWriter.prepare(this.#portal);
    };
    if (session instanceof Promise) {
      session.then(prepare, (e) => {
        this.#result = e instanceof Error ? e : new Error(e);
      });
      this.#session = session;
    } else {
      prepare(session);
    }
  }
  #portal: StatementPortal;
  /** 如果不存在，表示游标已关闭或正在关闭（持有连接已释放） */
  #session: MaybePromise<PgSession>;
  #result?: Promise<void> | undefined | true | Error;

  async readRows(maxRows: number): Promise<T[]> {
    const { rows } = await this.read(maxRows);
    return rows;
  }
  rowsRead = 0;
  async read(maxRows: number): Promise<CursorReadResult<T>> {
    if (this.#result === true || this.#result instanceof Promise)
      return { hasMore: false, rows: [], fields: this.#portal.fields ?? [], notices: [] };
    if (this.#result instanceof Error) throw this.#result;

    checkMaxRow(maxRows);
    return processMaybePromise(this.#session, (session) => this.#read(maxRows, session));
  }
  #reading: boolean = false;
  async #read(maxRows: number, session: PgSession): Promise<CursorReadResult<T>> {
    if (this.#reading) throw new Error("Concurrent read is not allowed"); //! 当前并发执行 read 会导致回调被覆盖，所以不能并行 read()，且并行 read 在游标中无意义
    this.#reading = true;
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
        this.#result = error;
        this.#release(session);
      } else {
        error = new Error("Cursor read failed", { cause: error });
        this.#destroy(session, error);
      }
      throw error;
    } finally {
      this.#reading = false;
    }
    this.rowsRead += result.rows.length;
    if (result.completed) {
      this.#result = true;
      this.#release(session);
      return {
        hasMore: false,
        fields: result.fields,
        notices: result.notices,
        rows: result.rows,
      };
    } else {
      return { hasMore: true, rows: result.rows, fields: result.fields, notices: result.notices };
    }
  }
  async *eachRow(batchRows: number): AsyncIterable<T> {
    checkMaxRow(batchRows);
    let rows: CursorReadResult<T>;
    const session = await this.#session;
    if (this.closed) throw new HandleUnavailableError("Cursor is closed");
    do {
      rows = await this.#read(batchRows, session);
      yield* rows.rows;
    } while (!this.closed);
  }
  #release(session: PgSession) {
    session.queryWriter.sync();
    this.onRelease(session);
  }
  #destroy(session: PgSession, error: unknown) {
    this.#result = error instanceof Error ? error : new Error(String(error));
    session.destroy(error);
  }
  get closed() {
    return !!this.#result;
  }
  #close(session: PgSession): Promise<void> {
    this.#result = new Promise<void>((resolve, reject) => {
      session.queryWriter.closePortal(
        this.#portal,
        () => {
          resolve();
          this.#result = true;
          this.#release(session);
        },
        (e) => {
          reject(e);
          this.#destroy(session, e);
        },
      );
      session.queryWriter.flush();
    });
    return this.#result;
  }

  async close(): Promise<void> {
    if (this.#result === true) return;
    if (this.#result instanceof Promise) return this.#result;
    if (this.#result instanceof Error) throw this.#result;
    await processMaybePromise(this.#session, (session) => this.#close(session));
  }
  async [Symbol.asyncDispose](): Promise<void> {
    if (this.#result === true || this.#result instanceof Error) return;
    if (this.#result instanceof Promise) return this.#result.catch(() => {});
    return processMaybePromise(this.#session, (session) => {
      if (session.closed) return;
      return this.#close(session);
    });
  }
}
function checkMaxRow(maxRows: number) {
  if (maxRows <= 0) throw new RangeError("maxRows must be greater than 0");
  if (!Number.isInteger(maxRows)) throw new RangeError("maxRows must be an integer");
  if (maxRows > 0x7fffffff) throw new RangeError("maxRows must not exceed 0x7fffffff");
}
