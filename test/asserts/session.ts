import { expect } from "vitest";
import { PgSession } from "@/protocol/PgSession.ts";
import { createConn } from "@test/fixtures/db_connect.ts";
import { PgConnection, PgPoolConnection } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";
import { getConnectionSession, getPoolConnectionSession } from "@/class/PgConnection.ts";

declare module "vitest" {
  interface Assertion<R extends void | Promise<void> = void, T = unknown> {
    sessionInTransaction(): Promise<void>;

    /** 断言 Error 的堆栈包含指定文件，支持文件名或完整路径。 */
    stackIncludeFile(filename: string): void;
  }
}

const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

expect.extend({
  async sessionInTransaction(received: unknown) {
    let session: PgSession;
    if (received instanceof PgSession) session = received;
    else if (received instanceof PgConnection) session = getConnectionSession(received);
    else if (received instanceof PgPoolConnection) session = getPoolConnectionSession(received);
    else throw new TypeError("sessionInTransaction expects a PgConnection or PgSession");

    if (session.ended) throw new Error("Cannot inspect a closed PgSession");
    if (session.processId === null) throw new Error("Cannot inspect a PgSession without a process ID");
    await using observer = await createConn();
    const status = await observer
      .query<[["in_transaction", boolean]]>(
        sql`SELECT xact_start IS NOT NULL AS in_transaction FROM pg_stat_activity WHERE pid = ${session.processId}`,
      )
      .firstRow();
    if (!status) throw new Error(`Unable to find PgSession process ${session.processId} in pg_stat_activity`);

    return {
      pass: status.in_transaction,
      message: () => {
        const actual = status.in_transaction ? "in transaction" : "idle";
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
