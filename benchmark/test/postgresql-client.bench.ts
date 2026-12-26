import type { BenchItemDefined, BenchSuiteUserConfig } from "asyncannon";
import { getReportDirectory, type Meta } from "../utils/common.ts";

const resultDir = getReportDirectory(import.meta);
const meta: Meta = {
  poolSize: 4,
  maxPipeline: 100,
  // queryName: "select",
  // queryName: "dynamicQuery",
  queryName: "selectArgs",
};

export const BENCH_CONFIG: BenchSuiteUserConfig = {
  suiteName: "PostgreSQL client query",
  duration: 1200,
  concurrency: [25, 100, 200, 400],
  intervalSample: 500,
  warmupDuration: 100,
  meta,
  mode: "subprocess",
  resultDir,
};

export const SERIES: BenchItemDefined<any>[] = [
  {
    name: "@asla/pg",
    setup: async () => {
      const { initTest } = await import("../utils/init-asla-pg-test.ts");
      const [lib, libSQL] = await Promise.all([await import("@asla/pg"), await import("@asla/pg/sql")]);
      const poolQueryTest = initTest(lib, libSQL, "@asla/pg").poolQueryTest;
      const pool = await poolQueryTest.createPool(meta);
      return {
        query: poolQueryTest[meta.queryName].bind(undefined, pool),
        close: () => poolQueryTest.closePool(pool),
      };
    },
    run: (_context, instance) => instance.query(),
    teardown: (instance) => instance.close(),
  },
  {
    name: "@asla/pg-prev",
    setup: async () => {
      const { initTest } = await import("../utils/init-asla-pg-test.ts");
      const [lib, libSQL] = await Promise.all([await import("@asla/pg-prev"), await import("@asla/pg-prev/sql")]);
      const poolQueryTest = initTest(lib as any, libSQL as any, "@asla/pg-prev").poolQueryTest;
      const pool = await poolQueryTest.createPool(meta);
      return {
        query: poolQueryTest[meta.queryName].bind(undefined, pool),
        close: () => poolQueryTest.closePool(pool),
      };
    },
    run: (_context, instance) => instance.query(),
    teardown: (instance) => instance.close(),
  },
  {
    name: "fake2",
    setup: async () => {
      const lib = await import("../client/fake2.ts").then((mod) => mod.poolQueryTest);
      const pool = await lib.createPool(meta);
      return {
        query: lib[meta.queryName].bind(undefined, pool),
        close: () => lib.closePool(pool),
      };
    },
    run: (_context, instance) => instance.query(),
    teardown: (instance) => instance.close(),
  },
  {
    name: "postgres",
    setup: async () => {
      const lib = await import("../client/postgres.ts").then((mod) => mod.poolQueryTest);
      const pool = await lib.createPool(meta);
      return {
        query: lib[meta.queryName].bind(undefined, pool),
        close: () => lib.closePool(pool),
      };
    },
    run: (_context, instance) => instance.query(),
    teardown: (instance) => instance.close(),
  },
  {
    name: "pg",
    setup: async () => {
      const lib = await import("../client/pg.ts").then((mod) => mod.poolQueryTest);
      const pool = await lib.createPool(meta);
      return {
        query: lib[meta.queryName].bind(undefined, pool),
        close: () => lib.closePool(pool),
      };
    },
    run: (_context, instance) => instance.query(),
    teardown: (instance) => instance.close(),
  },
];
