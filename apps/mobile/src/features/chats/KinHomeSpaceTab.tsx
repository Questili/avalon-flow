import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinEngineDoable, KinEnginePageView, KinEngineRow } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { EmptyState } from "../../components/ui/EmptyState";
import { useContentBottomInset } from "../../components/ui/useBarInset";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { useKinBottomInset } from "./components/KinScrollView";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "./components/KinSkeletons";
import { useKinTab } from "./components/KinTab";
import { KinTabChips } from "./components/KinTabChips";
import { KinTasksUndoToast } from "./components/KinTasksUndoToast";
import { KinWorkFrame, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { useKinListPull } from "./components/useKinListPull";
import { engineAsksOf, engineFolded } from "./engine/enginePage";
import { engineStageOf } from "./engine/engineUndo";
import { KinEnginePage } from "./engine/KinEnginePage";
import {
  dismissKinEngineDone,
  kinEngineDoneAtom,
  useKinEnginePage,
  useKinEngineSend,
  useKinEngineSpaceOf,
  useKinEngineSpaces,
} from "./engine/useKinEngine";
import { useEngineOpenFile } from "./engine/useEngineOpenFile";
import { useKinHostAt } from "./state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "./state/useKinWork";

function editFormOf(page: KinEnginePageView, doable: KinEngineDoable, only: string | undefined) {
  if (doable.id !== "edit") return doable;
  const record = page.blocks.find((block) => block._tag === "record");
  const asks =
    doable.asks.length > 0 || record === undefined
      ? doable.asks
      : engineAsksOf(record.columns, record.row);
  return {
    ...doable,
    asks: only === undefined ? engineFolded(asks) : asks.filter((one) => one.name === only),
  };
}

/**
 * One dynamic Space drawn directly as a tab of the phone dock. Keeps screen selection inside the
 * tab and pushes records onto the root stack so Back returns where the person left off.
 */
export function KinHomeSpaceTab(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly title: string;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const tab = useKinTab();
  const { target, space } = props;
  const [screen, setScreen] = useState<string | undefined>(undefined);
  const { refresh, ...state } = useKinEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
  });
  const spaces = useKinEngineSpaces(target);
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { zone } = useKinWorkZone(target);
  const { send, undo } = useKinEngineSend(target, space);
  const link = kinHostLink(useKinHostAt(target.environmentId));
  const pull = useKinListPull(false, refresh);
  const focused = useIsFocused();
  const bottomClearance = tab?.bottomClearance ?? 0;
  const toastBottom = useKinBottomInset() + useContentBottomInset() + bottomClearance + 12;
  const done = useAtomValue(kinEngineDoneAtom);
  const openFile = useEngineOpenFile(target);

  if (state._tag !== "ready") {
    const card =
      spaces._tag === "ready" ? spaces.value.spaces.find((one) => one.space === space) : undefined;
    const title = card?.name ?? props.title;
    return (
      <KinWorkFrame title={title}>
        {card === undefined || card.screens.length < 2 ? null : (
          <KinTabChips
            label={gt`Pages in ${{ space: card.name }}`}
            tabs={card.screens.map((one, index) => ({
              id: one.id,
              label: one.label,
              selected: screen === undefined ? index === 0 : one.id === screen,
              onPress: () => setScreen(one.id),
            }))}
          />
        )}
        {state._tag === "loading" ? (
          <KinSkeletonStatus label={gt`Loading`}>
            <KinWorkRowSkeletons />
          </KinSkeletonStatus>
        ) : state._tag === "failed" ? (
          <KinLoadFailed
            title={m(KIN_SPACE_COPY.loadFailed)}
            cause={state.cause}
            onRetry={refresh}
          />
        ) : (
          <EmptyState
            variant="plain"
            title={m(state._tag === "gone" ? KIN_SPACE_COPY.gone : KIN_SPACE_COPY.noAccessTitle)}
            detail={
              state._tag === "gone"
                ? m(KIN_SPACE_COPY.goneDetail)
                : gt`An owner can open it to you.`
            }
          />
        )}
      </KinWorkFrame>
    );
  }

  const page = state.value;
  const open = (row: Pick<KinEngineRow, "id" | "kind">) =>
    navigation.dispatch(
      StackActions.push("KinEngineRecord", {
        ...target,
        space: spaceOf(row.kind),
        record: row.id,
      }),
    );

  return (
    <View
      collapsable={false}
      className="flex-1 bg-screen"
      style={bottomClearance > 0 ? { paddingBottom: bottomClearance } : undefined}
    >
      <KinEnginePage
        page={page}
        zone={zone}
        place={{ target, record: undefined }}
        send={send}
        onScreen={setScreen}
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <KinTasksUndoToast
              key={done.at}
              text={done.text}
              bottom={toastBottom}
              onUndo={done.back === null ? null : () => void undo(done.back!)}
              onDismiss={dismissKinEngineDone}
            />
          )
        }
        pull={pull}
        notice={
          state.stale || link === "offline" ? (
            <KinWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
          ) : undefined
        }
        onOpen={open}
        onOpenFile={openFile}
        onForm={(doable, row, only) => {
          const about = page.about?.row;
          if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
          const currency = kinRowCurrency(row ?? about);
          const stage = row === null ? undefined : engineStageOf(row, page.about);
          const became = page.space.kinds
            .find((one) => one.kind === doable.kind)
            ?.stages.find((one) => one.id === doable.to)?.label;
          navigation.navigate("KinEngineForm", {
            ...target,
            space: page.space.space,
            doable: editFormOf(page, doable, only),
            row,
            ...(stage === undefined ? {} : { stage }),
            ...(became === undefined ? {} : { became }),
            ...(currency === undefined ? {} : { currency }),
          });
        }}
      />
    </View>
  );
}
