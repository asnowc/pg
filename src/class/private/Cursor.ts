import { Cursor as ICursor, QueryOptions, CursorQueryResult, CursorReadResult } from "@/interface/Query.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { StatementPortal } from "@/protocol.ts";
import { QueryParserResult } from "@/protocol/QueryPortal.ts";
import { TypedSqlStatement } from "../PreparedStatement.ts";

export default class Cursor<T> implements ICursor<T> {
  constructor(
    session: MaybePromise<PgSession>,
    private readonly onRelease: (writer: PgSession) => void,
    queryable: TypedSqlStatement,
    options: QueryOptions = {},
  ) {
    this.#portal = new StatementPortal(queryable, options);
    const prepare = (session: PgSession) => {
      const { queryWriter } = session;
      this.#session = session;
      queryWriter.prepare(this.#portal);
      return session;
    };
    if (session instanceof Promise) {
      session.catch(() => {});
      this.#session = session.then(prepare);
    } else {
      this.#session = prepare(session);
    }
  }
  #session?: MaybePromise<PgSession>;
  #getSession() {
    if (!this.#session) throw new HandleUnavailableError("Cursor is closed");
    return this.#session;
  }
  #portal: StatementPortal;
  async readRows(maxRows: number): Promise<T[]> {
    if (!this.#session) return [];
    checkMaxRow(maxRows);
    const { rows } = await this.#read(maxRows, this.#session);
    return rows;
  }
  rowsRead = 0;
  async read(maxRows: number): Promise<CursorQueryResult<T> | CursorReadResult<T>> {
    checkMaxRow(maxRows);
    return this.#read(maxRows, this.#getSession());
  }
  async #read(maxRows: number, session: MaybePromise<PgSession>): Promise<CursorQueryResult<T> | CursorReadResult<T>> {
    const result = await processMaybePromise(session, ({ queryWriter }) => {
      return new Promise<QueryParserResult<any>>((resolve, reject) => {
        queryWriter.execute(this.#portal, maxRows);
        queryWriter.flush();
        //TODO: 当前并发执行 read 会导致回调被覆盖，需要支持并发 execute
        this.#portal.resolve = (data) => {
          resolve(data);
        };
        this.#portal.reject = (error) => {
          reject(error);
          this.#ended = this.close();
          this.#ended.catch(() => {});
        };
      });
    });
    this.rowsRead += result.rows.length;
    if (result.completed) {
      const session = this.#session as PgSession;
      session.queryWriter.sync();
      this.#ended = true;
      this.#release(session);
      return {
        hasMore: false,
        fields: result.fields,
        notices: result.notices,
        rowCount: result.rowCount,
        rows: result.rows,
      };
    } else {
      return { hasMore: true, rows: result.rows, fields: result.fields };
    }
  }
  async *eachRow(batchRows: number): AsyncIterable<T> {
    checkMaxRow(batchRows);
    let rows: CursorQueryResult<T> | CursorReadResult<T>;
    const session = this.#getSession();
    try {
      do {
        rows = await this.#read(batchRows, session);
        yield* rows.rows;
      } while (this.#session);
    } finally {
      if (!this.#ended) await this.close();
    }
  }
  #release(session: PgSession) {
    this.#session = undefined;
    this.onRelease(session);
  }
  #ended?: Promise<void> | undefined | true;
  async close(): Promise<void> {
    if (this.#ended == undefined) {
      this.#ended = processMaybePromise(this.#getSession(), (session) => {
        return new Promise<void>((resolve, reject) => {
          session.queryWriter.closePortal(this.#portal, resolve, reject);
          session.queryWriter.sync();
          this.#release(session);
        });
      });
    }
    await this.#ended;
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}
function checkMaxRow(maxRows: number) {
  if (maxRows <= 0) throw new RangeError("maxRows must be greater than 0");
  if (!Number.isInteger(maxRows)) throw new RangeError("maxRows must be an integer");
  if (maxRows > 0x7fffffff) throw new RangeError("maxRows must not exceed 0x7fffffff");
}
