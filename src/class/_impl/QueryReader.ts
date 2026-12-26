import type { QueryReader as IQueryReader, QueryResult, QueryResultInfo } from "@/interface/Query.ts";
import { MaybePromise, processMaybePromise } from "@internal/AsyncAble.ts";
import { PgSession, StatementPortal, isQueryableStatement, PortalSuccessResult } from "@/protocol.ts";
import { QueryOptions, SqlStatement } from "@/interface/Query.ts";
import type { QueryableStatement } from "../Queryable.ts";
import { HandleUnavailableError } from "@internal/error.ts";
import { PgDatabaseError, PreviousQueryError } from "@/error.ts";

export type GetPgSession = () => MaybePromise<PgSession>;
export default class QueryReader<T = unknown> implements IQueryReader<T> {
  constructor(
    getSession: GetPgSession,
    onRelease: (session: PgSession) => void | Promise<unknown>,
    queryable: SqlStatement | QueryableStatement,
    options?: QueryOptions,
  ) {
    this.#portal = new StatementPortal(queryable, options);
    this.#getSession = getSession;
    this.#onRelease = onRelease;
    if (typeof queryable !== "object" || !isQueryableStatement(queryable)) {
      this.results = this.#noDecoder;
      this.firstRow = this.#noDecoder;
    }
  }
  #onRelease: (session: PgSession) => void | Promise<unknown>;
  #portal: StatementPortal<T>;
  #getSession?: GetPgSession;
  #send<T>(handler: (session: PgSession) => Promise<T>) {
    const getSession = this.#getSession;
    if (!getSession)
      throw new HandleUnavailableError("QueryReader has already been consumed; create a new reader to execute again");
    this.#getSession = undefined;
    return processMaybePromise(getSession(), (session) => {
      const promise = handler(session);
      const sync = this.#onRelease(session);
      if (!sync) return promise;
      return Promise.all([promise, sync.catch(() => {})]).then(([result]) => result);
    });
  }
  #noDecoder() {
    return Promise.reject(new Error("Reading result rows requires a QueryableStatement with column decoders"));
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
  async row(): Promise<T> {
    const first = await this.rows();
    if (first.length === 0) throw new Error("Expected exactly one result row, but received 0");
    if (first.length > 1) throw new Error(`Expected exactly one result row, but received ${first.length}`);
    return first[0];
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

  async reduce<R>(callback: (accumulator: R, row: T) => R, initialValue: R): Promise<R> {
    //TODO: 优化
    const rows = await this.rows();
    for await (const row of rows) initialValue = callback(initialValue, row);
    return initialValue;
  }
  map<K extends keyof T>(key: K): Promise<Map<T[K], T>> {
    return this.reduce((acc, item) => {
      acc.set(item[key], item);
      return acc;
    }, new Map<T[K], T>());
  }
  async execute(): Promise<void> {
    await this.info();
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
    } else e = new Error("Query failed while executing a single statement", { cause: e });
  } else {
    e = new Error(String(e));
  }
  throw e;
}
