import type { TransactionMode } from "@/interface/Query.ts";
import type { PgTransactionStatus } from "./const.ts";
import { PreparedStatement } from "@/class/PreparedStatement.ts";
import { QueryReadQueue } from "./MessageReadQueue.ts";
import { FRAME } from "./static_frame.ts";
import {
  BindMessageEncoder,
  ExecuteMessageEncoder,
  getClosePortalMessageEncoder,
  getCloseStatementMessageEncoder,
  getDescribeMessageEncoder,
  ParseMessageEncoder,
  QueryMessageEncoder,
  TerminateFrame,
} from "./encode.ts";
import { BufferWriterQueue } from "@/internal/BufferWriterQueue.ts";
import { ReceiverType, MultipleStatementPortal, StatementPortal } from "./QueryPortal.ts";
import { DescribeTarget } from "./const.ts";

type OkCallBack<T = undefined | void> = (fields: T) => void;
type ErrorCallBack = (error: unknown) => void;

export class QueryWriteQueue {
  constructor(
    private writer: BufferWriterQueue,
    private readonly readQueue: QueryReadQueue,
  ) {}
  private parse(statement: PreparedStatement) {
    this.writer.pushEncoder(new ParseMessageEncoder(statement));
  }
  private bind(statement: PreparedStatement, portalName?: string) {
    this.writer.pushEncoder(new BindMessageEncoder(statement, portalName));
  }
  describePortal(portal: StatementPortal) {
    if (portal.portalName) this.writer.pushEncoder(getDescribeMessageEncoder(DescribeTarget.Portal, portal.portalName));
    else this.writer.pushData(FRAME.DESCRIBE_PORTAL_ANONYMOUS);
  }
  execute(portal: StatementPortal, maxRows: number = 0) {
    this.writer.pushEncoder(new ExecuteMessageEncoder(maxRows, portal.portalName));
  }
  flush() {
    this.writer.pushData(FRAME.FLUSH);
  }
  sync(resolve?: OkCallBack<PgTransactionStatus>, reject?: ErrorCallBack): void {
    this.writer.pushData(FRAME.SYNC);
    this.readQueue.enqueueSync(resolve, reject);
  }
  closeStatement(statement: PreparedStatement, resolve?: OkCallBack, reject?: ErrorCallBack): void {
    this.readQueue.push({ taskType: ReceiverType.CloseStatement, resolve, reject });
    this.writer.pushEncoder(getCloseStatementMessageEncoder(statement.statementName));
  }
  closePortal(statement: StatementPortal, resolve?: OkCallBack, reject?: ErrorCallBack): void {
    this.readQueue.push({ taskType: ReceiverType.ClosePortal, resolve, reject });
    this.writer.pushEncoder(getClosePortalMessageEncoder(statement.portalName));
  }

  query(portal: MultipleStatementPortal, resolve?: OkCallBack<PgTransactionStatus>, reject?: ErrorCallBack): void {
    this.readQueue.push(portal);
    this.readQueue.enqueueSync(resolve, reject);
    this.writer.pushEncoder(new QueryMessageEncoder(portal.encoder, portal.statementsLength));
  }

  beginTransaction(mode?: TransactionMode): void {
    const statement = new PreparedStatement("BEGIN" + (mode ? " ISOLATION LEVEL " + mode : ""));
    writeExtended(this.writer, statement);
    this.readQueue.push({ taskType: ReceiverType.StartTransaction });
  }
  commitTransaction(resolve?: OkCallBack<PgTransactionStatus>, reject?: ErrorCallBack) {
    const statement = new PreparedStatement("COMMIT");
    writeExtended(this.writer, statement);
    this.readQueue.push({ taskType: ReceiverType.EndTransaction });
    this.sync(resolve, reject);
  }
  rollbackTransaction(resolve?: OkCallBack<PgTransactionStatus>, reject?: ErrorCallBack) {
    const statement = new PreparedStatement("ROLLBACK");
    writeExtended(this.writer, statement);
    this.readQueue.push({ taskType: ReceiverType.EndTransaction });
    this.sync(resolve, reject);
  }

  terminate(): Promise<void> {
    this.writer.pushEncoder(TerminateFrame);
    return this.writer.pushClose();
  }
  parseBindExecute(portal: StatementPortal, maxRows: number = 0) {
    this.prepare(portal);
    if (!portal.fields) this.describePortal(portal);
    this.execute(portal, maxRows);
    this.flush();
  }
  prepare(portal: StatementPortal) {
    this.readQueue.push(portal);
    this.parse(portal.statement);
    this.bind(portal.statement, portal.portalName);
  }
}
function writeExtended(writer: BufferWriterQueue, statement: PreparedStatement) {
  writer.pushEncoder(new ParseMessageEncoder(statement));
  writer.pushEncoder(new BindMessageEncoder(statement));
  writer.pushData(FRAME.DESCRIBE_PORTAL_ANONYMOUS);
  writer.pushEncoder(new ExecuteMessageEncoder(0));
}
