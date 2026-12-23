import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinMadeBy, kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinExportList } from "@t3tools/client-runtime/kin/engine/transfer";
import {
  type KinEngineDoable,
  type KinEnginePageView,
  type KinEnginePrintOption,
  type KinEngineRow,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { KinTabChips } from "../components/KinTabChips";
import { KinTasksUndoToast } from "../components/KinTasksUndoToast";
import { KinWorkFrame, KinWorkStaleNotice } from "../components/KinWorkPieces";
import { useKinBottomInset } from "../components/KinScrollView";
import { useKinListPull } from "../components/useKinListPull";
import { targetOf } from "../components/KinFormShell";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineExportSheet, useEngineMayExport } from "./EngineExport";
import { EnginePrintSheet } from "./EnginePrint";
import { engineAsksOf, engineFolded } from "./enginePage";
import { engineStageOf } from "./engineUndo";
import { EngineGoneScreen } from "./govern/EngineArchived";
import { EngineAskPeople } from "./govern/EngineAskPeople";
import { useEngineManageMenuItems } from "./govern/useKinEngineGovern";
import { KinEngineDraftPage } from "./KinEngineDraftPage";
import { useEngineMayImport } from "./importCalls";
import { KinEnginePage } from "./KinEnginePage";
import { EngineWaiting } from "./EngineWaiting";
import { useEnginePlace } from "./useEnginePlace";
import type { EngineSend } from "./useEngineActs";
import { useEngineOpenFile } from "./useEngineOpenFile";
import {
  dismissKinEngineDone,
  kinEngineDoneAtom,
  useKinEnginePage,
  useKinEngineSend,
  useKinEngineSpaceOf,
} from "./useKinEngine";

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
  /** What just went live from here with nobody but owners in it: this page asks who should have it. */
  readonly asks?: ReadonlyArray<string> | undefined;
  /** The draft's revision that Settings just made. */
  readonly made?: number;
};
type PageProps = { readonly target: KinWorkTarget; readonly params: Params };

/** A Space the engine draws, one record's page in it, or a draft of one. */
export function KinEngineScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const { params } = route;
  const target = targetOf(params);
  if (target === null)
    return (
      <KinWorkFrame title={m(KIN_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(KIN_SPACE_COPY.gone)}
          detail={m(KIN_SPACE_COPY.goneDetail)}
        />
      </KinWorkFrame>
    );
  // Another of the Space's screens is the same page to Back, but starts afresh.
  const key = JSON.stringify(params);
  return params.draft === undefined ? (
    <LivePage key={key} target={target} params={params} />
  ) : (
    <KinEngineDraftPage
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
function formOf(page: KinEnginePageView, doable: KinEngineDoable, only: string | undefined) {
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
  const { refresh, ...state } = useKinEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
    ...(record === undefined ? {} : { record }),
  });
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { zone } = useKinWorkZone(target);
  const { send, sayAdded } = useKinEngineSend(target, space);
  const link = kinHostLink(useKinHostAt(target.environmentId));
  const pull = useKinListPull(false, refresh);
  const focused = useIsFocused();
  const bottom = useKinBottomInset() + useContentBottomInset() + 12;
  const done = useAtomValue(kinEngineDoneAtom);
  const [printing, setPrinting] = useState<KinEnginePrintOption | null>(null);
  const [exporting, setExporting] = useState<{ readonly list: KinExportList | null } | null>(null);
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
            <KinTabChips label={bar.label} tabs={bar.tabs} />
          )
        }
      />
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
  /** A step that only makes a record opens it; any other leaves the reader where they are. */
  const sendHere: EngineSend = async (commands, before, uploads) => {
    const said = await send(commands, before, uploads);
    const [command] = commands;
    if (command?.do !== "move" || before === undefined) return said;
    const ran = [
      ...(page.about?.can ?? []),
      ...page.blocks.flatMap((block) => (block._tag === "list" ? block.can : [])),
    ].find((one) => one.kind === before.row.kind && one.id === command.by);
    const made = kinMadeBy(ran, said, before.stage);
    if (made?.alone !== true) return said;
    sayAdded(made.kind, said, ran?.confirm !== true);
    open(made);
    return said;
  };
  return (
    <>
      <KinEnginePage
        page={page}
        zone={zone}
        target={target}
        place={{ record }}
        send={sendHere}
        manage={manage}
        bar={bar}
        onPrint={setPrinting}
        onExport={mayExport ? (list) => setExporting({ list }) : undefined}
        onImport={
          mayImport
            ? (kind) => navigation.navigate("KinEngineImport", { ...target, space, kind })
            : undefined
        }
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <KinTasksUndoToast
              key={done.at}
              text={done.text}
              bottom={bottom}
              onUndo={done.back}
              onDismiss={dismissKinEngineDone}
            />
          )
        }
        pull={pull}
        notice={
          state.stale || link === "offline" ? (
            <KinWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
          ) : params.asks?.length ? (
            <EngineAskPeople
              target={target}
              spaces={params.asks}
              online={link === "connected"}
              onDone={() => navigation.setParams({ asks: undefined } as never)}
            />
          ) : undefined
        }
        onBack={() => navigation.goBack()}
        onOpen={open}
        onOpenFile={openFile}
        onHistory={
          record === undefined
            ? undefined
            : () => navigation.navigate("KinEngineHistory", { ...target, space, record })
        }
        onForm={(doable, row, only) => {
          const about = page.about?.row;
          // A list's row carries only the columns it shows, so a change starts from the whole record.
          if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
          const currency = kinRowCurrency(row ?? about);
          const stage = row === null ? undefined : engineStageOf(row, page.about);
          const became = page.space.kinds
            .find((one) => one.kind === doable.kind)
            ?.stages.find((stage) => stage.id === doable.to)?.label;
          navigation.navigate("KinEngineForm", {
            ...target,
            space: page.space.space,
            doable: formOf(page, doable, only),
            row,
            today: page.today,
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
