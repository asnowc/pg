import {
  MultipleQueryReader as IMultipleQueryReader,
  SqlStatements,
  QueryOptions,
  QueryResult,
} from "@/interface/Query.ts";
import { processMaybePromise } from "@/internal/AsyncAble.ts";
import { MultipleStatementPortal, PgSession, PgTransactionStatus } from "@/protocol.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { GetPgSession } from "./QueryReader.ts";
import { PgDatabaseError } from "@/error.ts";
import { QueryableStatements } from "../Queryable.ts";

export default class MultipleQueryReader<T extends any[] = unknown[]> implements IMultipleQueryReader<T> {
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
        getResultDecoder: queryable.getResultDecoder,
        onNotice: options?.onNotice,
      });
    }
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
  #query(session: PgSession): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      session.queryWriter.query(
        this.#portal,
        (status) => {
          if (status === PgTransactionStatus.Idle) {
            resolve();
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
    }).catch(rewriteError);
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
      return new Promise<void>((resolve, reject) => {
        this.#portal.skipDecodeRow();
        this.#portal.setListener(undefined, reject);
        this.#query(session).then(resolve, reject);
      }).catch(rewriteError);
    });
  }
}
class TransactionNotIdleError extends Error {
  constructor() {
    super("Transaction not idle after MultipleQueryReader operation");
  }
}
function rewriteError(error: unknown): never {
  if (error instanceof PgDatabaseError) {
    throw new PgDatabaseError(error.info, error);
  }
  throw new Error("Query failed", { cause: error });
}
