import type {
  Cursor as ICursor,
  CursorQueryOperation,
  MultipleQueryOperation,
  MultipleQueryReader as IMultipleQueryReader,
  QueryOptions,
  QueryReader as IQueryReader,
  QueryInfoReader,
  SingleQueryOperation,
  SqlStatement,
  SqlStatements,
  Transaction as ITransaction,
  TransactionMode,
  TransactionQueryOperation,
} from "@/interface/Query.ts";
import { TypedSqlStatement } from "@/class/PreparedStatement.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import Transaction from "./Transaction.ts";
import Cursor from "./Cursor.ts";
import MultipleQueryReader from "./MultipleQueryReader.ts";
import QueryReader from "./QueryReader.ts";
import { MaybePromise } from "@/internal/AsyncAble.ts";

export class QueryOperation
  implements MultipleQueryOperation, SingleQueryOperation, CursorQueryOperation, TransactionQueryOperation
{
  constructor(
    getSession: () => MaybePromise<PgSession>,
    transferSession: () => MaybePromise<PgSession>,
    release: (session: PgSession) => void,
  ) {
    this.#release = release;
    this.#getSession = getSession;
    this.#transferSession = transferSession;
  }
  #transferSession: () => MaybePromise<PgSession>;
  #getSession: () => MaybePromise<PgSession>;
  #release: (session: PgSession) => void;

  query<T>(queryable: TypedSqlStatement<T>, options?: QueryOptions): IQueryReader<T>;
  query(queryable: SqlStatement, options?: QueryOptions): QueryInfoReader;
  query<T>(queryable: SqlStatement | TypedSqlStatement<T>, options?: QueryOptions): IQueryReader<T> {
    return new QueryReader(this.#getSession, (session) => session.queryWriter.sync(), queryable, options);
  }

  begin(mode: TransactionMode): ITransaction {
    return new Transaction(this.#transferSession(), this.#release, mode);
  }
  open<T>(queryable: TypedSqlStatement<T>, options?: QueryOptions): ICursor<T> {
    return new Cursor<T>(this.#transferSession(), this.#release, queryable, options);
  }

  queryMultiple<T extends any[] = unknown[]>(
    queryable: SqlStatements,
    options?: QueryOptions,
  ): IMultipleQueryReader<T> {
    return new MultipleQueryReader(this.#transferSession, this.#release, queryable, options);
  }
}
