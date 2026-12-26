import {
  MultipleQueryReader as IMultipleQueryReader,
  SqlStatements,
  QueryOptions,
  QueryResult,
} from "@/interface/Query.ts";
import { processMaybePromise } from "@internal/AsyncAble.ts";
import { MultipleStatementPortal, PgSession, PgTransactionStatus, PortalSuccessResult } from "@/protocol.ts";
import { HandleUnavailableError } from "@internal/error.ts";
import { GetPgSession } from "./QueryReader.ts";
import { PgDatabaseError } from "@/error.ts";
import { QueryableStatements } from "../Queryable.ts";

export default class MultipleQueryReader implements IMultipleQueryReader {
  constructor(
    getSession: GetPgSession,
    onRelease: (session: PgSession) => void,
    queryable: QueryableStatements | SqlStatements,
    options?: QueryOptions,
  ) {
    this.#getSession = getSession;
    this.#onRelease = onRelease;
    if (typeof queryable === "string" || queryable instanceof Uint8Array) {
      this.#portal = new MultipleStatementPortal(queryable, options);
    } else {
      this.#portal = new MultipleStatementPortal(queryable.statements, {
        decoder: queryable.getDecoder,
        onNotice: options?.onNotice,
      });
    }
  }
  #portal: MultipleStatementPortal;
  #getSession?: GetPgSession;
  #onRelease: (session: PgSession) => void;
  private getSession<T>(exec: (session: PgSession) => T) {
    if (!this.#getSession) {
      throw new HandleUnavailableError(
        "MultipleQueryReader has already been consumed; create a new reader to execute again",
      );
    }
    const session = this.#getSession();
    this.#getSession = undefined;
    return processMaybePromise(session, exec);
  }
  async all<T extends any[]>(): Promise<T[]> {
    const results = await this.allResults<T>();
    return results.map((result) => result.rows) as T[];
  }
  #query(session: PgSession, onComplete?: (result: PortalSuccessResult) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let portalError: unknown;
      this.#portal.setListener(onComplete, (error) => (portalError = error));
      /** 简单查询无需 Sync。 回调是 sync 的不是 简单查询的回调 */
      session.queryWriter.query(
        this.#portal,
        (status) => {
          if (status === PgTransactionStatus.Idle) {
            if (portalError !== undefined) reject(portalError);
            else resolve();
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
  allResults<T extends any[]>(): Promise<QueryResult<T[number]>[]> {
    return this.getSession((session) => {
      const items: QueryResult<any>[] = [];
      return this.#query(session, (rowCount) => {
        const { rows, fields = [], notices = [] } = this.#portal;
        items.push({ rowCount, fields, notices, rows });
      })
        .then(() => items)
        .catch(rewriteError);
    });
  }
  async last<R>(): Promise<R> {
    const results = await this.allResults();
    return results[results.length - 1].rows as R;
  }
  async lastResults<T>(): Promise<QueryResult<T>> {
    const results = await this.allResults();
    return results[results.length - 1] as QueryResult<T>;
  }
  async execute(): Promise<void> {
    await this.getSession((session) => {
      this.#portal.skipDecodeRow();
      return this.#query(session).catch(rewriteError);
    });
  }
}
class TransactionNotIdleError extends Error {
  constructor() {
    super("Simple query batch left a transaction open or failed; end the transaction within the batch or use begin()");
  }
}
function rewriteError(error: unknown): never {
  if (error instanceof PgDatabaseError) {
    Error.captureStackTrace(error);
    throw error;
  }
  throw new Error("Query failed while executing a simple query batch", { cause: error });
}
