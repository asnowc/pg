import path from "node:path";

export type Meta = { poolSize: number; queryName: QueryName; maxPipeline?: number };

export interface TestQueries<T> {
  select: (client: T) => Promise<void>;
  selectArg: (client: T) => Promise<void>;
  selectArgs: (client: T) => Promise<void>;
  dynamicQuery: (client: T) => Promise<void>;
}
export type PoolHandler<T> = {
  createPool: (info: Meta) => Promise<T> | T;
  closePool: (pool: T) => Promise<void>;
  name: string;
};

export type PoolQueryTest<T> = TestQueries<T> & PoolHandler<T>;

/** 报告根目录；每个脚本一次运行共用一个目录。 */
const OUTPUT_DIRECTORY = path.resolve(import.meta.dirname!, "../results");

export function getReportDirectory(meta: ImportMeta) {
  const filename = path.parse(meta.filename!).name;

  return path.join(OUTPUT_DIRECTORY, `${filename}-${Temporal.Now.instant().epochMilliseconds}`);
}
export type QueryName = keyof TestQueries<any>;

export function randomText() {
  return "a" + Math.random().toString().slice(2);
}
