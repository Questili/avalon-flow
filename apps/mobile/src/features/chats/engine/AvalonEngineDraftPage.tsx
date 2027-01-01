import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_DRAFT_DISCARD,
  AVALON_DRAFT_OWNER,
  avalonDraftChanged,
  useAvalonDraftGone,
  useAvalonDraftMoves,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import { avalonEngineNow } from "@t3tools/client-runtime/avalon/engine/cells";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { useNowMinuteMs } from "../../../lib/clock";
import {
  useAvalonHomeCurrency,
  useAvalonClosedDays,
  useAvalonCompanyCountry,
} from "../state/useAvalonMoney";
import { EngineForm } from "./EngineForm";
import { EnginePracticeSheet } from "./EnginePracticeSheet";
import { engineOpenForm, type EnginePageForm } from "./enginePageActions";
import { engineLocale } from "./enginePage";
import type { EngineSend } from "./useEngineActs";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { AvalonWorkFrame } from "../components/AvalonWorkPieces";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { avalonHaptics } from "../avalonHaptics";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineDraft } from "./EngineDraft";
import { engineDraftBack, engineDraftLeave } from "./engineDraftWays";
import { EngineTryAs } from "./EngineTryAs";
import { EngineWaiting } from "./EngineWaiting";
import { useAvalonEngineOwner } from "./govern/useAvalonEngineGovern";
import { AvalonEnginePage } from "./AvalonEnginePage";
import {
  useEngineAskChief,
  useAvalonEngineDraftTryAct,
  useAvalonEngineDraftTryReset,
  practiceChoices,
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
} from "./useEngineBuild";
import { useAvalonEngineDraft } from "./useAvalonEngine";

const nothing = () => {};

/** A Space nobody uses yet: its check, going live, and its pages over made-up records. */
export function AvalonEngineDraftPage(props: {
  readonly target: AvalonWorkTarget;
  readonly draftId: string;
  readonly screen?: string | undefined;
  /** One of its made-up records, seen as `role`. */
  readonly record?: string | undefined;
  readonly role?: string | undefined;
}) {
  const { target, draftId, record } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const owner = useAvalonEngineOwner(target.environmentId);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const { zone } = useAvalonWorkZone(target);
  const [screen, setScreen] = useState(props.screen);
  const [role, setRole] = useState(props.role ?? AVALON_DRAFT_OWNER);
  /** Goes up when someone else saves the draft, whose made-up records then start again. */
  const [version, setVersion] = useState(0);
  const [changed, setChanged] = useState<string | null>(null);

  const held = useAvalonEngineDraft(target, draftId);
  const { draft } = held;
  const view = draft._tag === "ready" ? draft.value : null;
  const rev = view?.rev ?? null;
  const { refresh: refreshStudio, ...read } = useAvalonEngineDraftStudio(target, { draftId, rev });
  const studio = read._tag === "ready" ? read.value : null;
  const watch = useAvalonEngineDraftWatch(target, draftId, owner && draft._tag !== "refused");
  const pulse = watch._tag === "ready" ? watch.value : null;
  /** Discarded here, once its reader had gone on to another screen. */
  const [discarded, setDiscarded] = useState(false);
  const gone = discarded || (!held.discarding && (draft._tag === "gone" || watch._tag === "gone"));
  useAvalonDraftGone(gone, held.refreshShown);
  const page = useAvalonEngineDraftTryPage(target, {
    draftId,
    rev,
    enabled: view !== null && view.problems.length === 0,
    ...(role === AVALON_DRAFT_OWNER ? {} : { role }),
    ...(record === undefined ? { screen } : { record }),
    version,
  });
  const activeRole = role === AVALON_DRAFT_OWNER ? undefined : role;
  const trial = useAvalonEngineDraftTryAct(target, draftId, activeRole);
  const reset = useAvalonEngineDraftTryReset(target, draftId);
  const [form, setForm] = useState<(EnginePageForm & { rev: number }) | null>(null);
  const now = useNowMinuteMs();
  const locale = useLocale();
  const home = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);
  const closed = useAvalonClosedDays(target);
  const publish = useAvalonEnginePublish(target);
  const chief = useEngineAskChief(target);
  const again = () => {
    return Promise.all([held.refresh(), refreshStudio()]);
  };
  const pull = useAvalonListPull(false, () => Promise.all([again(), page.refresh()]));
  useAvalonDraftMoves(pulse, (now, saved) => {
    if (saved) {
      setForm(null);
      setVersion((count) => count + 1);
      setChanged(avalonDraftChanged(m, now));
    }
    void again();
  });
  const check = () => {
    publish.clear();
    held.check();
  };
  useAvalonCheckOnArrival({
    made: owner ? 0 : null,
    draft: view,
    online,
    refresh: held.refresh,
    check,
  });

  const back = () => navigation.goBack();
  const openLive = (space: string, asks?: ReadonlyArray<string>) =>
    navigation.dispatch(StackActions.replace("AvalonEngine", { ...target, space, asks }));
  if (draft._tag === "refused")
    return (
      <AvalonWorkFrame title={gt`New Space`} onBack={back}>
        <EmptyState
          variant="plain"
          title={m(AVALON_ENGINE_PAGE_COPY.onlyOwnersBuild)}
          detail={gt`Ask an owner to publish it.`}
        />
      </AvalonWorkFrame>
    );
  if (gone)
    return (
      <AvalonWorkFrame title={gt`New Space`} onBack={back}>
        <Notice icon="trash" message={m(AVALON_DRAFT_DISCARD.gone)} />
      </AvalonWorkFrame>
    );
  if (draft._tag !== "ready")
    return <EngineWaiting state={draft} title={gt`New Space`} onRetry={held.refresh} />;
  const { value } = draft;
  const name = value.name ?? draftId;
  const valid = value.problems.length === 0 && value.live !== true;
  const practice = valid && trial.may && online && !reset.busy;
  const refreshPractice = () => {
    setForm(null);
    setVersion((count) => count + 1);
    void refreshStudio();
  };
  const send: EngineSend = async (commands) => {
    if (!practice) return { _tag: "unsent", say: gt`Reconnect to try this draft.`, retry: true };
    const result = await trial.act(commands);
    if (result._tag === "done") refreshPractice();
    return result;
  };
  const tools = valid ? (
    <View className="gap-2">
      <Notice icon="pencil" message={m(AVALON_SCREEN_COPY.practiceRecordsNotice)} />
      {studio === null ? null : (
        <EngineTryAs
          roles={studio.roles}
          role={role}
          onRole={(next) => {
            setForm(null);
            setRole(next);
          }}
        />
      )}
      <Button
        label={gt`Reset practice records`}
        tone="outline"
        loading={reset.busy}
        disabled={!practice || trial.busy}
        onPress={() =>
          void reset.reset().then((ok) => {
            if (!ok) return Dialog.alert(gt`Couldn’t reset practice records.`);
            refreshPractice();
            if (record !== undefined) back();
          })
        }
      />
    </View>
  ) : null;
  const about =
    record !== undefined ? (
      tools
    ) : (
      <View className="gap-5">
        <EngineDraft
          target={target}
          draft={value}
          studio={studio}
          viewers={pulse?.viewers ?? studio?.viewers ?? []}
          changed={changed}
          onChangedRead={() => setChanged(null)}
          checking={held.checking || pulse?.checking === true}
          busy={publish.busy || held.discarding}
          online={online}
          mayPublish={publish.may}
          problem={publish.problem ?? held.problem}
          chief={chief}
          onPublish={(card, why) =>
            void publish.publish(card, why).then((result) => {
              if (!result.ok) {
                avalonHaptics.error();
                return again();
              }
              avalonHaptics.success();
              if (!engineDraftLeave(navigation, () => openLive(value.space, result.asks)))
                void again();
            })
          }
          onConnect={() => navigation.navigate("AvalonConnections", { ...target })}
          onOpenLive={() => openLive(value.space)}
          onDiscard={
            held.mayDiscard
              ? () =>
                  void held.discard(value.rev).then((problem) => {
                    if (problem !== null) {
                      avalonHaptics.error();
                      return Dialog.alert(problem);
                    }
                    avalonHaptics.success();
                    const left = engineDraftBack(navigation, () =>
                      navigation.dispatch(StackActions.replace("AvalonAllSpaces", target)),
                    );
                    if (!left) setDiscarded(true);
                  })
              : null
          }
        />
        {tools}
      </View>
    );
  if (page._tag !== "ready")
    return (
      <AvalonWorkFrame title={name} onBack={back} pull={pull}>
        {about}
        {value.problems.length > 0 ? null : page._tag === "loading" ? (
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        ) : page._tag === "refused" ? (
          <Notice
            icon="eye.slash"
            message={gt`This role can't open this page. Look at it as someone else.`}
          />
        ) : page._tag === "failed" ? (
          <AvalonLoadFailed
            title={gt`Couldn't load its page`}
            cause={page.cause}
            onRetry={page.refresh}
          />
        ) : (
          <Notice message={m(AVALON_ENGINE_PAGE_COPY.goneSentence)} />
        )}
      </AvalonWorkFrame>
    );
  const open = (row: Pick<AvalonEngineRow, "id">) => {
    setForm(null);
    navigation.dispatch(
      StackActions.push("AvalonEngineRecord", {
        ...target,
        space: draftId,
        draft: draftId,
        record: row.id,
        role,
      }),
    );
  };
  const closeForm = () => {
    if (!trial.busy) setForm(null);
  };
  return (
    <>
      <AvalonEnginePage
        page={page.value}
        zone={zone}
        target={target}
        place={null}
        send={Object.assign(send, { practice })}
        bar={{
          title: undefined,
          label: gt`Pages in ${{ space: page.value.space.name }}`,
          tabs:
            page.value.space.screens.length < 2
              ? []
              : page.value.space.screens.map((one) => ({
                  id: one.id,
                  label: one.label,
                  selected: one.id === page.value.screen.id,
                  onPress: () => setScreen(one.id),
                })),
        }}
        pull={pull}
        draft={about}
        onBack={back}
        onOpen={open}
        onOpenFile={nothing}
        onForm={engineOpenForm(page.value, open, (next) => setForm({ ...next, rev: value.rev }))}
      />
      {form === null || form.rev !== rev || !valid ? null : (
        <EnginePracticeSheet busy={trial.busy} onClose={closeForm}>
          <EngineForm
            practice
            target={target}
            doable={form.doable}
            row={form.row}
            about={form.about}
            stage={form.stage}
            became={form.became}
            currency={form.currency ?? home ?? null}
            country={country}
            closed={closed}
            context={{
              now: avalonEngineNow(form.today, now, zone ?? undefined),
              zone: zone ?? undefined,
              locale: engineLocale(locale),
              m,
            }}
            choices={practiceChoices(
              target,
              draftId,
              value.space,
              activeRole,
              studio?.people ?? [],
            )}
            files={async () => []}
            uploadFile={async () => ({
              ok: false,
              problem: gt`Practice records don’t use real files.`,
            })}
            send={send}
            takeBack={({ back }) => send(back)}
            onTyped={nothing}
            onClose={closeForm}
            onSaved={() => setForm(null)}
            onOpen={open}
            onAdd={nothing}
          />
        </EnginePracticeSheet>
      )}
    </>
  );
}
