import type {
  Cursor as ICursor,
  QueryOptions,
  QueryReader as IQueryReader,
  SqlStatement,
  Transaction as ITransaction,
  TransactionMode,
} from "@/interface/Query.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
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
    this.#sessionRef = session;
    const prepare = (session: PgSession) => {
      this.#session = session;
      this.#sessionRef = session;
      session.queryWriter.beginTransaction(this.mode);
      return session;
    };
    if (session instanceof Promise) {
      session.then(prepare, () => {});
      this.#session = session;
    } else {
      prepare(session);
    }
  }
  /** 存在表示事务是否仍然持有对会话的引用 */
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

  async #sendEnd(session: PgSession, commit: boolean): Promise<void> {
    if (this.#closing) throw new Error("Transaction is closing");
    this.#closing = new Promise<void>((resolve, reject) => {
      commit
        ? session.queryWriter.commitTransaction(resolve, reject)
        : session.queryWriter.rollbackTransaction(resolve, reject);
    });
    try {
      await this.#closing;
      this.onRelease(session);
    } catch (error) {
      session.destroy(error instanceof Error ? error : new Error(String(error)));
      throw new Error("Transaction end failed", { cause: error });
    } finally {
      this.#sessionRef = undefined;
      this.#closing = undefined;
    }
  }

  async commit(): Promise<void> {
    await processMaybePromise(this.#transferGetWriter(), (session) => this.#sendEnd(session, true));
  }

  async rollback(): Promise<void> {
    await processMaybePromise(this.#transferGetWriter(), (session) => this.#sendEnd(session, false));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.#sessionRef) return; // released
    if (this.#closing) return this.#closing.catch(() => {}); // ending

    const isLocked = !this.#session;
    this.#session = undefined;
    return processMaybePromise(this.#sessionRef, (session) => {
      if (session.closed) return;
      if (isLocked) {
        const error = new HandleUnavailableError("Transaction is locked and cannot be ended");
        session.destroy(error);
        throw error;
      }
      return this.#sendEnd(session, false);
    });
  }
}
