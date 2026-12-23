import { makeAvalonEngineTransferClient } from "@t3tools/client-runtime/avalon/engine/transfer";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonEngineStatementTable,
  AvalonEngineStatementTableInput,
  AvalonEngineTransferApplied,
  AvalonEngineTransferApplyInput,
  AvalonEngineTransferCheck,
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferExport,
  AvalonEngineTransferExportInput,
  AvalonEngineTransferRunsInput,
  AvalonEngineTransferRunsPage,
  AvalonEngineTransferUndoInput,
  AvalonEngineTransferUndone,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import type { AvalonWorkTarget } from "../useAvalonWork";

const client = makeAvalonEngineTransferClient(connectionAtomRuntime);

export type TransferAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string };
type Call<Input, T> = (input: Input) => Promise<TransferAnswer<T>>;

export interface EngineImportCalls {
  readonly check: Call<AvalonEngineTransferCheckInput, AvalonEngineTransferCheck>;
  readonly apply: Call<AvalonEngineTransferApplyInput, AvalonEngineTransferApplied>;
  readonly runs: Call<AvalonEngineTransferRunsInput, AvalonEngineTransferRunsPage>;
  readonly undo: Call<AvalonEngineTransferUndoInput, AvalonEngineTransferUndone>;
  readonly statement: Call<AvalonEngineStatementTableInput, AvalonEngineStatementTable>;
}
export type EngineExportCall = Call<AvalonEngineTransferExportInput, AvalonEngineTransferExport>;

const settled = async <T>(
  sent: Promise<AtomCommandResult<T, unknown>>,
  what: string,
): Promise<TransferAnswer<T>> => {
  const result = await sent;
  return result._tag === "Success"
    ? { ok: true, value: result.value }
    : { ok: false, problem: avalonFailure(squashAtomCommandFailure(result), what).text };
};
const QUIET = { reportFailure: false };

export function useEngineImportCalls({ environmentId }: AvalonWorkTarget): EngineImportCalls {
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

export function useEngineExportCall({ environmentId }: AvalonWorkTarget): EngineExportCall {
  const run = useAtomCommand(client.exportCsv, QUIET);
  return (input) => settled(run({ environmentId, input }), "Couldn't export this.");
}
