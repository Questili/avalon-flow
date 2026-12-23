import {
  makeKinEngineImportCalls,
  type KinTransferAnswer,
} from "@t3tools/client-runtime/kin/engine/importing";
import { makeKinEngineTransferClient } from "@t3tools/client-runtime/kin/engine/transfer";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinEngineTransferExport, KinEngineTransferExportInput } from "@t3tools/contracts";

import { useAtomCommand } from "../../state/use-atom-command";
import { kinHookApp } from "../kinHookApp";
import type { KinWorkTarget } from "../useKinWork";

const client = makeKinEngineTransferClient(kinHookApp.runtime);
export const { importCalls } = makeKinEngineImportCalls(kinHookApp);

export type EngineExportCall = (
  input: KinEngineTransferExportInput,
) => Promise<KinTransferAnswer<KinEngineTransferExport>>;

export function useEngineExportCall({ environmentId }: KinWorkTarget): EngineExportCall {
  const run = useAtomCommand(client.exportCsv, { reportFailure: false });
  return async (input) => {
    const result = await run({ environmentId, input });
    return result._tag === "Success"
      ? { ok: true, value: result.value }
      : {
          ok: false,
          problem: kinFailure(squashAtomCommandFailure(result), "Couldn't export this.").text,
        };
  };
}
