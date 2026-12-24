import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_DRAFT_DISCARD,
  AVALON_DRAFT_OWNER,
  avalonDraftChanged,
  avalonDraftFixAll,
  avalonDraftFixOne,
  avalonDraftStanding,
  useAvalonDraftGone,
  useAvalonDraftMoves,
  type AvalonEngineProblem,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonEngineDraftRole,
  AvalonEngineDraftView,
  AvalonEnginePageView,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { use, useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { retryAvalonAccess } from "../avalonClient";
import { useAvalonAskChief } from "../avalonNavSpaces";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { AvalonWorkNotice } from "../AvalonWorkParts";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonHostAt } from "../useAvalonHost";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonCompany";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import { DraftPickerContext } from "./build/draftPickerContext";
import { DraftRoleBar } from "./build/DraftRoleBar";
import {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryAct,
  useAvalonEngineDraftTryList,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftTryReset,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
} from "./build/avalonEngineBuildHooks";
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
    /** Goes to the live Space, asking there who should have these. */
    readonly onLive: (asks?: ReadonlyArray<string>) => void;
    /** Goes to where the drafts are listed. */
    readonly onLeave: () => void;
    /** Opened from Settings: the revision they just made, checked by itself, or 0. */
    readonly made: number | null;
    readonly onSettings: () => void;
  },
) {
  const { environmentId, orgId, draftId, record } = props;
  const gt = useGT();
  const m = useMessages();
  const target = { environmentId, orgId };
  const zone = useAvalonWorkDirectory(target, true).names.zone ?? undefined;
  const owner = useAvalonOwnerLevel(environmentId);
  const online = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";

  const [role, setRole] = useState(AVALON_DRAFT_OWNER);
  const [screen, setScreen] = useState<string | undefined>(props.screen);
  const [sandboxVersion, setSandboxVersion] = useState(0);
  const [dirtyLocal, setDirtyLocal] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reset, setReset] = useState(false);
  const [updatedNotice, setUpdatedNotice] = useState<string | null>(null);

  const read = useAvalonEngineDraft(target, draftId);
  const { draft } = read;
  const view = draft._tag === "ready" ? draft.value : null;
  const rev = view?.rev ?? null;

  const studioRead = useAvalonEngineDraftStudio(target, { draftId, rev });
  const studio = studioRead._tag === "ready" ? studioRead.value : null;
  const watch = useAvalonEngineDraftWatch(target, draftId, owner && draft._tag !== "refused");
  const pulse = watch._tag === "ready" ? watch.value : null;
  const gone = !read.discarding && (draft._tag === "gone" || watch._tag === "gone");
  useAvalonDraftGone(gone, read.refreshShown);

  const canPreview = view !== null && view.problems.length === 0;
  const activeRole = role === AVALON_DRAFT_OWNER ? undefined : role;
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

  useAvalonDraftMoves(pulse, (now, saved) => {
    if (saved) {
      setDirtyLocal(false);
      setSandboxVersion((n) => n + 1);
      setUpdatedNotice(avalonDraftChanged(m, now));
    }
    read.refresh();
    studioRead.refresh();
  });

  const handleCheck = () => {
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
          title={m(AVALON_ENGINE_PAGE_COPY.onlyOwnersBuild)}
          detail={gt`Ask a company owner to review or publish this draft.`}
        />
      </div>
    );
  }

  if (gone) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-6">
        <AvalonWorkNotice title={m(AVALON_DRAFT_DISCARD.gone)} />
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
  const changesLive = view !== null && view.over !== null;
  const pageState: EnginePageState =
    stateOf(draft) ??
    (view !== null && view.problems.length > 0
      ? { _tag: "blank", name }
      : roleRefused
        ? { _tag: "blank", name }
        : pageOf(tryHome));

  const roles: ReadonlyArray<AvalonEngineDraftRole> = studio?.roles ?? [
    { id: AVALON_DRAFT_OWNER, name: gt`Owner`, says: [] },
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
    // What someone adds while trying never goes live. With no live Space to compare it with, an
    // "Added" here reads as kept, so a new one is only looked at.
    may: online && tryAct.may && changesLive,
    ListRead: DraftSandboxListRead,
    saves: sandboxVersion,
    act: async (commands) => {
      const answer = await tryAct.act(commands);
      if (answer._tag === "done") {
        setDirtyLocal(true);
        setReset(false);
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
      setReset(true);
    }
  };

  const handlePublish = async (
    card: NonNullable<AvalonEngineDraftView["card"]>,
    why: string | undefined,
  ) => {
    const result = await publish.publish(card, why);
    if (result.ok) props.onLive(result.asks);
  };

  const handleDiscard = async ({ rev, over }: AvalonEngineDraftView) => {
    const problem = await read.discard(rev);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
    else if (over === null) props.onLeave();
    else props.onLive();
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
                busy={publish.busy || read.discarding}
                online={online}
                mayPublish={publish.may}
                zone={zone}
                problem={publish.problem ?? read.problem}
                onCheck={handleCheck}
                onFixOne={
                  askChief === null || asking
                    ? null
                    : (one: AvalonEngineProblem) =>
                        void sendToChief(avalonDraftFixOne(m, name, one))
                }
                onFixAll={
                  askChief === null || asking
                    ? null
                    : () =>
                        void sendToChief(
                          avalonDraftFixAll(
                            m,
                            name,
                            avalonDraftStanding(view, read.progress).problems,
                          ),
                        )
                }
                onOpenLive={() => props.onLive()}
                onConnect={() => openAvalonSettings(router.history, "connections")}
                onPublish={(card, why) => void handlePublish(card, why)}
                onDiscard={read.mayDiscard ? () => void handleDiscard(view) : null}
              />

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
                  interactive={changesLive}
                />
              ) : null}

              <span role="status" className="sr-only">
                {reset ? gt`Sample records reset.` : ""}
              </span>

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
