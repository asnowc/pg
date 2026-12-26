import type { PoolHandler, PoolQueryTest, TestQueries } from "./common.ts";
import { randomText } from "./common.ts";
import { DB_CONNECT_INFO } from "../utils/db.ts";
import type { PgPool, SingleQueryOperation } from "@asla/pg";

const BUFFER_DATA = Buffer.from("awesome");
const JSON_DATA = [{ some: "json" }, { array: "object" }];
type Core = typeof import("@asla/pg");
type SQL = typeof import("@asla/pg/sql");

export function initTest(core: Core, sqlMod: SQL, name: string = "@asla/pg") {
  const { connectFromNet, PgPool } = core;
  const { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } = sqlMod;
  const sql = createSqlBuilder(JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1);

  const queries: TestQueries<SingleQueryOperation> = {
    select: async (client) => {
      await client.query(sql`select 1 as x`).rows();
    },
    selectArg: async (client) => {
      await client.query(sql`select ${1} as x`).rows();
    },
    selectArgs: async (client) => {
      await client
        .query(sql`select
      ${1337}::int as int,
      ${"wat"} as string,
      ${new Date()}::timestamp with time zone as timestamp,
      ${null} as null,
      ${false}::bool as boolean,
      ${BUFFER_DATA}::bytea as bytea,
      ${JSON.stringify(JSON_DATA)}::jsonb as json
    `)
        .rows();
    },
    dynamicQuery: async (client) => {
      const randomColumn = randomText();
      await client.query(sql`select ${1} as ${sql.raw(randomColumn)}`).rows();
    },
  };

  const poolInfo: PoolHandler<PgPool> = {
    name,
    createPool: ({ poolSize, maxPipeline = 1 }) =>
      new PgPool({
        ...DB_CONNECT_INFO,
        maxConnections: poolSize,
        defaultMaxPipeline: maxPipeline,
        create: async () => {
          const conn = await connectFromNet({
            database: DB_CONNECT_INFO.database,
            hostname: DB_CONNECT_INFO.host,
            port: DB_CONNECT_INFO.port,
            user: DB_CONNECT_INFO.user,
            password: DB_CONNECT_INFO.password,
          });
          return conn;
        },
      }),
    closePool: (pool) => pool.close(),
  };

  const poolQueryTest: PoolQueryTest<PgPool> = {
    ...queries,
    ...poolInfo,
  };

  return {
    poolQueryTest,
  };
}
