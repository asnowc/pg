import type { QueryResultInfo, QueryReader as IQueryReader, QueryResult } from "@/interface/Query.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { PgSession } from "@/protocol.ts";
import { QueryParserResult, StatementPortal, isTypedSqlStatement } from "@/protocol/QueryPortal.ts";
import { QueryOptions, SqlStatement } from "@/interface/Query.ts";
import { TypedSqlStatement } from "../PreparedStatement.ts";
import { HandleUnavailableError, throwRewrittenError } from "@/internal/error.ts";

export type GetPgSession = () => MaybePromise<PgSession>;
export default class QueryReader<T = unknown> implements IQueryReader<T> {
  static isolationQuery<T>(
    getWriter: GetPgSession,
    queryable: SqlStatement | TypedSqlStatement,
    options?: QueryOptions,
  ): IQueryReader<T> {
    return new QueryReader(getWriter, true, queryable, options);
  }
  static relatedQuery<T>(
    getWriter: GetPgSession,
    queryable: SqlStatement | TypedSqlStatement,
    options?: QueryOptions,
  ): IQueryReader<T> {
    return new QueryReader(getWriter, false, queryable, options);
  }
  constructor(
    getSession: GetPgSession,
    sync: boolean,
    queryable: SqlStatement | TypedSqlStatement,
    options?: QueryOptions,
  ) {
    this.#portal = new StatementPortal(queryable, options);
    this.#getSession = getSession;
    this.#sync = sync;
    if (typeof queryable !== "object" || !isTypedSqlStatement(queryable)) {
      this.results = this.#noDecoder;
      this.firstRow = this.#noDecoder;
    }
  }
  #sync: boolean;
  #portal: StatementPortal;
  #getSession?: GetPgSession;
  #send(handler: (session: PgSession) => Promise<QueryParserResult<T>>) {
    const getSession = this.#getSession;
    if (!getSession) throw new HandleUnavailableError("QueryReader has already been consumed");
    this.#getSession = undefined;
    return processMaybePromise(getSession(), handler);
  }
  #noDecoder() {
    return Promise.reject(new Error("this method requires TypedSqlStatement"));
  }
  async rowCount(): Promise<number> {
    const result = await this.info();
    return result.rowCount ?? 0;
  }
  async info(): Promise<QueryResultInfo> {
    const { fields, notices, rowCount } = await this.#send(({ queryWriter }) => {
      return new Promise<QueryParserResult<any>>((resolve, reject) => {
        this.#portal.skipDecodeRow();
        queryWriter.prepare(this.#portal);
        queryWriter.execute(this.#portal);
        queryWriter.flush();
        if (this.#sync) queryWriter.sync();
        this.#portal.resolve = resolve;
        this.#portal.reject = reject;
      }).catch(throwRewrittenError);
    });
    return { rowCount, notices, fields };
  }

  async results(): Promise<QueryResult<T>> {
    return this.#send(({ queryWriter }) => {
      return new Promise<QueryParserResult<any>>((resolve, reject) => {
        queryWriter.prepare(this.#portal);
        queryWriter.execute(this.#portal);
        queryWriter.flush();
        if (this.#sync) queryWriter.sync();
        this.#portal.resolve = resolve;
        this.#portal.reject = reject;
      }).catch(throwRewrittenError);
    });
  }
  async rows(): Promise<T[]> {
    const { rows } = await this.results();
    return rows;
  }
  async firstRow(): Promise<T | null> {
    const { rows } = await this.#send(({ queryWriter }) => {
      queryWriter.prepare(this.#portal);
      queryWriter.execute(this.#portal, 1);
      queryWriter.flush();
      queryWriter.closePortal(this.#portal);
      if (this.#sync) queryWriter.sync();
      return new Promise<QueryParserResult<any>>((resolve, reject) => {
        this.#portal.resolve = resolve;
        this.#portal.reject = reject;
      }).catch(throwRewrittenError);
    });
    return rows[0] ?? null;
  }

  async map<K extends keyof T>(key: K): Promise<Map<T[K], T>> {
    const map = new Map<T[K], T>();
    for await (const item of this) {
      map.set(item[key], item);
    }
    return map;
  }
  then(onfulfilled?: () => void, onrejected?: (reason: unknown) => void): Promise<void> {
    return this.info().then(() => onfulfilled?.(), onrejected);
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T, QueryResultInfo, void> {
    const { rows, notices, rowCount, fields } = await this.results();
    yield* rows;
    return { rowCount, notices, fields };
  }
}
