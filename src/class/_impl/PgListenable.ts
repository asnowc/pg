import { PgListenable as IPgListenable } from "@/interface/Query.ts";
import { PgSession } from "@/protocol.ts";
import { QueryOperation } from "./QueryOperation.ts";

export default class PgListenable implements IPgListenable {
  constructor(session: PgSession) {
    this.#session = session;
    this.#operation = new QueryOperation(
      () => this.#session,
      () => this.#session,
      () => {},
    );
  }
  readonly #operation: QueryOperation;
  readonly #session: PgSession;
  readonly #listeners: Map<string, Set<(...args: any[]) => void>> = new Map();
  listen(event: string, listener: (...args: any[]) => void): void {
    let set = this.#listeners.get(event);
    if (!set) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener);
  }
  unListen(event: string, listener: (...args: any[]) => void): boolean {
    return this.#listeners.get(event)?.delete(listener) ?? false;
  }
  notify(event: string, data: string): void {
    //TODO: 安全处理
    this.#operation.query(`NOTIFY ${event}, '${data}'`);
  }
}
