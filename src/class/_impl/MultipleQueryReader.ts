import {
  MultipleQueryReader as IMultipleQueryReader,
  SqlStatements,
  MultipleQueryOptions,
  QueryResult,
} from "@/interface/Query.ts";
import { processMaybePromise } from "@/internal/AsyncAble.ts";
import { MultipleStatementPortal, PgSession, PgTransactionStatus } from "@/protocol.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { GetPgSession } from "./QueryReader.ts";

export default class MultipleQueryReader<T extends any[] = unknown[]> implements IMultipleQueryReader<T> {
  constructor(
    getSession: GetPgSession,
    onRelease: (session: PgSession) => void,
    queryable: SqlStatements,
    options?: MultipleQueryOptions,
  ) {
    this.#getSession = getSession;
    this.#onRelease = onRelease;
    this.#portal = new MultipleStatementPortal(queryable, options);
  }
  #portal: MultipleStatementPortal;
  #getSession?: GetPgSession;
  #onRelease: (session: PgSession) => void;
  private getSession<T>(exec: (session: PgSession) => T) {
    if (!this.#getSession) {
      throw new HandleUnavailableError("MultipleQueryReader session is not available");
    }
    const session = this.#getSession();
    this.#getSession = undefined;
    return processMaybePromise(session, exec);
  }
  async all(): Promise<T[]> {
    const results = await this.allResults();
    return results.map((result) => result.rows) as T;
  }
  #query(session: PgSession) {
    return new Promise((resolve, reject) => {
      session.queryWriter.query(
        this.#portal,
        (status) => {
          if (status === PgTransactionStatus.Idle) {
            resolve(undefined);
          } else {
            const error = new TransactionNotIdleError();
            session.destroy(error);
            reject(error);
          }
          this.#onRelease(session);
        },
        reject,
      );
    });
  }
  allResults(): Promise<QueryResult<T[number]>[]> {
    return this.getSession((session) => {
      return new Promise<QueryResult<T[number]>[]>((resolve, reject) => {
        const items: QueryResult<any>[] = [];
        this.#portal.setListener((rowCount) => {
          const { rows, fields = [], notices = [] } = this.#portal;
          items.push({ rowCount, fields, notices, rows });
        }, reject);
        this.#query(session).then(() => resolve(items), reject);
      });
    });
  }
  async last<R>(): Promise<R> {
    const results = await this.allResults();
    return results[results.length - 1].rows as R;
  }
  lastResults<T>(): Promise<QueryResult<T>> {
    return this.getSession((session) => {
      return new Promise<QueryResult<T>>((resolve, reject) => {
        let last: QueryResult<any> | undefined;
        this.#portal.setListener((rowCount) => {
          const { rows, fields = [], notices = [] } = this.#portal;
          last = { rowCount, fields, notices, rows };
        }, reject);
        this.#query(session).then(() => {
          if (!last) return reject(new Error("No results returned"));
          return resolve(last);
        }, reject);
      });
    });
  }
  then<T>(onfulfilled?: (data: undefined) => T, onrejected?: (reason: unknown) => void): Promise<T>;
  then(onfulfilled?: (data: undefined) => unknown, onrejected?: (reason: unknown) => void): Promise<unknown> {
    return this.getSession((session) => {
      return new Promise<undefined>((resolve, reject) => {
        this.#portal.skipDecodeRow();
        this.#portal.setListener(undefined, reject);
        this.#query(session).then(() => resolve(undefined), reject);
      }).then(onfulfilled, onrejected);
    });
  }
}
class TransactionNotIdleError extends Error {
  constructor() {
    super("Transaction not idle after MultipleQueryReader operation");
  }
}
