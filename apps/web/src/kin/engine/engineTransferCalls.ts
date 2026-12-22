import { makeKinEngineTransferClient } from "@t3tools/client-runtime/kin/engine/transfer";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  KinEngineStatementTable,
  KinEngineStatementTableInput,
  KinEngineTransferApplied,
  KinEngineTransferApplyInput,
  KinEngineTransferCheck,
  KinEngineTransferCheckInput,
  KinEngineTransferExport,
  KinEngineTransferExportInput,
  KinEngineTransferRunsInput,
  KinEngineTransferRunsPage,
  KinEngineTransferUndoInput,
  KinEngineTransferUndone,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import type { KinWorkTarget } from "../useKinWork";

const client = makeKinEngineTransferClient(connectionAtomRuntime);

export type TransferAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string };
type Call<Input, T> = (input: Input) => Promise<TransferAnswer<T>>;

export interface EngineImportCalls {
  readonly check: Call<KinEngineTransferCheckInput, KinEngineTransferCheck>;
  readonly apply: Call<KinEngineTransferApplyInput, KinEngineTransferApplied>;
  readonly runs: Call<KinEngineTransferRunsInput, KinEngineTransferRunsPage>;
  readonly undo: Call<KinEngineTransferUndoInput, KinEngineTransferUndone>;
  readonly statement: Call<KinEngineStatementTableInput, KinEngineStatementTable>;
}
export type EngineExportCall = Call<KinEngineTransferExportInput, KinEngineTransferExport>;

const settled = async <T>(
  sent: Promise<AtomCommandResult<T, unknown>>,
  what: string,
): Promise<TransferAnswer<T>> => {
  const result = await sent;
  return result._tag === "Success"
    ? { ok: true, value: result.value }
    : { ok: false, problem: kinFailure(squashAtomCommandFailure(result), what).text };
};
const QUIET = { reportFailure: false };

export function useEngineImportCalls({ environmentId }: KinWorkTarget): EngineImportCalls {
  const check = useAtomCommand(client.check, QUIET);
  const apply = useAtomCommand(client.apply, QUIET);
  const runs = useAtomCommand(client.runs, QUIET);
  const undo = useAtomCommand(client.undo, QUIET);
  const statement = useAtomCommand(client.statement, QUIET);
  return {
    check: (input) => settled(check({ environmentId, input }), "Couldn't check this file."),
    apply: (input) => settled(apply({ environmentId, input }), "Couldn't finish the import."),
    runs: (input) => settled(runs({ environmentId, input }), "Couldn't load earlier imports."),
    undo: (input) => settled(undo({ environmentId, input }), "Couldn't undo this import."),
    statement: (input) =>
      settled(statement({ environmentId, input }), "Couldn't read this statement."),
  };
}

export function useEngineExportCall({ environmentId }: KinWorkTarget): EngineExportCall {
  const run = useAtomCommand(client.exportCsv, QUIET);
  return (input) => settled(run({ environmentId, input }), "Couldn't export this.");
}
