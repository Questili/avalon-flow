import { useAtomValue } from "@effect/atom-react";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import {
  makeAvalonLiveHooks,
  type AvalonHookApp,
  useAvalonReread,
} from "../react/avalonHookApp.ts";
import { avalonGoBack, type AvalonShownAsk } from "./goBack.ts";
import type { AvalonEngineHears } from "./live.ts";

const FRESH_MS = 5_000;

interface AdjustSpaceAsk {
  readonly orgId: AvalonOrgId;
  readonly viewer: string;
  readonly space: string;
}

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;

/** Hand-editing a Space's words, steps, choices, rule numbers, and fields shown (owners only). */
export function makeAvalonEngineAdjustHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  { engineDefinitions, mayShow }: AvalonEngineHears & { readonly mayShow: AvalonShownAsk },
) {
  const { runtime } = app;
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);
  const refreshTrigger = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: AdjustSpaceAsk;
  }) => engineDefinitions(target.environmentId, target.input.viewer, target.input.orgId);

  const readAdjust = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:adjust:read",
      tag: "avalon.engine.adjustRead",
    }),
  );
  const adjustAtom = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:engine:adjust",
    execute: ({ orgId, space }: AdjustSpaceAsk) => readAdjust({ orgId, space }),
    staleTimeMs: FRESH_MS,
    refreshTrigger,
  });
  const previewCmd = createAvalonRpcCommand(runtime, {
    label: "avalon:engine:adjust:preview",
    tag: "avalon.engine.adjustPreview",
  });
  const applyCmd = createAvalonRpcCommand(runtime, {
    label: "avalon:engine:adjust:apply",
    tag: "avalon.engine.adjustApply",
  });
  const undoCmd = createAvalonRpcCommand(runtime, {
    label: "avalon:engine:adjust:undo",
    tag: "avalon.engine.restore",
  });

  function useAvalonEngineAdjust(target: AvalonScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineAdjustView> =
      viewer === null ? waiting : adjustAtom({ environmentId, input: { orgId, space, viewer } });
    const view = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const may = useAtomValue(applyCmd.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState<{ readonly say: string; readonly version: number } | null>(
      null,
    );
    const version = view._tag === "ready" ? view.value.version : 0;

    const run = async <A>(
      send: () => Promise<AtomCommandResult<A, unknown>>,
    ): Promise<A | null> => {
      setBusy(true);
      setFailed(null);
      try {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send,
        });
        if (result.ok) return result.value;
        setFailed({ say: result.problem, version });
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
      /** Why the last try changed nothing, until another version is live. */
      problem: failed?.version === version ? failed.say : null,
      clear: () => setFailed(null),
      preview: async (version: number, patch: AvalonEngineAdjustPatch) => {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, previewCmd, {
              environmentId,
              input: { orgId, space, version, patch },
            }),
        });
        return result.ok ? result.value : ({ kind: "unknown", problem: result.problem } as const);
      },
      apply: async (version: number, patch: AvalonEngineAdjustPatch) => {
        const done = await run(() =>
          runAvalonCommand(app.registry, applyCmd, {
            environmentId,
            input: { orgId, space, version, patch },
          }),
        );
        // A refusal can mean that someone else's version is live, which isn't shown here yet.
        refresh();
        return done;
      },
      undo: async (version: number, backTo: number) => {
        const done = await run(() =>
          avalonGoBack(
            (shown) =>
              runAvalonCommand(app.registry, undoCmd, {
                environmentId,
                input: { orgId, space, version: backTo, over: version, ...shown },
              }),
            mayShow,
          ),
        );
        if (done !== null) refresh();
        return done;
      },
    };
  }

  return { useAvalonEngineAdjust };
}
