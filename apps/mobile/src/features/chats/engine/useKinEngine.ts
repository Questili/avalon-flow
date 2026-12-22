import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { makeKinEngineHooks } from "@t3tools/client-runtime/kin/engine/hooks";
import {
  createKinQueryAtomFamily,
  createKinRpcCommand,
} from "@t3tools/client-runtime/kin/kinAccess";
import { kinGuardedRead } from "@t3tools/client-runtime/kin/kinClient";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { retryWhileKinUnavailable } from "@t3tools/client-runtime/kin/kinStreams";
import { subscribeKinDynamic } from "@t3tools/client-runtime/kin/kinSubscription";
import { kinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import { makeKinLiveHooks } from "@t3tools/client-runtime/kin/react/kinHookApp";
import { createEnvironmentSubscriptionAtomFamily } from "@t3tools/client-runtime/state/runtime";
import type {
  KinEngineCheckProgress,
  KinEngineDraftView,
  KinEnginePageView,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { kinHookApp } from "../state/kinHookApp";
import { useKinWorkDirectory, type KinWorkTarget } from "../state/useKinWork";
import type { EngineChoices } from "./EngineFormFields";

const { kinHostConnected, registry, runtime } = kinHookApp;

export const { useKinEngineSpaces, useKinEnginePage, useKinEngineList, useKinEngineAct } =
  makeKinEngineHooks(kinHookApp);
const { useKinLiveScope } = makeKinLiveHooks(kinHookApp);

const pageRead = createKinRpcCommand(runtime, {
  label: "kin:engine:choice-page",
  tag: "kin.engine.page",
});
const listRead = createKinRpcCommand(runtime, {
  label: "kin:engine:choice-list",
  tag: "kin.engine.list",
});

/** The Space that shows a kind of record: the one being looked at when it can, else whichever does. */
export function useKinEngineSpaceOf(target: KinWorkTarget, space: string) {
  const spaces = useKinEngineSpaces(target);
  const cards = spaces._tag === "ready" ? spaces.value.spaces : [];
  return (kind: string) => {
    const holding = cards.filter((card) => card.kinds.some((one) => one.kind === kind));
    return (holding.find((card) => card.space === space) ?? holding[0])?.space ?? space;
  };
}

/** What a form's field can point at: this company's people, or the records of whichever Space has them. */
export function useKinEngineChoices(target: KinWorkTarget, space: string): EngineChoices {
  const { environmentId, orgId } = target;
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { people } = useKinWorkDirectory(target, true);
  return async (field, text) => {
    if (field.type._tag === "person") {
      const words = text.toLocaleLowerCase();
      return (
        people
          ?.filter((person) => person.displayName.toLocaleLowerCase().includes(words))
          .map((person) => ({ id: person.personId, text: person.displayName })) ?? null
      );
    }
    if (field.type._tag !== "link") return null;
    const { kind } = field.type;
    const from = spaceOf(kind);
    const online = () => kinHostConnected(environmentId);
    const page = await kinListSend({
      online,
      send: () =>
        runKinCommand(registry, pageRead, { environmentId, input: { orgId, space: from } }),
    });
    if (!page.ok) return null;
    const list = page.value.blocks.find((block) => block._tag === "list" && block.kind === kind);
    if (list?._tag !== "list") return null;
    const found = await kinListSend({
      online,
      send: () =>
        runKinCommand(registry, listRead, {
          environmentId,
          input: {
            orgId,
            space: from,
            screen: page.value.screen.id,
            block: list.id,
            ...(text === "" ? {} : { search: text }),
          },
        }),
    });
    return found.ok ? found.value.rows.map((row) => ({ id: row.id, text: row.title })) : null;
  };
}

interface Draft {
  readonly orgId: KinOrgId;
  readonly draftId: string;
}
type Seen<A> = A & { readonly viewer: string };
const readDraft = kinGuardedRead(
  createKinRpcCommand(runtime, { label: "kin:engine:draft:read", tag: "kin.engine.draft" }),
);
const readDraftPage = kinGuardedRead(
  createKinRpcCommand(runtime, {
    label: "kin:engine:draft-page:read",
    tag: "kin.engine.draftPage",
  }),
);
const draftAtom = createKinQueryAtomFamily(runtime, {
  label: "kin:engine:draft",
  execute: ({ viewer: _viewer, ...input }: Seen<Draft>) => readDraft(input),
  staleTimeMs: 0,
});
const draftPageAtom = createKinQueryAtomFamily(runtime, {
  label: "kin:engine:draft-page",
  execute: ({
    viewer: _viewer,
    ...input
  }: Seen<Draft & { readonly screen?: string; readonly record?: string }>) => readDraftPage(input),
  staleTimeMs: 0,
});
/** Each run of the check is a new one, so pressing Check again starts it again. */
const checkAtom = createEnvironmentSubscriptionAtomFamily(runtime, {
  label: "kin:engine:check",
  sensitiveInput: true,
  idleTtlMs: 0,
  completeWhen: (progress: KinEngineCheckProgress) => progress._tag === "finished",
  subscribe: ({ orgId, draftId }: Seen<Draft> & { readonly run: number }) =>
    retryWhileKinUnavailable(
      subscribeKinDynamic("kin.engine.check", () => Effect.succeed({ orgId, draftId })),
    ),
});
const noCheckAtom: ReturnType<typeof checkAtom> = Atom.make(AsyncResult.initial());
const publishCommand = createKinRpcCommand(runtime, {
  label: "kin:engine:publish",
  tag: "kin.engine.publish",
});

/** A draft's page over made-up records, its check, and the tap that makes it live. */
export function useKinEngineDraft(
  target: KinWorkTarget,
  ask: { readonly draftId: string; readonly screen?: string; readonly record?: string },
) {
  const { environmentId, orgId } = target;
  const { draftId } = ask;
  const scope = useKinLiveScope(target);
  const { viewer } = scope;
  const [run, setRun] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const held: Atom.Atom<AsyncResult.AsyncResult<KinEngineDraftView, unknown>> =
    viewer === null ? scope.atom : draftAtom({ environmentId, input: { orgId, draftId, viewer } });
  const paged: Atom.Atom<AsyncResult.AsyncResult<KinEnginePageView, unknown>> =
    viewer === null
      ? scope.atom
      : draftPageAtom({ environmentId, input: { ...ask, orgId, viewer } });
  const checked = useAtomValue(
    viewer === null || run === 0
      ? noCheckAtom
      : checkAtom({ environmentId, input: { orgId, draftId, viewer, run } }),
  );
  const refreshDraft = useAtomRefresh(held);
  const refreshPage = useAtomRefresh(paged);
  const check = AsyncResult.getOrElse(checked, () => null);
  return {
    draft: kinWorkReadState(useAtomValue(held)),
    page: kinWorkReadState(useAtomValue(paged)),
    refresh: () => {
      refreshDraft();
      refreshPage();
    },
    check,
    checking: run > 0 && check?._tag !== "finished" && !AsyncResult.isFailure(checked),
    checkFailure: AsyncResult.isFailure(checked) ? checked.cause : null,
    startCheck: () => {
      setProblem(null);
      setRun((n) => n + 1);
    },
    problem,
    publishing,
    /** The Space it became, or null when it wasn't published. */
    publish: async (checkId: string, answer: string | undefined) => {
      if (publishing) return null;
      setPublishing(true);
      setProblem(null);
      const result = await kinListSend({
        online: () => kinHostConnected(environmentId),
        send: () =>
          runKinCommand(registry, publishCommand, {
            environmentId,
            input: { orgId, draftId, checkId, ...(answer === undefined ? {} : { answer }) },
          }),
      });
      setPublishing(false);
      if (result.ok) return result.value;
      setProblem(result.problem);
      return null;
    },
  };
}
