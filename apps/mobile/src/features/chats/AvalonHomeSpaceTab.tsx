import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonExportList } from "@t3tools/client-runtime/avalon/engine/transfer";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonEngineDoable, AvalonEnginePageView, AvalonEngineRow } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { EmptyState } from "../../components/ui/EmptyState";
import { useContentBottomInset } from "../../components/ui/useBarInset";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { useAvalonBottomInset } from "./components/AvalonScrollView";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { useAvalonTab } from "./components/AvalonTab";
import { AvalonTabChips } from "./components/AvalonTabChips";
import { AvalonUndoToast } from "./components/AvalonUndoToast";
import { AvalonWorkFrame, AvalonWorkStaleNotice } from "./components/AvalonWorkPieces";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { EngineNewerOffer } from "./engine/govern/EngineNewerReady";
import { EngineChange } from "./engine/EngineChange";
import { EngineMailNext } from "./engine/EngineMailNext";
import { EngineExportSheet, useEngineMayExport } from "./engine/EngineExport";
import { engineAsksOf, engineFolded } from "./engine/enginePage";
import { engineStageOf } from "./engine/engineUndo";
import { useEngineMayImport } from "./engine/importCalls";
import { AvalonEnginePage } from "./engine/AvalonEnginePage";
import {
  dismissAvalonEngineDone,
  avalonEngineDoneAtom,
  useAvalonEnginePage,
  useAvalonEngineSend,
  useAvalonEngineSpaceOf,
} from "./engine/useAvalonEngine";
import { EngineAskPeople } from "./engine/govern/EngineAskPeople";
import {
  useAvalonEngineNewer,
  useAvalonEngineOwner,
  useEngineChangeWaits,
  useEngineManageMenuItems,
  useEngineWhatIPaid,
} from "./engine/govern/useAvalonEngineGovern";
import { useEnginePlace, type EngineAt } from "./engine/useEnginePlace";
import { useEngineOpenFile } from "./engine/useEngineOpenFile";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./state/useAvalonWork";

function editFormOf(
  page: AvalonEnginePageView,
  doable: AvalonEngineDoable,
  only: string | undefined,
) {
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
export function AvalonHomeSpaceTab(props: {
  readonly target: AvalonWorkTarget;
  /** The place this tab is: a Space by itself, or what holds others. */
  readonly space: string;
  /** The Space it opens on: the tab's own, or one it holds. */
  readonly opens: string;
  readonly title: string;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const tab = useAvalonTab();
  const { target } = props;
  const [asked, setAsked] = useState<EngineAt>({ space: props.opens });
  const { at, name, bar } = useEnginePlace(target, asked, setAsked, props.space);
  const { space, screen } = at;
  const { refresh, ...state } = useAvalonEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
    // Under a row of tabs every list shows its first rows at once.
    ...(bar === null || bar.tabs.length === 0 ? {} : { oneTab: false }),
  });
  const spaceOf = useAvalonEngineSpaceOf(target, space);
  const { zone } = useAvalonWorkZone(target);
  const { send } = useAvalonEngineSend(target, space);
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
  const pull = useAvalonListPull(false, refresh);
  const focused = useIsFocused();
  const bottomClearance = tab?.bottomClearance ?? 0;
  const toastBottom = useAvalonBottomInset() + useContentBottomInset() + bottomClearance + 12;
  const done = useAtomValue(avalonEngineDoneAtom);
  const openFile = useEngineOpenFile(target);
  const [exporting, setExporting] = useState<{ readonly list: AvalonExportList | null } | null>(
    null,
  );
  const mayExport = useEngineMayExport(target.environmentId);
  const mayImport = useEngineMayImport(target.environmentId);
  const waits = useEngineChangeWaits(target, space);
  const owner = useAvalonEngineOwner(target.environmentId);
  /** The change open on the Space it was opened on, then who to ask about, and the version that can now read mail. */
  const [change, setChange] = useState<{
    readonly space: string;
    readonly open: boolean;
    readonly asks?: ReadonlyArray<string> | undefined;
    readonly mail?: number | undefined;
  } | null>(null);
  const changeHere = change?.space === space ? change : null;
  const card = state._tag === "ready" ? state.value.space : null;
  const readsMail =
    owner && state._tag === "ready" && state.value.space.version === changeHere?.mail;
  const update = useAvalonEngineNewer(
    target,
    owner &&
      !waits &&
      !changeHere?.asks?.length &&
      !readsMail &&
      state._tag === "ready" &&
      !state.stale &&
      link === "connected"
      ? state.value
      : null,
  );
  const manage = useEngineManageMenuItems(target, card);
  const paid = useEngineWhatIPaid(target, card);

  if (state._tag !== "ready") {
    return (
      <AvalonWorkFrame title={name ?? props.title}>
        {bar === null || bar.tabs.length === 0 ? null : (
          <AvalonTabChips label={bar.label} tabs={bar.tabs} />
        )}
        {state._tag === "loading" ? (
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        ) : state._tag === "failed" ? (
          <AvalonLoadFailed
            title={m(AVALON_SPACE_COPY.loadFailed)}
            cause={state.cause}
            onRetry={refresh}
          />
        ) : (
          <EmptyState
            variant="plain"
            title={m(
              state._tag === "gone" ? AVALON_SPACE_COPY.gone : AVALON_SPACE_COPY.noAccessTitle,
            )}
            detail={
              state._tag === "gone"
                ? m(AVALON_SPACE_COPY.goneDetail)
                : gt`An owner can open it to you.`
            }
          />
        )}
      </AvalonWorkFrame>
    );
  }

  const page = state.value;
  const open = (row: Pick<AvalonEngineRow, "id" | "kind">) =>
    navigation.dispatch(
      StackActions.push("AvalonEngineRecord", {
        ...target,
        space: spaceOf(row.kind),
        record: row.id,
      }),
    );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonEnginePage
        key={`${page.space.space}:${page.screen.id}`}
        page={page}
        zone={zone}
        target={target}
        place={{}}
        onExport={mayExport ? (list) => setExporting({ list }) : undefined}
        onImport={
          mayImport
            ? (kind) => navigation.navigate("AvalonEngineImport", { ...target, space, kind })
            : undefined
        }
        send={send}
        bar={bar}
        manage={manage}
        paid={paid}
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <AvalonUndoToast
              over
              key={done.at}
              text={done.text}
              bottom={toastBottom}
              onUndo={done.back}
              onDismiss={dismissAvalonEngineDone}
            />
          )
        }
        pull={pull}
        stale={state.stale || link === "offline"}
        notice={
          state.stale || link === "offline" ? (
            <AvalonWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
          ) : changeHere?.asks?.length ? (
            <EngineAskPeople
              target={target}
              spaces={changeHere.asks}
              online={link === "connected"}
              onDone={() => setChange({ space, open: false, mail: changeHere.mail })}
            />
          ) : waits && owner ? (
            <EngineChange
              key={space}
              target={target}
              space={page.space}
              online={link === "connected"}
              open={changeHere?.open === true ? 0 : null}
              onOpen={(open) => setChange({ space, open })}
              onLive={(asks, mail) => setChange({ space, open: false, asks, mail })}
            />
          ) : readsMail ? (
            <EngineMailNext target={target} space={page.space} onDone={() => setChange(null)} />
          ) : update.pending || (update.may && update.dismiss) ? (
            <EngineNewerOffer target={target} online={link === "connected"} update={update} />
          ) : undefined
        }
        onOpen={open}
        onOpenFile={openFile}
        onForm={(doable, row, only) => {
          const about = page.about?.row;
          if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
          const currency = avalonRowCurrency(row ?? about);
          const stage = row === null ? undefined : engineStageOf(row, page.about);
          const became = page.space.kinds
            .find((one) => one.kind === doable.kind)
            ?.stages.find((one) => one.id === doable.to)?.label;
          navigation.navigate("AvalonEngineForm", {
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
