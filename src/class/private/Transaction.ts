import type {
  Cursor as ICursor,
  QueryOptions,
  QueryReader as IQueryReader,
  SqlStatement,
  Transaction as ITransaction,
  TransactionMode,
} from "@/interface/Query.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { HandleUnavailableError, throwRewrittenError } from "@/internal/error.ts";
import { PgSession } from "@/protocol.ts";
import Cursor from "./Cursor.ts";
import { TypedSqlStatement } from "../PreparedStatement.ts";
import QueryReader from "./QueryReader.ts";

function checkName(name: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`Invalid save point name: ${name}`);
  }
}

export default class Transaction implements ITransaction {
  constructor(
    session: MaybePromise<PgSession>,
    private readonly onRelease: (writer: PgSession) => void,
    readonly mode: TransactionMode,
  ) {
    const prepare = (session: PgSession) => {
      this.#session = session;
      this.#sessionRef = session;
      session.queryWriter.beginTransaction(this.mode);
      return session;
    };
    if (session instanceof Promise) {
      session = session.then(prepare);
      session.catch(() => {});
    } else {
      session = prepare(session);
    }
    this.#session = session;
    this.#sessionRef = session;
  }
  #sessionRef?: MaybePromise<PgSession>;
  #session?: MaybePromise<PgSession>;
  #getWriterStrict = () => {
    if (!this.#session) throw new HandleUnavailableError("Transaction session is not available");
    return this.#session;
  };
  #transferGetWriter = () => {
    const writer = this.#getWriterStrict();
    this.#session = undefined;
    return writer;
  };
  get isPending(): boolean {
    return !!this.#sessionRef;
  }

  query<T>(queryable: SqlStatement | TypedSqlStatement, options?: QueryOptions): IQueryReader<T> {
    return QueryReader.relatedQuery(this.#getWriterStrict, queryable, options);
  }

  open<T>(queryable: TypedSqlStatement<T>, options?: QueryOptions): ICursor<T> {
    return new Cursor<T>(this.#transferGetWriter(), (session) => (this.#session = session), queryable, options);
  }

  async savePoint(name: string): Promise<void> {
    checkName(name);
    await QueryReader.relatedQuery(this.#getWriterStrict, `SAVEPOINT ${name}`);
  }

  async rollbackTo(name: string): Promise<void> {
    checkName(name);
    await QueryReader.relatedQuery(this.#getWriterStrict, `ROLLBACK TO SAVEPOINT ${name}`);
  }
  #closing?: Promise<void>;
  async #end(commit: boolean): Promise<void> {
    if (!this.#sessionRef || this.#closing) {
      throw new Error("Transaction cannot be ended at this time");
    }
    this.#closing = processMaybePromise(this.#transferGetWriter(), (session) => {
      return new Promise<void>((resolve, reject) => {
        const onSuccess = () => {
          resolve();
          this.#sessionRef = undefined;
          this.#closing = undefined;
          this.onRelease(session);
        };
        const onError = (error: unknown) => {
          reject(error);
          this.#sessionRef = undefined;
          this.#closing = undefined;
          session.destroy(error instanceof Error ? error : new Error(String(error)));
        };
        commit
          ? session.queryWriter.commitTransaction(onSuccess, onError)
          : session.queryWriter.rollbackTransaction(onSuccess, onError);
      }).catch(throwRewrittenError);
    });
    await this.#closing;
  }

  commit(): Promise<void> {
    return this.#end(true);
  }

  rollback(): Promise<void> {
    return this.#end(false);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.#sessionRef) return; // released
    if (this.#closing) return this.#closing; // ending
    if (this.#session) return this.#end(false); // pending

    // locked
    await processMaybePromise(this.#sessionRef, (session) => {
      const error = new HandleUnavailableError("Transaction is locked and cannot be ended");
      session.destroy(error);
      throw error;
    });
  }
}
