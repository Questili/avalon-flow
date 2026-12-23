import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonEngineDraftRole,
  AvalonEngineDraftView,
  AvalonEnginePageView,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { retryAvalonAccess } from "../avalonClient";
import { useAvalonAskChief } from "../avalonNavSpaces";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { AvalonWorkNotice } from "../AvalonWorkParts";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonHostAt } from "../useAvalonHost";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonMoney";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import { DraftPickerContext } from "./build/draftPickerContext";
import {
  fixAllProblemsMessage,
  fixOneProblemMessage,
  type AvalonEngineProblem,
} from "./build/draftCopy";
import { DraftRoleBar, OWNER_DRAFT_ROLE } from "./build/DraftRoleBar";
import {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryAct,
  useAvalonEngineDraftTryList,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftTryReset,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
} from "./build/avalonEngineBuildHooks";
import { EngineAskPeople } from "./EngineAskPeople";
import { EngineDraftFrame } from "./EngineDraft";
import { StillListRead, type EngineHost, type EngineListReadProps } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";
import { useAvalonEngineDraft } from "./avalonEngineHooks";

/** A Space being built: interactive sample preview as any role, live diff, check progress and publish card. */
export function LiveEngineDraft(
  props: AvalonWorkTarget & {
    readonly draftId: string;
    readonly screen: string | undefined;
    readonly record: string | null;
    readonly main: boolean;
    readonly onOpen: (record: string | null) => void;
    readonly onLive: () => void;
    /** Opened from Settings: the revision they just made, checked by itself, or 0. */
    readonly made: number | null;
    readonly onSettings: () => void;
  },
) {
  const { environmentId, orgId, draftId, record } = props;
  const gt = useGT();
  const target = { environmentId, orgId };
  const zone = useAvalonWorkDirectory(target, true).names.zone ?? undefined;
  const owner = useAvalonOwnerLevel(environmentId);
  const online = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";

  const [role, setRole] = useState(OWNER_DRAFT_ROLE);
  const [screen, setScreen] = useState<string | undefined>(props.screen);
  const [sandboxVersion, setSandboxVersion] = useState(0);
  const [dirtyLocal, setDirtyLocal] = useState(false);
  const [asking, setAsking] = useState(false);
  const [startedCheckHere, setStartedCheckHere] = useState(false);
  /** What was just published here with nobody but owners in it. */
  const [asks, setAsks] = useState<ReadonlyArray<string>>([]);
  const [updatedNotice, setUpdatedNotice] = useState<string | null>(null);

  const read = useAvalonEngineDraft(target, { draftId, screen, record });
  const { draft } = read;
  const view = draft._tag === "ready" ? draft.value : null;
  const rev = view?.rev ?? null;

  const studioRead = useAvalonEngineDraftStudio(target, { draftId, rev });
  const studio = studioRead._tag === "ready" ? studioRead.value : null;
  const pulse = useAvalonEngineDraftWatch(target, draftId, owner && draft._tag !== "refused");

  const canPreview = view !== null && view.problems.length === 0;
  const activeRole = role === OWNER_DRAFT_ROLE ? undefined : role;
  const tryHome = useAvalonEngineDraftTryPage(target, {
    draftId,
    rev,
    enabled: canPreview,
    role: activeRole,
    screen,
    version: sandboxVersion,
  });
  const tryOpened = useAvalonEngineDraftTryPage(target, {
    draftId,
    rev,
    enabled: canPreview && record !== null,
    role: activeRole,
    record: record ?? undefined,
    version: sandboxVersion,
  });

  const tryAct = useAvalonEngineDraftTryAct(target, draftId, activeRole);
  const tryReset = useAvalonEngineDraftTryReset(target, draftId);
  const publish = useAvalonEnginePublish(target);
  const askChief = useAvalonAskChief(target);
  const router = useRouter();
  const now = useNowMinuteMs();
  const currency = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);

  // Sync live updates when another person or agent updates, checks or publishes this draft.
  const lastPulseRef = useRef<{
    readonly rev: number;
    readonly checking: boolean;
    readonly live: boolean;
    readonly hasCard: boolean;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to live server draft heartbeat from other viewers or agents
  useEffect(() => {
    if (pulse === null) return;
    const prev = lastPulseRef.current;
    lastPulseRef.current = {
      rev: pulse.rev,
      checking: pulse.checking,
      live: pulse.live,
      hasCard: pulse.hasCard,
    };
    if (prev === null) return;
    if (
      prev.rev !== pulse.rev ||
      prev.checking !== pulse.checking ||
      prev.live !== pulse.live ||
      prev.hasCard !== pulse.hasCard
    ) {
      if (prev.rev !== pulse.rev) {
        setDirtyLocal(false);
        setSandboxVersion((n) => n + 1);
        setUpdatedNotice(
          pulse.savedBy !== null
            ? gt`${{ name: pulse.savedBy.name }} changed this draft. The sample records started again.`
            : gt`This draft was changed. The sample records started again.`,
        );
      }
      read.refresh();
      studioRead.refresh();
    }
  }, [pulse, read, studioRead, gt]);

  const handleCheck = () => {
    setStartedCheckHere(true);
    publish.clear();
    read.check();
  };
  useAvalonCheckOnArrival({
    made: owner ? props.made : null,
    draft: view,
    online,
    refresh: read.refresh,
    check: handleCheck,
  });

  if (!owner || draft._tag === "refused") {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-6">
        <AvalonWorkNotice
          title={gt`Only an owner can build Spaces`}
          detail={gt`Ask a company owner to review or publish this draft.`}
        />
      </div>
    );
  }

  const retry = () => {
    retryAvalonAccess(environmentId);
    read.refresh();
    studioRead.refresh();
    tryHome.refresh();
    if (record !== null) tryOpened.refresh();
  };

  const stateOf = (
    state: AvalonWorkReadState<AvalonEnginePageView> | AvalonWorkReadState<AvalonEngineDraftView>,
  ): EnginePageState | null => {
    if (state._tag === "loading") return { _tag: "loading" };
    if (state._tag === "failed") return { _tag: "failed", cause: state.cause, retry };
    return state._tag === "ready" ? null : { _tag: "gone" };
  };

  const roleRefused = tryHome._tag === "refused";
  const pageOf = (page: AvalonWorkReadState<AvalonEnginePageView>): EnginePageState =>
    page._tag === "ready"
      ? { _tag: "ready", page: page.value, readAt: null }
      : (stateOf(page) ?? { _tag: "loading" });

  const name = view?.name ?? draftId;
  const pageState: EnginePageState =
    stateOf(draft) ??
    (view !== null && view.problems.length > 0
      ? { _tag: "blank", name }
      : roleRefused
        ? { _tag: "blank", name }
        : pageOf(tryHome));

  const roles: ReadonlyArray<AvalonEngineDraftRole> = studio?.roles ?? [
    { id: OWNER_DRAFT_ROLE, name: gt`Owner`, says: [] },
  ];
  const viewers = pulse?.viewers ?? studio?.viewers ?? [];
  const screens = tryHome._tag === "ready" ? tryHome.value.space.screens : [];

  const host: EngineHost = {
    target,
    me: roles.find((one) => one.id === role)?.samplePersonId ?? "",
    people: studio?.people ?? [],
    zone,
    now,
    currency,
    country,
    online,
    may: online && tryAct.may,
    ListRead: DraftSandboxListRead,
    saves: sandboxVersion,
    act: async (commands) => {
      const answer = await tryAct.act(commands);
      if (answer._tag === "done") {
        setDirtyLocal(true);
        setSandboxVersion((n) => n + 1);
      }
      return answer;
    },
    open: (row) => props.onOpen(row?.id ?? null),
  };

  const sendToChief = async (message: string) => {
    if (askChief === null) return;
    setAsking(true);
    const problem = await askChief(message);
    setAsking(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };

  const handleReset = async () => {
    const ok = await tryReset.reset();
    if (ok) {
      setDirtyLocal(false);
      props.onOpen(null);
      setSandboxVersion((n) => n + 1);
      studioRead.refresh();
      toastManager.add({ type: "success", title: gt`Sample records reset.` });
    }
  };

  const handlePublish = async (
    card: NonNullable<AvalonEngineDraftView["card"]>,
    answer: string | undefined,
    why: string | undefined,
  ) => {
    const result = await publish.publish(card, answer, why);
    if (result.ok) {
      setAsks(result.asks ?? []);
      read.refresh();
      studioRead.refresh();
    }
  };

  const showRoleBar = view !== null && view.problems.length === 0 && view.live !== true;
  const activeRoleLabel = roles.find((one) => one.id === role)?.name ?? gt`This role`;

  return (
    <DraftPickerContext
      value={{ draftId, rev: rev ?? 0, role: activeRole, version: sandboxVersion }}
    >
      <EnginePage
        state={pageState}
        record={record === null || pageState._tag !== "ready" ? null : pageOf(tryOpened)}
        host={host}
        main={props.main}
        notice={
          view === null ? null : (
            <div className="flex flex-col gap-3">
              {props.made === null || view.live === true ? null : (
                <Button size="sm" variant="ghost" className="self-start" onClick={props.onSettings}>
                  <ArrowLeftIcon />
                  {gt`Back to settings`}
                </Button>
              )}
              <EngineDraftFrame
                draft={view}
                studio={studio}
                viewers={viewers}
                updatedNotice={updatedNotice}
                onDismissUpdated={() => setUpdatedNotice(null)}
                progress={read.progress}
                checking={read.checking || pulse?.checking === true}
                joinedCheck={
                  !startedCheckHere && (view.checking === true || pulse?.checking === true)
                }
                busy={read.busy || publish.busy}
                online={online}
                mayPublish={publish.may}
                zone={zone}
                problem={publish.problem ?? read.problem}
                onCheck={handleCheck}
                onFixOne={
                  askChief === null || asking
                    ? null
                    : (one: AvalonEngineProblem) =>
                        void sendToChief(fixOneProblemMessage(gt, name, one))
                }
                onFixAll={
                  askChief === null || asking
                    ? null
                    : () => {
                        const list =
                          read.progress?._tag === "finished" &&
                          read.progress.report.problems.length > 0
                            ? read.progress.report.problems
                            : view.report !== undefined && view.report.problems.length > 0
                              ? view.report.problems
                              : view.problems;
                        void sendToChief(fixAllProblemsMessage(gt, name, list));
                      }
                }
                onClarifyAnswer={
                  askChief === null || asking
                    ? null
                    : (question, chosen) =>
                        void sendToChief(
                          chosen
                            ? gt`On the "${{ name }}" draft, the publish card asked "${{ question }}". I expected "${{ chosen }}" instead. Please update the Space and check it again.`
                            : gt`On the "${{ name }}" draft, the publish card asked "${{ question }}", which didn't match what I expect. Please review and update it.`,
                        )
                }
                onOpenLive={props.onLive}
                onConnect={() => openAvalonSettings(router.history, "connections")}
                onPublish={(card, answer, why) => void handlePublish(card, answer, why)}
              />

              {asks.length === 0 ? null : (
                <EngineAskPeople
                  target={target}
                  spaces={asks}
                  online={online}
                  onDone={() => setAsks([])}
                />
              )}

              {showRoleBar ? (
                <DraftRoleBar
                  roles={roles}
                  role={role}
                  onRole={(next) => {
                    setRole(next);
                    props.onOpen(null);
                  }}
                  screens={screens}
                  screen={screen ?? screens[0]?.id}
                  onScreen={(next) => {
                    setScreen(next);
                    props.onOpen(null);
                  }}
                  dirty={dirtyLocal || studio?.sandboxDirty === true}
                  resetting={tryReset.busy}
                  onReset={() => void handleReset()}
                  interactive
                />
              ) : null}

              {roleRefused ? (
                <AvalonWorkNotice
                  title={gt`${{ role: activeRoleLabel }} can't open this screen`}
                  detail={gt`People in this role won't see this screen when the Space goes live. Switch roles above to inspect another view, or ask your Chief of staff to adjust access.`}
                />
              ) : null}
            </div>
          )
        }
      />
    </DraftPickerContext>
  );
}

function DraftSandboxListRead(props: EngineListReadProps) {
  const scope = use(DraftPickerContext);
  if (scope === null) return <StillListRead {...props} />;
  return <SandboxList {...props} scope={scope} />;
}

function SandboxList(
  props: EngineListReadProps & {
    readonly scope: {
      readonly draftId: string;
      readonly rev: number;
      readonly role?: string | undefined;
      readonly version: number;
    };
  },
) {
  const read = useAvalonEngineDraftTryList(
    props.target,
    props.place,
    props.block,
    props.scope,
    props.start,
    props.saves,
  );
  return props.children(read);
}
