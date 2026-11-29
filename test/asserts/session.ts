import { expect } from "vitest";
import { ConnQueryOperation } from "@/class/QueryOperation.ts";
import QueryReader from "@/class/private/QueryReader.ts";
import type { TransactionMode } from "@/interface/Query.ts";
import { PgTransactionStatus } from "@/protocol/const.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg";

declare module "vitest" {
  interface Assertion<R extends void | Promise<void> = void, T = unknown> {
    /** 同步 Session 并查询隔离级别；不要与同一 Session 上的查询或游标并发使用。 */
    sessionInTransaction(mode?: TransactionMode): Promise<void>;
  }
}

const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

expect.extend({
  async sessionInTransaction(received: unknown, mode?: TransactionMode) {
    const session =
      received instanceof PgSession
        ? received
        : received instanceof ConnQueryOperation
          ? ConnQueryOperation.getSession(received)
          : undefined;
    if (!session) throw new TypeError("sessionInTransaction expects a PgConnection or PgSession");
    if (session.closed) throw new Error("Cannot inspect a closed PgSession");
    await new Promise<void>((resolve, reject) => session.queryWriter.sync(resolve, reject));
    const status = session.transactionStatus;
    if (status === PgTransactionStatus.Failed) {
      throw new Error("Cannot inspect isolation level while the transaction is aborted");
    }

    let actualMode: string | undefined;
    if (status === PgTransactionStatus.Transaction) {
      const rows = await QueryReader.relatedQuery<{ level: string }>(
        () => session,
        sql`SELECT current_setting('transaction_isolation') AS level`,
      ).firstRow();
      if (!rows) throw new Error("Unable to read the transaction isolation level");
      actualMode = rows.level.toUpperCase();
    }
    return {
      pass: status === PgTransactionStatus.Transaction && (!mode || actualMode === mode),
      message: () => {
        if (mode)
          return `expected session ${this.isNot ? "not " : ""}to be in a ${mode} transaction; actual: ${actualMode ?? "idle"}`;
        return `expected session ${this.isNot ? "not " : ""}to be in a transaction; actual: ${actualMode ?? "idle"}`;
      },
    };
  },
});
