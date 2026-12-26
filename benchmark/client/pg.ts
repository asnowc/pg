import pg, { Client, Pool } from "pg";
import { DB_CONNECT_INFO } from "../utils/db.ts";
import { type PoolHandler, type PoolQueryTest, randomText, type TestQueries } from "../utils/common.ts";

export const LIB_NAME = "pg";

const BUFFER_DATA = Buffer.from("awesome");
const JSON_DATA = [{ some: "json" }, { array: "object" }];
const queries: TestQueries<Client | Pool> = {
  select: async (client) => {
    await client.query("select 1 as x");
  },
  selectArg: async (client) => {
    await client.query("select $1 as x", [1]);
  },
  selectArgs: async (client) => {
    await client.query(
      `select
        $1::int as int,
        $2 as string,
        $3::timestamp with time zone as timestamp,
        $4 as null,
        $5::bool as boolean,
        $6::bytea as bytea,
        $7::jsonb as json`,
      [1337, "wat", new Date().toISOString(), null, false, BUFFER_DATA, JSON.stringify(JSON_DATA)],
    );
  },
  dynamicQuery: async (client) => {
    const randomColumn = randomText();
    await client.query(`select $1 as ${randomColumn}`, [1]);
  },
};
const poolInfo: PoolHandler<Pool> = {
  name: LIB_NAME,
  createPool: ({ poolSize, maxPipeline = 1 }) =>
    new pg.Pool({ ...DB_CONNECT_INFO, max: poolSize, pipeline: maxPipeline > 1 }),
  closePool: (pool) => pool.end(),
};

export const poolQueryTest: PoolQueryTest<Pool> = {
  ...queries,
  ...poolInfo,
};
