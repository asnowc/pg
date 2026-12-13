import type { QueryResultInfo, QueryReader as IQueryReader, QueryResult } from "@/interface/Query.ts";
import { MaybePromise, processMaybePromise } from "@/internal/AsyncAble.ts";
import { PgSession, StatementPortal, isTypedSqlStatement, PortalSuccessResult } from "@/protocol.ts";
import { QueryOptions, SqlStatement } from "@/interface/Query.ts";
import { TypedSqlStatement } from "../PreparedStatement.ts";
import { HandleUnavailableError } from "@/internal/error.ts";
import { PgDatabaseError, PreviousQueryError } from "@/error.ts";

export type GetPgSession = () => MaybePromise<PgSession>;
export default class QueryReader<T = unknown> implements IQueryReader<T> {
  constructor(
    getSession: GetPgSession,
    onRelease: (session: PgSession) => void,
    queryable: SqlStatement | TypedSqlStatement,
    options?: QueryOptions,
  ) {
    this.#portal = new StatementPortal(queryable, options);
    this.#getSession = getSession;
    this.#onRelease = onRelease;
    if (typeof queryable !== "object" || !isTypedSqlStatement(queryable)) {
      this.results = this.#noDecoder;
      this.firstRow = this.#noDecoder;
    }
  }
  #onRelease: (session: PgSession) => void;
  #portal: StatementPortal<any>;
  #getSession?: GetPgSession;
  #send<T>(handler: (session: PgSession) => Promise<T>) {
    const getSession = this.#getSession;
    if (!getSession) throw new HandleUnavailableError("QueryReader has already been consumed");
    this.#getSession = undefined;
    return processMaybePromise(getSession(), (session) => {
      const promise = handler(session);
      this.#onRelease(session);
      return promise;
    });
  }
  #noDecoder() {
    return Promise.reject(new Error("this method requires TypedSqlStatement"));
  }
  async rowCount(): Promise<number> {
    const result = await this.info();
    return result.rowCount ?? 0;
  }
  async info(): Promise<QueryResultInfo> {
    const rowCount = await this.#send((session) => {
      return new Promise<PortalSuccessResult>((resolve, reject) => {
        session.queryWriter.parseBindExecute(this.#portal);
        this.#portal.skipDecodeRow();
        this.#portal.setListener(resolve, reject);
      }).catch(throwRewrittenError);
    });
    const { notices, fields = [] } = this.#portal;
    return { rowCount, notices, fields };
  }

  async results(): Promise<QueryResult<T>> {
    const rowCount = await this.#send(({ queryWriter }) => {
      return new Promise<PortalSuccessResult>((resolve, reject) => {
        queryWriter.parseBindExecute(this.#portal);
        this.#portal.setListener(resolve, reject);
      }).catch(throwRewrittenError);
    });
    const { rows, notices, fields = [] } = this.#portal;
    return { rowCount, rows, notices, fields };
  }
  async rows(): Promise<T[]> {
    const { rows } = await this.results();
    return rows;
  }
  async firstRow(): Promise<T | null> {
    await this.#send(({ queryWriter }) => {
      return new Promise<PortalSuccessResult | void>((resolve, reject) => {
        queryWriter.parseBindExecute(this.#portal, 1);
        queryWriter.closePortal(this.#portal);
        this.#portal.setListener(resolve, reject, resolve);
      }).catch(throwRewrittenError);
    });
    return this.#portal.rows[0] ?? null;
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
function throwRewrittenError(e: unknown): never {
  if (e instanceof Error) {
    if (e instanceof PgDatabaseError || e instanceof PreviousQueryError) {
      Error.captureStackTrace(e);
    } else e = new Error("Query failed", { cause: e });
  } else {
    e = new Error(String(e));
  }
  throw e;
}
