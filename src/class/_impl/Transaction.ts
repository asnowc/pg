import type {
  GetObjectRow,
  RowDefined,
  Cursor as ICursor,
  QueryOptions,
  QueryReader as IQueryReader,
  SqlStatement,
  Transaction as ITransaction,
  TransactionMode,
} from "@/interface/Query.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { PgSession, PgTransactionStatus } from "@/protocol.ts";
import Cursor from "./Cursor.ts";
import type { QueryableStatement } from "../Queryable.ts";
import QueryReader from "./QueryReader.ts";
import { ClosingState } from "@/internal/ResultState.ts";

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
      this.#setState(session);
      session.autoSyncOnError = true;
      session.queryWriter.beginTransaction(this.mode);
    };
    if (session instanceof Promise) {
      session.then(prepare, (e) => this.#setState(e instanceof Error ? e : new Error(String(e))));
      this.#setState(session);
    } else {
      prepare(session);
    }
  }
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
  #getStateStrict = () => {
    if (this.#state instanceof PgSession || this.#state instanceof Promise) {
      if (this.#locked) throw new HandleUnavailableError("Transaction session is not available");
      return this.#state;
    }
    if (this.#state instanceof Error) throw new Error("Transaction is ended", { cause: this.#state });
    throw new HandleUnavailableError("Transaction is ended");
  };
  #transferState() {
    const session = this.#getStateStrict();
    this.#locked = true;
    return session;
  }

  query<T extends RowDefined>(
    queryable: SqlStatement | QueryableStatement<T>,
    options?: QueryOptions,
  ): IQueryReader<T> {
    return new QueryReader(this.#getStateStrict, () => {}, queryable, options);
  }

  open<T extends RowDefined>(queryable: QueryableStatement<T>, options?: QueryOptions): ICursor<GetObjectRow<T>> {
    return new Cursor<GetObjectRow<T>>(this.#transferState(), (session) => (this.#locked = false), queryable, options);
  }

  async savePoint(name: string): Promise<void> {
    checkName(name);
    return await new QueryReader(this.#getStateStrict, () => {}, `SAVEPOINT ${name}`).execute();
  }

  async rollbackTo(name: string): Promise<void> {
    checkName(name);
    return await new QueryReader(this.#getStateStrict, () => {}, `ROLLBACK TO SAVEPOINT ${name}`).execute();
  }
  #destroySession(session: PgSession, error: Error) {
    this.#setState(error);
    session.destroy(error);
    this.onRelease(session);
  }
  #sendEnd(session: PgSession, commit: boolean): Promise<void> {
    const syncPromise = new Promise<PgTransactionStatus>((resolve, reject) =>
      session.queryWriter.sync(resolve, reject),
    );
    const end = new Promise<PgTransactionStatus>((resolve, reject) => {
      commit
        ? session.queryWriter.commitTransaction(resolve, reject)
        : session.queryWriter.rollbackTransaction(resolve, reject);
    });
    const promise = Promise.all([syncPromise, end]).then(
      ([prev, status]) => {
        session.autoSyncOnError = false;
        this.#setState(undefined);
        this.onRelease(session);
        if (prev === PgTransactionStatus.Failed && commit) {
          throw new Error("Transaction commit failed");
        }
      },
      (error) => {
        this.#destroySession(session, error instanceof Error ? error : new Error(String(error)));
        throw new Error("Transaction end failed", { cause: error });
      },
    );
    this.#setState(new ClosingState(promise));
    this.#locked = false;
    return promise;
  }

  commit(): Promise<void> {
    return processMaybePromise(this.#transferState(), (session) => this.#sendEnd(session, true));
  }

  rollback(): Promise<void> {
    return processMaybePromise(this.#transferState(), (session) => this.#sendEnd(session, false));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.#state) return;
    if (this.#state instanceof Error) return;
    if (this.#state instanceof ClosingState) return this.#state.promise.catch(() => {});

    return processMaybePromise(this.#state, (session) => {
      if (this.#locked) {
        const error = new HandleUnavailableError("Transaction is locked and cannot be ended");
        this.#destroySession(session, error);
        throw error;
      }
      return this.#sendEnd(session, false);
    });
  }
}
`Error: Cursor read failed
    at rewriteReadError (D:/repo/asnowc/pg/src/class/_impl/Cursor.ts:194:10)
    at D:/repo/asnowc/pg/src/class/_impl/Cursor.ts:108:13
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)`;
