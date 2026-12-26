import { test as viTest } from "vitest";
import { connectFromNet, CreatePoolOptions, type PgConnection, PgPool, SingleQueryOperation } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";
import process from "node:process";
import { DB_CONNECT_INFO, PUBLIC_DB_CONNECT_INFO } from "@test/utils/db.ts";
import { PgSession } from "@/protocol.ts";
import { transferPgConnection } from "@/class/PgConnection.ts";

export interface BaseContext {
  emptyDbPool: PgPool;
  conn: PgConnection;
  pool: PgPool;
  session: PgSession;
}
const VITEST_WORKER_ID = +process.env.VITEST_WORKER_ID!;
let databaseSequence = 0;

export const test = viTest.extend<BaseContext>({
  async emptyDbPool({}, use) {
    const databaseName = `test_empty_${VITEST_WORKER_ID}_${databaseSequence++}`;
    await createDb(databaseName);
    const dbPool = new PgPool({ create: () => connectFromNet({ ...DB_CONNECT_INFO, database: databaseName }) });
    try {
      await use(dbPool);
    } finally {
      const useCount = dbPool.totalCount - dbPool.idleCount;
      await dbPool.close();
      await clearDropDb(databaseName);
      if (useCount !== 0) throw new Error("存在未释放的连接");
    }
  },
  async session({ conn }, use) {
    const session = transferPgConnection(conn);
    await use(session);
  },
  async conn({}, use) {
    await using connection = await connectFromNet(PUBLIC_DB_CONNECT_INFO);
    await use(connection);
  },
  async pool({}, use) {
    await using dbPool = new PgPool({
      create: () => connectFromNet(PUBLIC_DB_CONNECT_INFO),
    });
    await use(dbPool);
  },
});

async function clearDropDb(dbName: string) {
  await using connection = await connectFromNet(DB_CONNECT_INFO);
  await connection.queryMultiple(`DROP DATABASE IF EXISTS ${quoteIdentifier(dbName)}`).execute();
}

async function createDb(dbName: string) {
  await using connection = await connectFromNet(DB_CONNECT_INFO);
  await connection.queryMultiple(`DROP DATABASE IF EXISTS ${quoteIdentifier(dbName)}`).execute();
  await connection.queryMultiple(`CREATE DATABASE ${quoteIdentifier(dbName)} ENCODING 'UTF8'`).execute();
}

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}
export function createPool(options?: Omit<CreatePoolOptions, "create">) {
  const dbPool = new PgPool({
    ...options,
    create: () => connectFromNet(PUBLIC_DB_CONNECT_INFO),
  });
  return dbPool;
}
export function createConn() {
  return connectFromNet(PUBLIC_DB_CONNECT_INFO);
}

export const PUBLIC_TABLE = {
  name: "test_public",
  columns: {
    id: "id",
    c: "c",
  },
};

export const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

export async function getPublicTestTableById(conn: SingleQueryOperation, id: string | number): Promise<string | null> {
  const statement = sql.create(`SELECT * FROM ${PUBLIC_TABLE.name} WHERE ${PUBLIC_TABLE.columns.id} = '${id}'`);
  const result = await conn.query<[["id", number], ["c", string]]>(statement).firstRow();
  if (!result) return result;
  return result.c;
}
export function createPublicTestTable(conn: SingleQueryOperation) {
  return conn
    .query(
      `CREATE TABLE IF NOT EXISTS ${PUBLIC_TABLE.name} (${PUBLIC_TABLE.columns.id} SERIAL PRIMARY KEY, ${PUBLIC_TABLE.columns.c} VARCHAR)`,
    )
    .execute();
}
export function insetPublicTable(data: string[]) {
  const values = data.map((d) => `('${d}')`).join(",");
  return sql.create<[["id", number], ["c", string]]>(
    `INSERT INTO ${PUBLIC_TABLE.name} (${PUBLIC_TABLE.columns.c}) VALUES ${values} RETURNING *`,
  );
}
export async function insertTestTable(conn: SingleQueryOperation, data: string): Promise<number> {
  const result = await conn.query(insetPublicTable([data])).firstRow();
  if (!result) throw new Error("插入失败");
  return result!.id;
}
