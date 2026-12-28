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
    "__avalon-space-check",
    () => import("../spaceEngine/checker/worker.ts").then((m) => m.runCheckWorker()),
  ],
  [
    "__avalon-pdf-pages",
    (input) =>
      import("../lead/turn/pdfPageImagesWorker.ts").then((m) => m.runPdfPageImagesWorker(input)),
  ],
]);
