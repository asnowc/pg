import { SingleQueryOperation } from "@asla/pg";
import { sql } from "@test/fixtures/db_connect.ts";

export async function getTransactionIsolation(conn: SingleQueryOperation) {
  const q = sql<[["level", string]]>`SELECT current_setting('transaction_isolation') AS level`;
  const result = await conn.query(q).firstRow();
  if (!result) throw new Error("Failed to get transaction isolation level");
  return result.level.toUpperCase();
}
