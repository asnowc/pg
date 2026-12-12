import type { PgTransactionStatus } from "../const.ts";

export type EmptyReceiver = {
  taskType: ReceiverType.StartTransaction | ReceiverType.EndTransaction;
  resolve?: () => void;
  reject?: (reason: unknown) => void;
};
export type SyncReceiver = {
  taskType: ReceiverType.Sync;
  resolve?: (status: PgTransactionStatus) => void;
  reject?: (reason: unknown) => void;
};
export type CloseReceiver = {
  taskType: ReceiverType.ClosePortal | ReceiverType.CloseStatement;
  resolve?: () => void;
  reject?: (reason: unknown) => void;
};

export enum ReceiverType {
  RowDescription,
  ClosePortal,
  CloseStatement,
  ExtendedQuery,
  SimpleQuery,
  Sync,
  StartTransaction,
  EndTransaction,
}
