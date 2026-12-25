import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonMadeBy, avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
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
import { AvalonTabChips } from "../components/AvalonTabChips";
import { AvalonWorkFrame, AvalonWorkStaleNotice } from "../components/AvalonWorkPieces";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { targetOf } from "../components/AvalonFormShell";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineNewerOffer } from "./govern/EngineNewerReady";
import { EngineChange } from "./EngineChange";
import { EngineDoneToast } from "./EngineDoneToast";
import { EngineExportSheet, useEngineMayExport } from "./EngineExport";
import { EnginePrintSheet } from "./EnginePrint";
import { EngineMailNext } from "./EngineMailNext";
import { engineAsksOf, engineFolded } from "./enginePage";
import { engineStageOf } from "./engineUndo";
import { EngineGoneScreen } from "./govern/EngineArchived";
import { EngineAskPeople } from "./govern/EngineAskPeople";
import {
  useAvalonEngineNewer,
  useAvalonEngineOwner,
  useEngineChangeWaits,
  useEngineManageMenuItems,
  useEngineWhatIPaid,
} from "./govern/useAvalonEngineGovern";
import { AvalonEngineDraftPage } from "./AvalonEngineDraftPage";
import { useEngineMayImport } from "./importCalls";
import { AvalonEnginePage } from "./AvalonEnginePage";
import { EngineWaiting } from "./EngineWaiting";
import { useEnginePlace } from "./useEnginePlace";
import { avalonStepBecame } from "./engineUndo";
import type { EngineSend } from "./useEngineActs";
import { useEngineOpenFile } from "./useEngineOpenFile";
import {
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
  /** What just went live from here with nobody but owners in it: this page asks who should have it. */
  readonly asks?: ReadonlyArray<string> | undefined;
  /** The version that just went live from here and can read mail; gone once that is undone. */
  readonly mail?: number | undefined;
  /** The change that waits for this Space is open on it: when Settings just saved it, or 0. */
  readonly change?: number | undefined;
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
  const key = JSON.stringify({ ...params, change: undefined, mail: undefined });
  return params.draft === undefined ? (
    <LivePage key={key} target={target} params={params} />
  ) : (
    <DraftPage key={key} target={target} params={params} draft={params.draft} />
  );
}

function DraftPage({ target, params, draft }: PageProps & { readonly draft: string }) {
  // A change to a live Space is read on the Space itself, among its own records.
  if (useEngineChangeWaits(target, draft))
    return <LivePage target={target} params={{ ...params, space: draft, change: 0 }} />;
  return (
    <AvalonEngineDraftPage
      target={target}
      draftId={draft}
      screen={params.screen}
      record={params.record}
      role={params.role}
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
    // Under a row of tabs every list shows its first rows at once.
    ...(record !== undefined || bar === null || bar.tabs.length === 0 ? {} : { oneTab: false }),
  });
  const spaceOf = useAvalonEngineSpaceOf(target, space);
  const owner = useAvalonEngineOwner(target.environmentId);
  const changeWaits = useEngineChangeWaits(target, space) && owner;
  const { zone } = useAvalonWorkZone(target);
  const { send, sendStep } = useAvalonEngineSend(target, space);
  const done = useAtomValue(avalonEngineDoneAtom);
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
  const pull = useAvalonListPull(false, refresh);
  const [printing, setPrinting] = useState<AvalonEnginePrintOption | null>(null);
  const [exporting, setExporting] = useState<{ readonly list: AvalonExportList | null } | null>(
    null,
  );
  const mayExport = useEngineMayExport(target.environmentId);
  const mayImport = useEngineMayImport(target.environmentId);
  const card = state._tag === "ready" && record === undefined ? state.value.space : null;
  const readsMail =
    owner &&
    record === undefined &&
    state._tag === "ready" &&
    state.value.space.version === params.mail;
  const update = useAvalonEngineNewer(
    target,
    owner &&
      !changeWaits &&
      record === undefined &&
      !params.asks?.length &&
      !readsMail &&
      state._tag === "ready" &&
      !state.stale &&
      link === "connected"
      ? state.value
      : null,
  );
  const manage = useEngineManageMenuItems(target, card);
  const paid = useEngineWhatIPaid(target, card);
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
  const doneHere =
    done?.environmentId === target.environmentId && done.orgId === target.orgId ? done : null;
  const open = (row: Pick<AvalonEngineRow, "id" | "kind">) =>
    navigation.dispatch(
      StackActions.push("AvalonEngineRecord", {
        ...target,
        space: spaceOf(row.kind),
        record: row.id,
      }),
    );
  /** A step that only makes a record opens it; any other leaves the reader where they are. */
  const sendHere: EngineSend = async (commands, before, uploads) => {
    const [command] = commands;
    if (command?.do !== "move" || before === undefined) return send(commands, before, uploads);
    const ran = [
      ...(page.about?.can ?? []),
      ...page.blocks.flatMap((block) => (block._tag === "list" ? block.can : [])),
    ].find((one) => one.kind === before.row.kind && one.id === command.by);
    if (ran?.adds !== undefined) return sendStep(command, avalonStepBecame(ran, before));
    const said = await send(commands, before, uploads);
    const made = avalonMadeBy(ran, said, before.stage);
    if (made?.alone !== true) return said;
    open(made);
    return said;
  };
  return (
    <>
      <AvalonEnginePage
        page={page}
        zone={zone}
        target={target}
        place={{ record }}
        send={sendHere}
        manage={manage}
        paid={paid}
        bar={bar}
        landed={doneHere?.added === undefined ? null : { ...doneHere.added, at: doneHere.at }}
        onPrint={setPrinting}
        onExport={mayExport ? (list) => setExporting({ list }) : undefined}
        onImport={
          mayImport
            ? (kind) => navigation.navigate("AvalonEngineImport", { ...target, space, kind })
            : undefined
        }
        over={<EngineDoneToast target={target} />}
        pull={pull}
        stale={state.stale || link === "offline"}
        notice={
          state.stale || link === "offline" ? (
            <AvalonWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
          ) : params.asks?.length ? (
            <EngineAskPeople
              target={target}
              spaces={params.asks}
              online={link === "connected"}
              onDone={() => navigation.setParams({ asks: undefined } as never)}
            />
          ) : changeWaits && record === undefined ? (
            <EngineChange
              target={target}
              space={page.space}
              online={link === "connected"}
              open={params.change ?? null}
              onOpen={(open) =>
                navigation.setParams({
                  draft: undefined,
                  space,
                  change: open ? 0 : undefined,
                } as never)
              }
              onLive={(asks, mail) =>
                navigation.setParams({
                  draft: undefined,
                  space,
                  change: undefined,
                  asks,
                  mail,
                } as never)
              }
            />
          ) : readsMail ? (
            <EngineMailNext
              target={target}
              space={page.space}
              onDone={() => navigation.setParams({ mail: undefined } as never)}
            />
          ) : update.pending || (update.may && update.dismiss) ? (
            <EngineNewerOffer target={target} online={link === "connected"} update={update} />
          ) : undefined
        }
        onBack={() => navigation.goBack()}
        onOpen={open}
        onOpenFile={openFile}
        onFill={(list, field) =>
          navigation.navigate("AvalonEngineColumn", {
            ...target,
            ...list,
            field,
            space: page.space.space,
            screen: page.screen.id,
            ...(record === undefined ? {} : { record }),
          })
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
