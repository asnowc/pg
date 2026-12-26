import type {
  RowDefined,
  Cursor as ICursor,
  MultipleQueryInfoReader,
  MultipleQueryReader as IMultipleQueryReader,
  QueryOptions,
  QueryReader as IQueryReader,
  QueryInfoReader,
  SqlStatement,
  SqlStatements,
  Transaction as ITransaction,
  QueryOperation as IQueryOperation,
  TransactionMode,
} from "@/interface/Query.ts";
import type { QueryableStatement, QueryableStatements } from "../Queryable.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import Transaction from "./Transaction.ts";
import Cursor from "./Cursor.ts";
import MultipleQueryReader from "./MultipleQueryReader.ts";
import QueryReader from "./QueryReader.ts";
import { MaybePromise } from "@internal/AsyncAble.ts";

export class QueryOperation implements IQueryOperation {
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

  /**
   * 创建延迟执行的扩展查询，消费读取器时提交单条语句并解码结果行。
   * @throws SQL 包含 NUL 字节。
   */
  query<T extends RowDefined>(
    queryable: QueryableStatement<T>,
    options?: QueryOptions,
  ): IQueryReader<{ [P in T[number] as P[0]]: P[1] }>;
  /** 创建延迟执行的扩展查询；只提供完成信息，不解码结果行。 */
  query(queryable: SqlStatement, options?: QueryOptions): QueryInfoReader;
  query<T extends RowDefined>(queryable: SqlStatement | QueryableStatement<T>, options?: QueryOptions): IQueryReader {
    return new QueryReader(this.#getSession, (session) => session.queryWriter.sync(), queryable, options);
  }

  /**
   * 占用连接并启动事务，立即返回事务对象。
   * @throws 此连接已释放，或正由另一个事务、游标或简单查询占用。
   */
  begin(mode: TransactionMode): ITransaction {
    return new Transaction(this.#transferSession(), this.#release, mode);
  }
  /**
   * 占用连接并准备游标；必须读完或关闭游标以释放连接。
   * @throws 连接不可用或 SQL 包含 NUL 字节。
   */
  open<T extends RowDefined>(queryable: QueryableStatement<T>, options?: QueryOptions): ICursor<T> {
    return new Cursor<T>(this.#transferSession(), this.#release, queryable, options);
  }

  /**
   * 创建延迟执行的简单查询，消费时独占连接并按语句顺序解码结果。
   * @throws SQL 包含 NUL 字节或不是字符串或 UTF-8 字节。
   */
  queryMultiple(queryable: QueryableStatements, options?: QueryOptions): IMultipleQueryReader;
  /** 创建延迟执行的简单查询，不提供结果行解码。 */
  queryMultiple(queryable: SqlStatements, options?: QueryOptions): MultipleQueryInfoReader;
  queryMultiple(queryable: QueryableStatements | SqlStatements, options?: QueryOptions): IMultipleQueryReader {
    return new MultipleQueryReader(this.#transferSession, this.#release, queryable, options);
  }
}
