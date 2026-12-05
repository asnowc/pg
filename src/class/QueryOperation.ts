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
import Transaction from "./private/Transaction.ts";
import Cursor from "./private/Cursor.ts";
import MultipleQueryReader from "./private/MultipleQueryReader.ts";
import QueryReader from "./private/QueryReader.ts";
import { MaybePromise } from "@/internal/AsyncAble.ts";

export class QueryOperation
  implements MultipleQueryOperation, SingleQueryOperation, CursorQueryOperation, TransactionQueryOperation
{
  constructor(
    getSession: () => MaybePromise<PgSession>,
    transferSession: () => MaybePromise<PgSession>,
    release: (session: PgSession) => void,
  ) {
    this.#releaseWriter = release;
    this.#getSessionWriter = getSession;
    this.#transferWriter = transferSession;
  }
  #transferWriter: () => MaybePromise<PgSession>;
  #getSessionWriter: () => MaybePromise<PgSession>;
  #releaseWriter: (session: PgSession) => void;

  query<T>(queryable: TypedSqlStatement<T>, options?: QueryOptions): IQueryReader<T>;
  query(queryable: SqlStatement, options?: QueryOptions): QueryInfoReader;
  query<T>(queryable: SqlStatement | TypedSqlStatement<T>, options?: QueryOptions): IQueryReader<T> {
    return new QueryReader(this.#getSessionWriter, true, queryable, options);
  }

  begin(mode: TransactionMode): ITransaction {
    return new Transaction(this.#transferWriter(), this.#releaseWriter, mode);
  }
  open<T>(queryable: TypedSqlStatement<T>, options?: QueryOptions): ICursor<T> {
    return new Cursor<T>(this.#transferWriter(), this.#releaseWriter, queryable, options);
  }

  queryMultiple<T extends any[] = unknown[]>(
    queryable: SqlStatements,
    options?: QueryOptions,
  ): IMultipleQueryReader<T> {
    return new MultipleQueryReader(this.#transferWriter, queryable, options);
  }
}
