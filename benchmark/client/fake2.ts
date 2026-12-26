import { DB_CONNECT_INFO } from "../utils/db.ts";
import type { PoolHandler, PoolQueryTest, TestQueries } from "../utils/common.ts";
import { randomText } from "../utils/common.ts";
import { connectFromNet, type QueryableStatement } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";
import { PgSession, StatementPortal, getConnectionSession } from "@asla/pg/for-test";

export const LIB_NAME = "调度模拟";
const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

class Pool {
  constructor(conn: PgSession[]) {
    this.conn = conn;
  }
  readonly conn: PgSession[];
  count = 0;
  async query(queryable: QueryableStatement): Promise<any> {
    const conn = this.conn[this.count++ % this.conn.length];
    const portal = new StatementPortal(queryable);
    conn.queryWriter.parseBindExecute(portal);
    conn.queryWriter.sync();
    return await new Promise((resolve, reject) => portal.setListener(resolve, reject));
  }
  async close() {
    await Promise.all(this.conn.map((conn) => conn.close()));
  }
}
async function createPool(size: number) {
  const pool = new Array(size).fill(0).map(async () => {
    const conn = await connectFromNet({
      database: DB_CONNECT_INFO.database,
      hostname: DB_CONNECT_INFO.host,
      port: DB_CONNECT_INFO.port,
      user: DB_CONNECT_INFO.user,
      password: DB_CONNECT_INFO.password,
    });
    return getConnectionSession(conn);
  });
  return new Pool(await Promise.all(pool));
}
export const poolInfo: PoolHandler<Pool> = {
  name: LIB_NAME,
  createPool: ({ poolSize }) => createPool(poolSize),
  closePool: (pool) => pool.close(),
};

const queries: TestQueries<Pool> = {
  select: async (client) => {
    await client.query(sql`select 1 as x`);
  },
  selectArg: async (client) => {
    await client.query(sql`select ${1} as x`);
  },
  selectArgs: async (client) => {
    await client.query(sql`select
      ${1337}::int as int,
      ${"wat"} as string,
      ${new Date()}::timestamp with time zone as timestamp,
      ${null} as null,
      ${false}::bool as boolean,
      ${BUFFER_DATA}::bytea as bytea,
      ${JSON.stringify(JSON_DATA)}::jsonb as json
    `);
  },
  dynamicQuery: async (client) => {
    const randomColumn = randomText();
    await client.query(sql`select ${1} as ${sql.raw(randomColumn)}`);
  },
};

export const poolQueryTest: PoolQueryTest<Pool> = {
  ...queries,
  ...poolInfo,
};

const BUFFER_DATA = Buffer.from("awesome");
const JSON_DATA = [{ some: "json" }, { array: "object" }];
