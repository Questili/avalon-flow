import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonImportApplied,
  AvalonImportApplyInput,
  AvalonImportCheck,
  AvalonImportCheckInput,
  AvalonImportFile,
  AvalonImportUndone,
} from "@t3tools/contracts";
import { useState } from "react";

import { createAvalonImportFiles } from "../avalonImport.ts";
import { avalonListSend, type AvalonListOutcome } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** Past imports, and checking, bringing in and taking away a file, on one app's client. */
export function makeAvalonImportHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry, useAtomCommand, avalonHostConnected } = app;
  const runsAtom = (target: AvalonScreenTarget) =>
    avalonClient.importRuns({
      environmentId: target.environmentId,
      input: { orgId: target.orgId },
    });

  /** The batches brought in before, newest first; read again after an import or an undo. */
  function useAvalonImportRuns(target: AvalonScreenTarget) {
    const atom = runsAtom(target);
    return {
      state: avalonWorkReadState(useAtomValue(atom)),
      refresh: () => registry.refresh(atom),
    };
  }

  /** Check a file, import it, take a batch away: each answered by the host or a reason in words. */
  function useAvalonImportSend(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const check = useAtomCommand(avalonClient.importCheck, { reportFailure: false });
    const apply = useAtomCommand(avalonClient.importApply, { reportFailure: false });
    const undo = useAtomCommand(avalonClient.importUndo, { reportFailure: false });
    const online = () => avalonHostConnected(environmentId);
    const reread = () => registry.refresh(runsAtom(target));
    // The file goes up once: later checks and the import name what the host holds.
    const [send] = useState(createAvalonImportFiles);
    return {
      check: (
        input: Omit<AvalonImportCheckInput, "orgId" | "file"> & { readonly file: AvalonImportFile },
      ): Promise<AvalonListOutcome<AvalonImportCheck>> =>
        avalonListSend({
          online,
          send: () =>
            send(
              input.file,
              (file) => check({ environmentId, input: { ...input, file, orgId } }),
              (checked) => checked.upload,
            ),
        }),
      apply: async (
        input: Omit<AvalonImportApplyInput, "orgId" | "file"> & { readonly file: AvalonImportFile },
      ): Promise<AvalonListOutcome<AvalonImportApplied>> => {
        const outcome = await avalonListSend({
          online,
          send: () =>
            send(
              input.file,
              (file) => apply({ environmentId, input: { ...input, file, orgId } }),
              () => null,
            ),
        });
        if (outcome.ok) reread();
        return outcome;
      },
      undo: async (batch: string): Promise<AvalonListOutcome<AvalonImportUndone>> => {
        const outcome = await avalonListSend({
          online,
          send: () => undo({ environmentId, input: { orgId, batch } }),
        });
        if (outcome.ok) reread();
        return outcome;
      },
    };
  }

  return { useAvalonImportRuns, useAvalonImportSend };
}
