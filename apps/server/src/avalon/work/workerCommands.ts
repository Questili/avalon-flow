type RunWorker = (input: string) => Promise<void>;
export const avalonWorkerCommands: ReadonlyMap<string, RunWorker> = new Map<string, RunWorker>([
  [
    "__avalon-statement",
    () => import("./statements/statementWorker.ts").then((m) => m.runStatementWorker()),
  ],
  [
    "__avalon-bill-cutter",
    (input) => import("../bills/billCutterWorker.ts").then((m) => m.runBillCutterWorker(input)),
  ],
  [
    "__avalon-statement-check",
    (input) => import("./statements/statementCheck.ts").then((m) => m.runStatementCheck(input)),
  ],
  [
    "__avalon-space-check",
    () => import("../spaceEngine/checker/worker.ts").then((m) => m.runCheckWorker()),
  ],
]);
