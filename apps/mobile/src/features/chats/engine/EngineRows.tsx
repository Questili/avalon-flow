import type {
  KinCellLook,
  KinListLook,
  KinLookTone,
  KinRowLook,
} from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineDoable } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { BoardLanes } from "../../../components/ui/BoardLanes";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RecordRow, type RecordRowTone } from "../../../components/ui/RecordRow";
import { KinAvatar } from "../components/KinAvatar";
import { KinTick } from "../components/KinTick";
import { KinWorkStateSymbol } from "../components/KinWorkStateSymbol";

const ROW_TONES: Partial<Record<KinLookTone, RecordRowTone>> = { late: "late", near: "soon" };
const isText = (text: string | null): text is string => text !== null && text !== "";

export interface EngineRowActs {
  /** The record a change is being saved on now. */
  readonly busy: string | null;
  readonly onOpen: (row: KinRowLook) => void;
  readonly onAct: (doable: KinEngineDoable, row: KinRowLook) => void;
  /** Held, or its button pressed: everything that can be done to it. */
  readonly onHold: (list: KinListLook, row: KinRowLook) => void;
}

/** One record as the app's own row. What leads it was decided once for its whole list. */
export function EngineRow(props: {
  readonly list: KinListLook;
  readonly row: KinRowLook;
  readonly separated: boolean;
  /** A visible button for its moves, where moving is what the view is for. */
  readonly moves?: boolean;
  readonly acts: EngineRowActs;
}) {
  const gt = useGT();
  const { list, row, acts } = props;
  const { lead } = row;
  const busy = acts.busy === row.id;
  const done = row.tone === "done";
  const holdable = row.can.length > 0;
  const toned: KinCellLook | undefined = row.second.find(
    (cell) => ROW_TONES[cell.tone] !== undefined && cell.text !== null,
  );
  const said =
    (lead._tag === "level" || lead._tag === "stage") &&
    !row.second.some((cell) => cell.text === lead.text)
      ? { text: lead.text, tone: ROW_TONES[lead.tone] }
      : null;
  const mark =
    toned?.text != null
      ? { text: toned.text, tone: ROW_TONES[toned.tone] ?? "quiet" }
      : said?.tone !== undefined
        ? { text: said.text, tone: said.tone }
        : undefined;
  const line = [
    said !== null && said.text !== mark?.text ? said.text : null,
    ...row.second.filter((cell) => cell !== toned).map((cell) => cell.text),
  ]
    .filter(isText)
    .join(" · ");
  const run = lead._tag === "tick" ? lead.run : null;
  const symbol = <KinWorkStateSymbol state={done ? "done" : "open"} late={row.tone === "late"} />;
  return (
    <RecordRow
      title={row.title}
      accessibilityLabel={row.spoken}
      separated={props.separated}
      done={done}
      busy={busy}
      {...(lead._tag === "date" || lead._tag === "time" ? { when: lead.text } : {})}
      {...(lead._tag === "tick"
        ? {
            tick:
              run === null ? (
                <View className="min-h-12 justify-center">{symbol}</View>
              ) : (
                <KinTick
                  className="justify-center"
                  label={gt`${{ action: run.label }}: ${{ title: row.title }}`}
                  disabled={busy}
                  onPress={() => acts.onAct(run, row)}
                >
                  {symbol}
                </KinTick>
              ),
          }
        : {})}
      {...(lead._tag === "picture" && lead.people[0] !== undefined
        ? {
            lead: (
              <KinAvatar
                size="small"
                avatar={{ kind: "person", seed: `person:${lead.people[0].id ?? ""}` }}
              />
            ),
          }
        : lead._tag === "file"
          ? { lead: <SymbolView name="doc" size={20} tintColorClassName="accent-icon-muted" /> }
          : {})}
      {...(lead._tag === "level"
        ? {
            level: {
              label: lead.text,
              tight: lead.tone === "near" || lead.tone === "late",
              filled: lead.dots?.on ?? lead.share * 100,
              of: lead.dots?.of ?? 100,
            },
          }
        : {})}
      mark={mark}
      line={line}
      amount={row.trailing?.text ?? undefined}
      onPress={() => acts.onOpen(row)}
      onLongPress={holdable ? () => acts.onHold(list, row) : undefined}
      more={
        props.moves === true && holdable
          ? {
              label: gt`What you can do with ${{ title: row.title }}`,
              onPress: () => acts.onHold(list, row),
            }
          : undefined
      }
      actions={row.can.map((doable) => ({ name: doable.id, label: doable.label }))}
      onAction={(name) => {
        const doable = row.can.find((one) => one.id === name);
        if (doable !== undefined) acts.onAct(doable, row);
      }}
    />
  );
}

/** Lanes on a phone: unfinished ones first, and the other finished ones behind a row in the last. */
export function EngineBoard(props: { readonly list: KinListLook; readonly acts: EngineRowActs }) {
  const gt = useGT();
  const { list, acts } = props;
  const [unfolded, setUnfolded] = useState(false);
  const folded = list.lanes.filter((lane) => lane.folded && lane.count > 0);
  const lanes = list.lanes.filter((lane) => !lane.folded || (unfolded && lane.count > 0));
  return (
    <BoardLanes
      accessibilityLabel={list.label}
      lanes={lanes.map((lane, index) => ({
        id: lane.value ?? "",
        title: lane.label,
        detail: lane.total === null ? String(lane.count) : `${lane.count} · ${lane.total}`,
        accessibilityLabel: [lane.label, String(lane.count), lane.total].filter(Boolean).join(", "),
        children: (
          <>
            {lane.rows.length === 0 ? (
              <ListRowLayout label={gt`Nothing here`} disabled />
            ) : (
              lane.rows.map((row, at) => (
                <EngineRow
                  key={row.id}
                  list={list}
                  row={row}
                  separated={at > 0}
                  moves
                  acts={acts}
                />
              ))
            )}
            {lane.rows.length < lane.count && lane.rows.length > 0 ? (
              <ListRowLayout
                label={gt`${{ count: lane.count - lane.rows.length }} more in the list view`}
                disabled
              />
            ) : null}
            {!unfolded && folded.length > 0 && index === lanes.length - 1 ? (
              <ListActionRow
                label={folded.map((one) => `${one.count} ${one.label}`).join(" · ")}
                tone="accent"
                onPress={() => setUnfolded(true)}
              />
            ) : null}
          </>
        ),
      }))}
    />
  );
}
