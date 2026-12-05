import { expect } from "vitest";
import QueryReader from "@/class/private/QueryReader.ts";
import type { TransactionMode } from "@/interface/Query.ts";
import { PgTransactionStatus } from "@/protocol/const.ts";
import { PgSession } from "@/protocol/PgSession.ts";
import { createConn } from "@test/fixtures/db_connect.ts";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1, PgConnection, PgPoolConnection } from "@asla/pg";
import { getConnectionSession, getPoolConnectionSession } from "@/class/PgConnection.ts";

declare module "vitest" {
  interface Assertion<R extends void | Promise<void> = void, T = unknown> {
    /** 使用新连接检查 Session 的事务状态；传入 mode 时查询隔离级别，此时不要与同一 Session 上的查询或游标并发使用。 */
    sessionInTransaction(mode?: TransactionMode): Promise<void>;

    /** 断言 Error 的堆栈包含指定文件，支持文件名或完整路径。 */
    stackIncludeFile(filename: string): void;
  }
}

const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

expect.extend({
  async sessionInTransaction(received: unknown, mode?: TransactionMode) {
    let session: PgSession;
    if (received instanceof PgSession) session = received;
    else if (received instanceof PgConnection) session = getConnectionSession(received);
    else if (received instanceof PgPoolConnection) session = getPoolConnectionSession(received);
    else throw new TypeError("sessionInTransaction expects a PgConnection or PgSession");

    if (session.ended) throw new Error("Cannot inspect a closed PgSession");
    if (session.processId === null) throw new Error("Cannot inspect a PgSession without a process ID");
    await using observer = await createConn();
    const status = await observer
      .query<{ in_transaction: boolean }>(
        sql`SELECT xact_start IS NOT NULL AS in_transaction FROM pg_stat_activity WHERE pid = ${session.processId}`,
      )
      .firstRow();
    if (!status) throw new Error(`Unable to find PgSession process ${session.processId} in pg_stat_activity`);

    let actualMode: string | undefined;
    if (status.in_transaction && mode) {
      if (session.transactionStatus === PgTransactionStatus.Failed) {
        throw new Error("Cannot inspect isolation level while the transaction is aborted");
      }
      const rows = await new QueryReader<{ level: string }>(
        () => session,
        false,
        sql`SELECT current_setting('transaction_isolation') AS level`,
      ).firstRow();
      if (!rows) throw new Error("Unable to read the transaction isolation level");
      actualMode = rows.level.toUpperCase();
    }
    return {
      pass: status.in_transaction && (!mode || actualMode === mode),
      message: () => {
        const actual = actualMode ?? (status.in_transaction ? "in transaction" : "idle");
        if (mode)
          return `expected session ${this.isNot ? "not " : ""}to be in a ${mode} transaction; actual: ${actual}`;
        return `expected session ${this.isNot ? "not " : ""}to be in a transaction; actual: ${actual}`;
      },
    };
  },
});

expect.extend({
  stackIncludeFile(received: unknown, filename: string) {
    if (!(received instanceof Error)) throw new TypeError("stackIncludeFile expects an Error");
    if (!received.stack) throw new Error("Error does not have a stack trace");
    const list = received.stack.split("\n").slice(1);
    filename = filename.replace(/\\/g, "/");
    const pattern = getStackIncludeRegExp(filename);
    return {
      expected: filename,
      actual: received.stack,
      pass: list.some((line) => pattern.test(line.replace(/\\/g, "/"))),
      message: () =>
        `expected error stack ${this.isNot ? "not " : ""}to include file ${this.utils.printExpected(filename)}\nReceived: ${this.utils.printReceived(received.stack)}`,
    };
  },
});
function getStackIncludeRegExp(fileName: string) {
  const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let prefix = "/";
  if (fileName.startsWith("/")) prefix = "";
  else if (/^[a-z]:\//i.test(fileName)) prefix = "(?:^|[\\s(/])";
  return new RegExp(`${prefix}${escaped}:`);
}
