import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonExportList } from "@t3tools/client-runtime/avalon/engine/transfer";
import {
  type AvalonEngineDoable,
  type AvalonEnginePageView,
  type AvalonEnginePrintOption,
  type AvalonEngineRow,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { AvalonTabChips } from "../components/AvalonTabChips";
import { AvalonTasksUndoToast } from "../components/AvalonTasksUndoToast";
import { AvalonWorkFrame, AvalonWorkStaleNotice } from "../components/AvalonWorkPieces";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { targetOf } from "../components/AvalonFormShell";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineExportSheet, useEngineMayExport } from "./EngineExport";
import { EnginePrintSheet } from "./EnginePrint";
import { engineAsksOf, engineFolded } from "./enginePage";
import { engineStageOf } from "./engineUndo";
import { EngineGoneScreen } from "./govern/EngineArchived";
import { useEngineManageMenuItems } from "./govern/useAvalonEngineGovern";
import { AvalonEngineDraftPage } from "./AvalonEngineDraftPage";
import { useEngineMayImport } from "./AvalonEngineImportScreen";
import { AvalonEnginePage } from "./AvalonEnginePage";
import { EngineWaiting } from "./EngineWaiting";
import { useEnginePlace } from "./useEnginePlace";
import { useEngineOpenFile } from "./useEngineOpenFile";
import {
  dismissAvalonEngineDone,
  avalonEngineDoneAtom,
  useAvalonEnginePage,
  useAvalonEngineSend,
  useAvalonEngineSpaceOf,
} from "./useAvalonEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly screen?: string;
  /** The record this page is about. */
  readonly record?: string;
  /** A draft nobody has published: its page over made-up records. */
  readonly draft?: string;
  /** The role a draft's made-up record is seen as. */
  readonly role?: string;
  /** The draft's revision that Settings just made. */
  readonly made?: number;
};
type PageProps = { readonly target: AvalonWorkTarget; readonly params: Params };

/** A Space the engine draws, one record's page in it, or a draft of one. */
export function AvalonEngineScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const { params } = route;
  const target = targetOf(params);
  if (target === null)
    return (
      <AvalonWorkFrame title={m(AVALON_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(AVALON_SPACE_COPY.gone)}
          detail={m(AVALON_SPACE_COPY.goneDetail)}
        />
      </AvalonWorkFrame>
    );
  // Another of the Space's screens is the same page to Back, but starts afresh.
  const key = JSON.stringify(params);
  return params.draft === undefined ? (
    <LivePage key={key} target={target} params={params} />
  ) : (
    <AvalonEngineDraftPage
      key={key}
      target={target}
      draftId={params.draft}
      screen={params.screen}
      record={params.record}
      role={params.role}
      made={params.made}
    />
  );
}

/** A change asks for what the record's own page says may change, or for the one field tapped. */
function formOf(page: AvalonEnginePageView, doable: AvalonEngineDoable, only: string | undefined) {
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

function LivePage({ target, params }: PageProps) {
  const navigation = useNavigation();
  const { record } = params;
  const { at, name, bar } = useEnginePlace(target, params, (next) =>
    navigation.setParams({ space: next.space, screen: next.screen } as never),
  );
  const { space, screen } = at;
  const { refresh, ...state } = useAvalonEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
    ...(record === undefined ? {} : { record }),
  });
  const spaceOf = useAvalonEngineSpaceOf(target, space);
  const { zone } = useAvalonWorkZone(target);
  const { send } = useAvalonEngineSend(target, space);
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
  const pull = useAvalonListPull(false, refresh);
  const focused = useIsFocused();
  const bottom = useAvalonBottomInset() + useContentBottomInset() + 12;
  const done = useAtomValue(avalonEngineDoneAtom);
  const [printing, setPrinting] = useState<AvalonEnginePrintOption | null>(null);
  const [exporting, setExporting] = useState<{ readonly list: AvalonExportList | null } | null>(
    null,
  );
  const mayExport = useEngineMayExport(target.environmentId);
  const mayImport = useEngineMayImport(target.environmentId);
  const manage = useEngineManageMenuItems(
    target,
    state._tag === "ready" && record === undefined ? state.value.space : null,
  );
  const openFile = useEngineOpenFile(target);
  if (state._tag !== "ready") {
    if ((state._tag === "gone" || state._tag === "refused") && record === undefined)
      return <EngineGoneScreen target={target} space={space} state={state} onRestored={refresh} />;
    return (
      <EngineWaiting
        state={state}
        title={name ?? ""}
        searches={record === undefined}
        record={record !== undefined}
        onRetry={refresh}
        tabs={
          bar === null || record !== undefined || bar.tabs.length === 0 ? null : (
            <AvalonTabChips label={bar.label} tabs={bar.tabs} />
          )
        }
      />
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
    <>
      <AvalonEnginePage
        page={page}
        zone={zone}
        target={target}
        place={{ record }}
        send={send}
        manage={manage}
        bar={bar}
        onPrint={setPrinting}
        onExport={mayExport ? (list) => setExporting({ list }) : undefined}
        onImport={
          mayImport
            ? (kind) => navigation.navigate("AvalonEngineImport", { ...target, space, kind })
            : undefined
        }
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <AvalonTasksUndoToast
              key={done.at}
              text={done.text}
              bottom={bottom}
              onUndo={done.back}
              onDismiss={dismissAvalonEngineDone}
            />
          )
        }
        pull={pull}
        notice={
          state.stale || link === "offline" ? (
            <AvalonWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
          ) : undefined
        }
        onBack={() => navigation.goBack()}
        onOpen={open}
        onOpenFile={openFile}
        onHistory={
          record === undefined
            ? undefined
            : () => navigation.navigate("AvalonEngineHistory", { ...target, space, record })
        }
        onForm={(doable, row, only) => {
          const about = page.about?.row;
          // A list's row carries only the columns it shows, so a change starts from the whole record.
          if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
          const currency = avalonRowCurrency(row ?? about);
          const stage = row === null ? undefined : engineStageOf(row, page.about);
          const became = page.space.kinds
            .find((one) => one.kind === doable.kind)
            ?.stages.find((stage) => stage.id === doable.to)?.label;
          navigation.navigate("AvalonEngineForm", {
            ...target,
            space: page.space.space,
            doable: formOf(page, doable, only),
            row,
            ...(about === undefined ? {} : { about }),
            ...(stage === undefined ? {} : { stage }),
            ...(became === undefined ? {} : { became }),
            ...(currency === undefined ? {} : { currency }),
          });
        }}
      />
      {printing === null || page.about === undefined ? null : (
        <EnginePrintSheet
          target={target}
          space={page.space.space}
          recordId={page.about.row.id}
          option={printing}
          onClose={() => setPrinting(null)}
        />
      )}
      {exporting === null ? null : (
        <EngineExportSheet
          target={target}
          space={page.space}
          list={exporting.list}
          onClose={() => setExporting(null)}
        />
      )}
    </>
  );
}
