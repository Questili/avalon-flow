import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinExportList } from "@t3tools/client-runtime/kin/engine/transfer";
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
import { KinUndoToast } from "./components/KinUndoToast";
import { KinWorkFrame, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { useKinListPull } from "./components/useKinListPull";
import { EngineExportSheet, useEngineMayExport } from "./engine/EngineExport";
import { engineAsksOf, engineFolded } from "./engine/enginePage";
import { engineStageOf } from "./engine/engineUndo";
import { useEngineMayImport } from "./engine/importCalls";
import { KinEnginePage } from "./engine/KinEnginePage";
import {
  dismissKinEngineDone,
  kinEngineDoneAtom,
  useKinEnginePage,
  useKinEngineSend,
  useKinEngineSpaceOf,
} from "./engine/useKinEngine";
import { useEngineManageMenuItems } from "./engine/govern/useKinEngineGovern";
import { useEnginePlace, type EngineAt } from "./engine/useEnginePlace";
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
 * One dynamic Space, with any it holds, drawn directly as a tab of the phone dock. Keeps the page
 * chosen inside the tab and pushes records onto the root stack so Back returns where the person left off.
 */
export function KinHomeSpaceTab(props: {
  readonly target: KinWorkTarget;
  /** The place this tab is: a Space by itself, or what holds others. */
  readonly space: string;
  /** The Space it opens on: the tab's own, or one it holds. */
  readonly opens: string;
  readonly title: string;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const tab = useKinTab();
  const { target } = props;
  const [asked, setAsked] = useState<EngineAt>({ space: props.opens });
  const { at, name, bar } = useEnginePlace(target, asked, setAsked, props.space);
  const { space, screen } = at;
  const { refresh, ...state } = useKinEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
  });
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { zone } = useKinWorkZone(target);
  const { send } = useKinEngineSend(target, space);
  const link = kinHostLink(useKinHostAt(target.environmentId));
  const pull = useKinListPull(false, refresh);
  const focused = useIsFocused();
  const bottomClearance = tab?.bottomClearance ?? 0;
  const toastBottom = useKinBottomInset() + useContentBottomInset() + bottomClearance + 12;
  const done = useAtomValue(kinEngineDoneAtom);
  const openFile = useEngineOpenFile(target);
  const [exporting, setExporting] = useState<{ readonly list: KinExportList | null } | null>(null);
  const mayExport = useEngineMayExport(target.environmentId);
  const mayImport = useEngineMayImport(target.environmentId);
  const manage = useEngineManageMenuItems(
    target,
    state._tag === "ready" ? state.value.space : null,
  );

  if (state._tag !== "ready") {
    return (
      <KinWorkFrame title={name ?? props.title}>
        {bar === null || bar.tabs.length === 0 ? null : (
          <KinTabChips label={bar.label} tabs={bar.tabs} />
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
    <View collapsable={false} className="flex-1 bg-screen">
      <KinEnginePage
        page={page}
        zone={zone}
        target={target}
        place={{}}
        onExport={mayExport ? (list) => setExporting({ list }) : undefined}
        onImport={
          mayImport
            ? (kind) => navigation.navigate("KinEngineImport", { ...target, space, kind })
            : undefined
        }
        send={send}
        bar={bar}
        manage={manage}
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <KinUndoToast
              over
              key={done.at}
              text={done.text}
              bottom={toastBottom}
              onUndo={done.back}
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
            today: page.today,
            ...(stage === undefined ? {} : { stage }),
            ...(became === undefined ? {} : { became }),
            ...(currency === undefined ? {} : { currency }),
          });
        }}
      />
      {exporting === null ? null : (
        <EngineExportSheet
          target={target}
          space={page.space}
          list={exporting.list}
          onClose={() => setExporting(null)}
        />
      )}
    </View>
  );
}
