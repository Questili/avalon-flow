import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import type { KinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinEngineDraftView, KinEnginePageView } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { retryKinAccess } from "../kinClient";
import { useKinAskChief } from "../kinNavSpaces";
import { useNowMinuteMs } from "../useKinClock";
import { useKinHostAt } from "../useKinHost";
import { useKinHomeCurrency } from "../useKinMoney";
import type { KinWorkTarget } from "../useKinWork";
import { EngineDraftFrame } from "./EngineDraft";
import { StillListRead, type EngineHost } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";
import { useKinEngineDraft } from "./kinEngineHooks";

/** A Space being built, as its owner sees it before anyone uses it. */
export function LiveEngineDraft(
  props: KinWorkTarget & {
    readonly draftId: string;
    readonly screen: string | undefined;
    readonly record: string | null;
    readonly main: boolean;
    readonly onOpen: (record: string | null) => void;
    readonly onLive: () => void;
  },
) {
  const { environmentId, orgId, draftId, record } = props;
  const gt = useGT();
  const target = { environmentId, orgId };
  const read = useKinEngineDraft(target, { draftId, screen: props.screen, record });
  const { draft } = read;
  const askChief = useKinAskChief(target);
  const [asking, setAsking] = useState(false);
  const online = kinHostLink(useKinHostAt(environmentId)) === "connected";
  const host: EngineHost = {
    target,
    me: "",
    people: [],
    zone: undefined,
    now: useNowMinuteMs(),
    currency: useKinHomeCurrency(target),
    online,
    may: false,
    made: true,
    ListRead: StillListRead,
    saves: 0,
    act: async () => ({ _tag: "unsent", say: "", retry: false }),
    open: (row) => props.onOpen(row?.id ?? null),
  };
  const retry = () => {
    retryKinAccess(environmentId);
    read.refresh();
    read.refreshPage();
  };
  const stateOf = (
    state: KinWorkReadState<KinEnginePageView> | KinWorkReadState<KinEngineDraftView>,
  ): EnginePageState | null => {
    if (state._tag === "loading") return { _tag: "loading" };
    if (state._tag === "failed") return { _tag: "failed", cause: state.cause, retry };
    return state._tag === "ready" ? null : { _tag: "gone" };
  };
  const pageOf = (page: KinWorkReadState<KinEnginePageView>): EnginePageState =>
    page._tag === "ready"
      ? { _tag: "ready", page: page.value, readAt: null }
      : (stateOf(page) ?? { _tag: "loading" });
  const view = draft._tag === "ready" ? draft.value : null;
  const name = view?.name ?? draftId;
  const state: EnginePageState =
    stateOf(draft) ??
    (view !== null && view.problems.length > 0 ? { _tag: "blank", name } : pageOf(read.home));
  const fix = async () => {
    if (askChief === null) return;
    setAsking(true);
    const problem = await askChief(gt`Please fix the draft of ${name}, then check it again.`);
    setAsking(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  return (
    <EnginePage
      state={state}
      record={record === null || state._tag !== "ready" ? null : pageOf(read.opened)}
      host={host}
      main={props.main}
      notice={
        view === null ? null : (
          <EngineDraftFrame
            draft={view}
            progress={read.progress}
            checking={read.checking}
            busy={read.busy}
            online={online}
            problem={read.problem}
            onCheck={read.check}
            onFix={askChief === null || asking ? null : () => void fix()}
            onOpenLive={props.onLive}
            onPublish={(card, answer) => void read.publish(card, answer)}
          />
        )
      }
    />
  );
}
