import postgres, { type Sql } from "postgres";
import { DB_CONNECT_INFO } from "../utils/db.ts";
import { type PoolHandler, type PoolQueryTest, randomText, type TestQueries } from "../utils/common.ts";

export const LIB_NAME = "postgres";

export const poolInfo: PoolHandler<Sql> = {
  name: LIB_NAME,
  createPool: ({ poolSize, maxPipeline = 1 }) =>
    postgres({ ...DB_CONNECT_INFO, max: poolSize, prepare: false, max_pipeline: maxPipeline }),
  closePool: (pool) => pool.end(),
};

const BUFFER_DATA = Buffer.from("awesome");
const JSON_DATA = [{ some: "json" }, { array: "object" }];
const queries: TestQueries<Sql> = {
  select: async (sql) => {
    await sql`select 1 as x`;
  },
  selectArg: async (sql) => {
    await sql`select ${1} as x`;
  },
  selectArgs: async (sql) => {
    await sql`select
      ${1337} as int,
      ${"wat"} as string,
      ${new Date()} as timestamp,
      ${null} as null,
      ${false} as boolean,
      ${BUFFER_DATA} as bytea,
      ${sql.json(JSON_DATA)} as json
    `;
  },
  dynamicQuery: async (sql) => {
    const randomColumn = randomText();
    await sql`select ${1} as ${sql(randomColumn)}`;
  },
};

export const poolQueryTest: PoolQueryTest<Sql> = {
  ...queries,
  ...poolInfo,
};
