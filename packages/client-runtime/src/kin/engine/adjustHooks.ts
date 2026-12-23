import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinEngineAdjustPatch,
  KinEngineAdjustView,
  KinOrgId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "../kinAccess.ts";
import { kinGuardedRead } from "../kinClient.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import type { KinEngineHears } from "./live.ts";

const FRESH_MS = 5_000;

interface AdjustSpaceAsk {
  readonly orgId: KinOrgId;
  readonly viewer: string;
  readonly space: string;
}

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;

/** Hand-editing a Space's words, steps, choices, rule numbers, and fields shown (owners only). */
export function makeKinEngineAdjustHooks<R, ER>(
  app: KinHookApp<R, ER>,
  { engineDefinitions }: KinEngineHears,
) {
  const { runtime } = app;
  const { useKinLiveScope } = makeKinLiveHooks(app);
  const refreshTrigger = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: AdjustSpaceAsk;
  }) => engineDefinitions(target.environmentId, target.input.viewer, target.input.orgId);

  const readAdjust = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:engine:adjust:read",
      tag: "kin.engine.adjustRead",
    }),
  );
  const adjustAtom = createKinQueryAtomFamily(runtime, {
    label: "kin:engine:adjust",
    execute: ({ orgId, space }: AdjustSpaceAsk) => readAdjust({ orgId, space }),
    staleTimeMs: FRESH_MS,
    refreshTrigger,
  });
  const previewCmd = createKinRpcCommand(runtime, {
    label: "kin:engine:adjust:preview",
    tag: "kin.engine.adjustPreview",
  });
  const applyCmd = createKinRpcCommand(runtime, {
    label: "kin:engine:adjust:apply",
    tag: "kin.engine.adjustApply",
  });
  const undoCmd = createKinRpcCommand(runtime, {
    label: "kin:engine:adjust:undo",
    tag: "kin.engine.adjustUndo",
  });

  function useKinEngineAdjust(target: KinScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<KinEngineAdjustView> =
      viewer === null ? waiting : adjustAtom({ environmentId, input: { orgId, space, viewer } });
    const view = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    const may = useAtomValue(applyCmd.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    const run = async <A>(
      send: () => Promise<AtomCommandResult<A, unknown>>,
    ): Promise<A | null> => {
      setBusy(true);
      setProblem(null);
      try {
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send,
        });
        if (result.ok) return result.value;
        setProblem(result.problem);
        return null;
      } finally {
        setBusy(false);
      }
    };

    return {
      view,
      refresh,
      may,
      busy,
      problem,
      clear: () => setProblem(null),
      preview: async (version: number, patch: KinEngineAdjustPatch) => {
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, previewCmd, {
              environmentId,
              input: { orgId, space, version, patch },
            }),
        });
        return result.ok ? result.value : ({ kind: "unknown", problem: result.problem } as const);
      },
      apply: async (version: number, patch: KinEngineAdjustPatch, overDraft = false) => {
        const done = await run(() =>
          runKinCommand(app.registry, applyCmd, {
            environmentId,
            input: { orgId, space, version, patch, ...(overDraft ? { overDraft } : {}) },
          }),
        );
        if (done !== null) refresh();
        return done;
      },
      undo: async (version: number, backTo: number) => {
        const done = await run(() =>
          runKinCommand(app.registry, undoCmd, {
            environmentId,
            input: { orgId, space, version, backTo },
          }),
        );
        if (done !== null) refresh();
        return done;
      },
    };
  }

  return { useKinEngineAdjust };
}
