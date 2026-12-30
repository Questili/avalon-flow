import {
  makeAvalonEngineImportCalls,
  type AvalonTransferAnswer,
} from "@t3tools/client-runtime/avalon/engine/importing";
import { makeAvalonEngineTransferClient } from "@t3tools/client-runtime/avalon/engine/transfer";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonEngineTransferExport,
  AvalonEngineTransferExportInput,
} from "@t3tools/contracts/avalonEngineTransfer";

import { useAtomCommand } from "../../state/use-atom-command";
import { avalonHookApp } from "../avalonHookApp";
import type { AvalonWorkTarget } from "../useAvalonWork";

const client = makeAvalonEngineTransferClient(avalonHookApp.runtime);
export const { importCalls } = makeAvalonEngineImportCalls(avalonHookApp);

export type EngineExportCall = (
  input: AvalonEngineTransferExportInput,
) => Promise<AvalonTransferAnswer<AvalonEngineTransferExport>>;

export function useEngineExportCall({ environmentId }: AvalonWorkTarget): EngineExportCall {
  const run = useAtomCommand(client.exportCsv, { reportFailure: false });
  return async (input) => {
    const result = await run({ environmentId, input });
    return result._tag === "Success"
      ? { ok: true, value: result.value }
      : {
          ok: false,
          problem: avalonFailure(squashAtomCommandFailure(result), "Couldn't export this.").text,
        };
  };
}
