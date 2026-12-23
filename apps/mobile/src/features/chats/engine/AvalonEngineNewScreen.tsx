import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_DRAFT_OWNER,
  avalonLikeStarterAsk,
  avalonNewSpaceAsk,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonEngineStarter } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { AvalonWorkFrame, AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { avalonHaptics } from "../avalonHaptics";
import { targetOf } from "../components/AvalonFormShell";
import { retryAvalonAccess } from "../state/avalonClient";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { engineIcon } from "./engineIcon";
import { EngineTryAs } from "./EngineTryAs";
import { EngineWaiting } from "./EngineWaiting";
import { useAvalonEngineOwner } from "./govern/useAvalonEngineGovern";
import { AvalonEnginePage } from "./AvalonEnginePage";
import {
  useEngineAskChief,
  useAvalonEngineStarterPage,
  useAvalonEngineStarters,
  useAvalonEngineStarterUse,
} from "./useEngineBuild";

type NewParams = { readonly environmentId: string; readonly orgId: string };

function Gone() {
  const navigation = useNavigation();
  const m = useMessages();
  return (
    <AvalonWorkFrame title={m(AVALON_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
      <EmptyState
        variant="plain"
        title={m(AVALON_SPACE_COPY.gone)}
        detail={m(AVALON_SPACE_COPY.goneDetail)}
      />
    </AvalonWorkFrame>
  );
}

/** Starting a Space: say what to keep track of, or look round a ready-made one and use it. */
export function AvalonEngineNewScreen({ route }: StaticScreenProps<NewParams>) {
  const target = targetOf(route.params);
  return target === null ? <Gone /> : <NewSpace target={target} />;
}

function NewSpace({ target }: { readonly target: AvalonWorkTarget }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const owner = useAvalonEngineOwner(target.environmentId);
  const chief = useEngineAskChief(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const starters = useAvalonEngineStarters(target, owner);
  const pull = useAvalonListPull(false, starters.refresh);
  const [words, setWords] = useState("");
  const states: Readonly<Record<AvalonEngineStarter["status"], string | undefined>> = {
    available: undefined,
    live: gt({ context: "state of a Space people use" })`Live`,
    draft: gt({ context: "state of a Space nobody uses yet" })`Draft`,
    archived: gt({ context: "state of a Space put away" })`Archived`,
  };
  return (
    <AvalonWorkFrame form title={gt`New Space`} onBack={() => navigation.goBack()} pull={pull}>
      {chief === null ? (
        <Notice
          icon="bubble.left"
          message={
            owner
              ? gt`Set up a Chief of staff to describe a Space in a chat. You can start from a ready-made one below.`
              : gt`Your company needs a Chief of staff to build a Space in a chat. Ask an owner to set one up.`
          }
        />
      ) : (
        <View className="gap-3">
          <ListSection
            title={gt`What do you need to keep track of?`}
            footer={
              owner
                ? gt`This opens a chat with your Chief of staff, who builds a draft you can look at before anyone uses it.`
                : gt`Only an owner can publish Spaces, so this opens a chat to propose one.`
            }
          >
            <AvalonWorkTextField
              label={gt`In your own words`}
              value={words}
              multiline
              disabled={chief.busy}
              placeholder={gt`For example: site visits and who approved them`}
              onChangeText={setWords}
            />
          </ListSection>
          {chief.problem === null ? null : <Notice tone="danger" message={chief.problem} />}
          <Button
            fullWidth
            tone={words.trim() === "" ? "secondary" : "primary"}
            icon="bubble.left"
            label={gt`Ask Chief of staff`}
            loading={chief.busy}
            disabled={chief.busy || !online}
            onPress={() => chief.ask(avalonNewSpaceAsk(m, words))}
          />
        </View>
      )}
      {!owner ? null : starters._tag === "ready" ? (
        <ListSection
          title={gt`Ready-made Spaces`}
          footer={gt`Look round one with made-up records before you use it.`}
        >
          {starters.value.starters.length === 0 ? (
            <ListRowLayout label={gt`There are none yet.`} disabled />
          ) : (
            starters.value.starters.map((one) => {
              const state = states[one.status];
              return (
                <ListRow
                  key={one.space}
                  icon={engineIcon(one.icon)}
                  label={one.name}
                  description={one.summary}
                  {...(state === undefined ? {} : { detail: state })}
                  onPress={() =>
                    navigation.navigate("AvalonEngineStarter", { ...target, starter: one.space })
                  }
                />
              );
            })
          )}
        </ListSection>
      ) : starters._tag === "loading" ? (
        online ? (
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        ) : (
          <Notice message={gt`You're offline. Connect to see the ready-made Spaces.`} />
        )
      ) : starters._tag === "failed" ? (
        <AvalonLoadFailed
          title={gt`Couldn't load the ready-made Spaces`}
          cause={starters.cause}
          onRetry={() => {
            retryAvalonAccess(target.environmentId);
            starters.refresh();
          }}
        />
      ) : (
        <Notice message={gt`Only an owner can use a ready-made Space.`} />
      )}
    </AvalonWorkFrame>
  );
}

type StarterParams = NewParams & {
  readonly starter: string;
  /** One of its made-up records, seen as this role. */
  readonly record?: string;
  readonly role?: string;
};

/** A ready-made Space over its own made-up records, and the button that makes it a draft. */
export function AvalonEngineStarterScreen({ route }: StaticScreenProps<StarterParams>) {
  const target = targetOf(route.params);
  return target === null ? <Gone /> : <Starter target={target} params={route.params} />;
}

const nothing = () => {};

function Starter(props: { readonly target: AvalonWorkTarget; readonly params: StarterParams }) {
  const { target, params } = props;
  const { record, starter: space } = params;
  const navigation = useNavigation();
  const gt = useGT();
  const { zone } = useAvalonWorkZone(target);
  const [role, setRole] = useState(params.role ?? AVALON_DRAFT_OWNER);
  const [screen, setScreen] = useState<string | undefined>();
  const read = useAvalonEngineStarterPage(target, {
    space,
    role,
    ...(record === undefined ? { screen } : { record }),
  });
  // An owner opens every screen, so the roles to look as stay here when one of them is refused.
  const { refresh: refreshAll, ...all } = useAvalonEngineStarterPage(target, {
    space,
    role: AVALON_DRAFT_OWNER,
  });
  const starters = useAvalonEngineStarters(target, record === undefined);
  const one =
    starters._tag === "ready"
      ? starters.value.starters.find((each) => each.space === space)
      : undefined;
  const pull = useAvalonListPull(false, read.refresh);
  const back = () => navigation.goBack();
  if (all._tag !== "ready")
    return <EngineWaiting state={all} title={one?.name ?? ""} onRetry={refreshAll} />;
  const tryAs = <EngineTryAs roles={all.value.roles} role={role} onRole={setRole} />;
  const head =
    record !== undefined ? (
      <Notice icon="pencil" message={gt`This record is made up, to show how it looks.`} />
    ) : (
      <View className="gap-5">
        {one === undefined ? null : <UseStarter target={target} starter={one} />}
        {tryAs}
      </View>
    );
  if (read._tag !== "ready") {
    if (read._tag !== "refused" || record !== undefined)
      return (
        <EngineWaiting
          state={read}
          title={one?.name ?? ""}
          record={record !== undefined}
          onRetry={read.refresh}
        />
      );
    return (
      <AvalonWorkFrame title={one?.name ?? all.value.page.space.name} onBack={back}>
        {head}
        <Notice
          icon="eye.slash"
          message={gt`This role can't open this page. Look at it as someone else.`}
        />
      </AvalonWorkFrame>
    );
  }
  const { page } = read.value;
  return (
    <AvalonEnginePage
      page={page}
      zone={zone}
      target={target}
      place={null}
      send={() => Promise.resolve({ _tag: "unsent", say: "", retry: false })}
      bar={{
        title: undefined,
        label: gt`Pages in ${{ space: page.space.name }}`,
        tabs:
          page.space.screens.length < 2
            ? []
            : page.space.screens.map((each) => ({
                id: each.id,
                label: each.label,
                selected: each.id === page.screen.id,
                onPress: () => setScreen(each.id),
              })),
      }}
      pull={pull}
      draft={head}
      onBack={back}
      onOpen={(row) =>
        navigation.dispatch(
          StackActions.push("AvalonEngineStarter", {
            ...target,
            starter: space,
            record: row.id,
            role,
          }),
        )
      }
      onOpenFile={nothing}
      onForm={nothing}
    />
  );
}

/** What it is for and what comes with it, then using it, or having one like it built. */
function UseStarter(props: {
  readonly target: AvalonWorkTarget;
  readonly starter: AvalonEngineStarter;
}) {
  const { target, starter } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const chief = useEngineAskChief(target);
  const { busy, createDraft, may, problem } = useAvalonEngineStarterUse(target);
  const adds = starter.status === "available";
  const open = (draft: string) =>
    navigation.dispatch(StackActions.replace("AvalonEngineDraft", { ...target, draft }));
  const use = async () => {
    if (starter.status === "draft") return open(starter.space);
    if (!adds)
      return navigation.dispatch(
        StackActions.replace("AvalonEngine", { ...target, space: starter.space }),
      );
    const made = await createDraft(starter.space);
    if (made === null) return avalonHaptics.error();
    avalonHaptics.success();
    open(made.draftId);
  };
  return (
    <View className="gap-3">
      <Text textRole="body" className="px-2 text-foreground">
        {starter.summary}
      </Text>
      {starter.needs.length === 0 ? null : (
        <Notice
          message={gt`It also uses ${{ names: starter.needs.map((need) => need.name).join(", ") }}, which you get as a draft with it.`}
        />
      )}
      {problem === null ? null : <Notice tone="danger" message={problem} />}
      <Button
        fullWidth
        tone="primary"
        label={
          starter.status === "live"
            ? gt`Open ${{ name: starter.name }}`
            : starter.status === "draft"
              ? gt`Open the draft`
              : starter.status === "archived"
                ? gt`Open the archived one`
                : gt`Use this Space`
        }
        loading={busy}
        disabled={busy || (adds && (!online || !may))}
        onPress={() => void use()}
      />
      {chief === null ? null : (
        <>
          <Button
            fullWidth
            tone="secondary"
            icon="bubble.left"
            label={gt`Ask for one like it`}
            loading={chief.busy}
            disabled={chief.busy || !online}
            onPress={() => chief.ask(avalonLikeStarterAsk(m, starter.name))}
          />
          {chief.problem === null ? null : <Notice tone="danger" message={chief.problem} />}
        </>
      )}
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {!adds
          ? gt`The records below are made up.`
          : !online
            ? gt`You're offline. Connect to use this Space.`
            : may
              ? gt`You get a draft to check first. Nobody else sees it, and the records below are made up.`
              : gt`Use a phone where you signed in as an owner to add it.`}
      </Text>
    </View>
  );
}
