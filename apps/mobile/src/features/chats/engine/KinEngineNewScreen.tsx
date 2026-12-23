import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_DRAFT_OWNER,
  kinLikeStarterAsk,
  kinNewSpaceAsk,
} from "@t3tools/client-runtime/kin/engine/drafts";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinEngineStarter } from "@t3tools/contracts";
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
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinWorkFrame, KinWorkTextField } from "../components/KinWorkPieces";
import { useKinListPull } from "../components/useKinListPull";
import { kinHaptics } from "../kinHaptics";
import { targetOf } from "../components/KinFormShell";
import { retryKinAccess } from "../state/kinClient";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { engineIcon } from "./engineIcon";
import { EngineTryAs } from "./EngineTryAs";
import { EngineWaiting } from "./EngineWaiting";
import { useKinEngineOwner } from "./govern/useKinEngineGovern";
import { KinEnginePage } from "./KinEnginePage";
import {
  useEngineAskChief,
  useKinEngineStarterPage,
  useKinEngineStarters,
  useKinEngineStarterUse,
} from "./useEngineBuild";

type NewParams = { readonly environmentId: string; readonly orgId: string };

function Gone() {
  const navigation = useNavigation();
  const m = useMessages();
  return (
    <KinWorkFrame title={m(KIN_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
      <EmptyState
        variant="plain"
        title={m(KIN_SPACE_COPY.gone)}
        detail={m(KIN_SPACE_COPY.goneDetail)}
      />
    </KinWorkFrame>
  );
}

/** Starting a Space: say what to keep track of, or look round a ready-made one and use it. */
export function KinEngineNewScreen({ route }: StaticScreenProps<NewParams>) {
  const target = targetOf(route.params);
  return target === null ? <Gone /> : <NewSpace target={target} />;
}

function NewSpace({ target }: { readonly target: KinWorkTarget }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const owner = useKinEngineOwner(target.environmentId);
  const chief = useEngineAskChief(target);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const starters = useKinEngineStarters(target, owner);
  const pull = useKinListPull(false, starters.refresh);
  const [words, setWords] = useState("");
  const states: Readonly<Record<KinEngineStarter["status"], string | undefined>> = {
    available: undefined,
    live: gt({ context: "state of a Space people use" })`Live`,
    draft: gt({ context: "state of a Space nobody uses yet" })`Draft`,
    archived: gt({ context: "state of a Space put away" })`Archived`,
  };
  return (
    <KinWorkFrame form title={gt`New Space`} onBack={() => navigation.goBack()} pull={pull}>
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
            <KinWorkTextField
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
            onPress={() => chief.ask(kinNewSpaceAsk(m, words))}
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
                    navigation.navigate("KinEngineStarter", { ...target, starter: one.space })
                  }
                />
              );
            })
          )}
        </ListSection>
      ) : starters._tag === "loading" ? (
        online ? (
          <KinSkeletonStatus label={gt`Loading`}>
            <KinWorkRowSkeletons />
          </KinSkeletonStatus>
        ) : (
          <Notice message={gt`You're offline. Connect to see the ready-made Spaces.`} />
        )
      ) : starters._tag === "failed" ? (
        <KinLoadFailed
          title={gt`Couldn't load the ready-made Spaces`}
          cause={starters.cause}
          onRetry={() => {
            retryKinAccess(target.environmentId);
            starters.refresh();
          }}
        />
      ) : (
        <Notice message={gt`Only an owner can use a ready-made Space.`} />
      )}
    </KinWorkFrame>
  );
}

type StarterParams = NewParams & {
  readonly starter: string;
  /** One of its made-up records, seen as this role. */
  readonly record?: string;
  readonly role?: string;
};

/** A ready-made Space over its own made-up records, and the button that makes it a draft. */
export function KinEngineStarterScreen({ route }: StaticScreenProps<StarterParams>) {
  const target = targetOf(route.params);
  return target === null ? <Gone /> : <Starter target={target} params={route.params} />;
}

const nothing = () => {};

function Starter(props: { readonly target: KinWorkTarget; readonly params: StarterParams }) {
  const { target, params } = props;
  const { record, starter: space } = params;
  const navigation = useNavigation();
  const gt = useGT();
  const { zone } = useKinWorkZone(target);
  const [role, setRole] = useState(params.role ?? KIN_DRAFT_OWNER);
  const [screen, setScreen] = useState<string | undefined>();
  const read = useKinEngineStarterPage(target, {
    space,
    role,
    ...(record === undefined ? { screen } : { record }),
  });
  // An owner opens every screen, so the roles to look as stay here when one of them is refused.
  const { refresh: refreshAll, ...all } = useKinEngineStarterPage(target, {
    space,
    role: KIN_DRAFT_OWNER,
  });
  const starters = useKinEngineStarters(target, record === undefined);
  const one =
    starters._tag === "ready"
      ? starters.value.starters.find((each) => each.space === space)
      : undefined;
  const pull = useKinListPull(false, read.refresh);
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
      <KinWorkFrame title={one?.name ?? all.value.page.space.name} onBack={back}>
        {head}
        <Notice
          icon="eye.slash"
          message={gt`This role can't open this page. Look at it as someone else.`}
        />
      </KinWorkFrame>
    );
  }
  const { page } = read.value;
  return (
    <KinEnginePage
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
          StackActions.push("KinEngineStarter", {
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
function UseStarter(props: { readonly target: KinWorkTarget; readonly starter: KinEngineStarter }) {
  const { target, starter } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const chief = useEngineAskChief(target);
  const { busy, createDraft, may, problem } = useKinEngineStarterUse(target);
  const adds = starter.status === "available";
  const open = (draft: string) =>
    navigation.dispatch(StackActions.replace("KinEngineDraft", { ...target, draft }));
  const use = async () => {
    if (starter.status === "draft") return open(starter.space);
    if (!adds)
      return navigation.dispatch(
        StackActions.replace("KinEngine", { ...target, space: starter.space }),
      );
    const made = await createDraft(starter.space);
    if (made === null) return kinHaptics.error();
    kinHaptics.success();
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
            onPress={() => chief.ask(kinLikeStarterAsk(m, starter.name))}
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
