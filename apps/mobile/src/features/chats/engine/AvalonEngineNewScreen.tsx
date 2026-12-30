import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_READY_MADE_COPY as COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { AvalonEngineStarter } from "@t3tools/contracts/avalonEngineBuild";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonWorkFrame } from "../components/AvalonWorkPieces";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { targetOf } from "../components/AvalonFormShell";
import { retryAvalonAccess } from "../state/avalonClient";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonEnginePage } from "./AvalonEnginePage";
import {
  AddingReadyMade,
  AvalonReadyMadeSpaces,
  useAddReadyMade,
} from "../components/AvalonReadyMadeSpaces";
import { EngineWaiting } from "./EngineWaiting";
import { useAvalonEngineStarterPage, useAvalonEngineStarters } from "./useEngineBuild";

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

/** New Space: a box to say what to keep, and the ready-made ones not in use. */
export function AvalonEngineNewScreen({ route }: StaticScreenProps<NewParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  if (target === null) return <Gone />;
  return (
    <AvalonWorkFrame form title={m(COPY.newSpace)} onBack={() => navigation.goBack()}>
      <AvalonReadyMadeSpaces target={target} />
    </AvalonWorkFrame>
  );
}

type StarterParams = NewParams & {
  readonly starter: string;
  /** One of its made-up records. */
  readonly record?: string;
};

/** How a ready-made Space looks in use, over an invented company, and the button that adds it. */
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
  const [screen, setScreen] = useState<string | undefined>();
  const starters = useAvalonEngineStarters(target, record === undefined);
  const one =
    starters._tag === "ready"
      ? starters.value.starters.find((each) => each.space === space)
      : undefined;
  const read = useAvalonEngineStarterPage(target, {
    space,
    revision: one?.revision,
    ...(record === undefined ? { screen } : { record }),
  });
  const pull = useAvalonListPull(false, () =>
    Promise.all([read.refresh(), ...(record === undefined ? [starters.refresh()] : [])]),
  );
  const back = () => navigation.goBack();
  if (read._tag !== "ready")
    return (
      <EngineWaiting
        state={read}
        title={one?.name ?? ""}
        record={record !== undefined}
        onRetry={read.refresh}
      />
    );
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
      draft={
        one !== undefined ? (
          <AddStarter target={target} starter={one} />
        ) : starters._tag === "failed" ? (
          <AboutFailed target={target} cause={starters.cause} onRetry={starters.refresh} />
        ) : null
      }
      onBack={back}
      onOpen={(row) =>
        navigation.dispatch(
          StackActions.push("AvalonEngineStarter", { ...target, starter: space, record: row.id }),
        )
      }
      onOpenFile={nothing}
      onForm={nothing}
    />
  );
}

/** The sample is here, but not what is needed to add it. */
function AboutFailed(props: {
  readonly target: AvalonWorkTarget;
  readonly cause: unknown;
  readonly onRetry: () => Promise<void>;
}) {
  const gt = useGT();
  const [retrying, setRetrying] = useState(false);
  return (
    <AvalonLoadFailed
      variant="card"
      title={gt`Couldn't get this Space ready to add`}
      cause={props.cause}
      retrying={retrying}
      onRetry={() => {
        setRetrying(true);
        retryAvalonAccess(props.target.environmentId);
        void props.onRetry().finally(() => setRetrying(false));
      }}
    />
  );
}

/** What it is for, what comes with it, and adding it. */
function AddStarter(props: {
  readonly target: AvalonWorkTarget;
  readonly starter: AvalonEngineStarter;
}) {
  const { starter } = props;
  const m = useMessages();
  const adds = useAddReadyMade(props.target);
  return (
    <View className="gap-3">
      <Text textRole="body" className="px-2 text-foreground">
        {starter.summary}
        {starter.needs.length === 0
          ? null
          : ` ${m(COPY.comesWith(starter.needs.map((need) => need.name).join(", ")))}`}
      </Text>
      {adds.problem}
      {starter.status !== "available" ? null : adds.adding === null ? (
        <Button
          fullWidth
          tone="primary"
          label={m(COPY.add)}
          disabled={adds.disabled}
          onPress={() => void adds.add(starter)}
        />
      ) : (
        <View className="items-center py-3">
          <AddingReadyMade />
        </View>
      )}
    </View>
  );
}
