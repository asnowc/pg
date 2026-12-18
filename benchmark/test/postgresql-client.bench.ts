import { fileURLToPath } from "node:url";
import { GetBenchItem, runUserBench, UserBenchConfig } from "../deps/bench.ts";
import { getReportDirectory, Meta } from "../utils/common.ts";
import { Library, loadLibrary } from "../utils/resource-runner.ts";

const RESULT_DIR = getReportDirectory(import.meta);

export const BENCH_CONFIG: UserBenchConfig = {
  benchName: "PostgreSQL client query",
  duration: 1200,
  concurrency: [25, 100, 200, 400],
  intervalSample: 500,
  warmupDuration: 100,
  benchDataDir: RESULT_DIR,
  runtimeArgs: ["-A", "-c", fileURLToPath(new URL("../deno.json", import.meta.url))],
};

export const SERIES: Library[] = ["@asla/pg", "@asla/pg-node", "postgres", "pg", "fake2"];
export const META: Meta = {
  poolSize: 4,
  maxPipeline: 100,
  // queryName: "select",
  // queryName: "dynamicQuery",
  queryName: "selectArgs",
};

const getBatch: GetBenchItem<Meta> = async function getBatch(name: string, meta: Meta) {
  const { queryName } = meta;
  const lib = await loadLibrary(name);
  const pool = await lib.createPool(meta);
  const queryFn = lib[queryName].bind(undefined, pool);

  return {
    fn: queryFn,
    close: () => lib.closePool(pool),
  };
};
export default getBatch;

if (import.meta.main) {
  await runUserBench<Meta>(BENCH_CONFIG, {
    series: SERIES,
    getBenchItem: getBatch,
    meta: META,
  });
}
