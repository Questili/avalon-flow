import type {
  AvalonCellLook,
  AvalonListLook,
  AvalonLookTone,
  AvalonRowLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonCheckColumn, avalonRowName } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import type { AvalonEngineColumn, AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { BoardLanes } from "../../../components/ui/BoardLanes";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RecordRow, type RecordRowTone } from "../../../components/ui/RecordRow";
import type { AvalonAccepted } from "@t3tools/client-runtime/avalon/engine/accepted";
import { AvalonRow } from "../components/avalonRowMotion";
import { AvalonTick } from "../components/AvalonTick";
import { avalonSchedule } from "../state/useAvalonWork";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { engineWholeNumbers } from "./enginePage";
import { AvalonWorkStateSymbol } from "../components/AvalonWorkStateSymbol";

const ROW_TONES: Partial<Record<AvalonLookTone, RecordRowTone>> = { late: "late", near: "soon" };
const isText = (text: string | null): text is string => text !== null && text !== "";

export interface EngineRowActs {
  /** The record something is being asked about now. */
  readonly busy: string | null;
  /** What was just done to a record, until the page has it. */
  readonly accepted: (id: string) => AvalonAccepted | undefined;
  readonly onOpen: (row: AvalonRowLook) => void;
  readonly onAct: (doable: AvalonEngineDoable, row: AvalonRowLook) => void;
  /** Toggles a checklist-style yes/no column in place; null on paused or draft pages. */
  readonly onToggle:
    | ((row: AvalonRowLook, column: AvalonEngineColumn, value: string | boolean) => void)
    | null;
  /** Held, or its button pressed: everything that can be done to it. */
  readonly onHold: (list: AvalonListLook, row: AvalonRowLook) => void;
  /** While records of one list are being chosen: which are, and a tap that chooses one or lets it go. */
  readonly choosing?:
    | {
        readonly list: string;
        readonly has: (id: string) => boolean;
        readonly onToggle: (row: AvalonRowLook) => void;
      }
    | undefined;
}

interface EngineRowProps {
  readonly list: AvalonListLook;
  readonly row: AvalonRowLook;
  readonly separated: boolean;
  /** A visible button for its moves, where moving is what the view is for. */
  readonly moves?: boolean;
  readonly acts: EngineRowActs;
}

/** One record as the app's own row. What leads it was decided once for its whole list. */
export function EngineRow(props: EngineRowProps) {
  const { choosing } = props.acts;
  return choosing?.list === props.list.id ? (
    <ChoiceRow {...props} on={choosing.has(props.row.id)} onToggle={choosing.onToggle} />
  ) : (
    <ActRow {...props} />
  );
}

/** A row while its list is being chosen from: all of it chooses, and nothing in it opens or acts. */
function ChoiceRow(
  props: EngineRowProps & {
    readonly on: boolean;
    readonly onToggle: (row: AvalonRowLook) => void;
  },
) {
  const gt = useGT();
  const { on, row } = props;
  return (
    <RecordRow
      title={row.title}
      accessibilityLabel={
        on ? gt`Selected, ${{ row: row.spoken }}` : gt`Not selected, ${{ row: row.spoken }}`
      }
      separated={props.separated}
      lead={
        <SymbolView
          name={on ? "checkmark.circle.fill" : "circle"}
          size={22}
          tintColorClassName={on ? "accent-primary" : "accent-icon-muted"}
        />
      }
      line={engineWholeNumbers(
        row.second
          .map((cell) => cell.text)
          .filter(isText)
          .join(" · "),
      )}
      amount={row.trailing?.text ?? undefined}
      onPress={() => props.onToggle(row)}
    />
  );
}

function ActRow(props: EngineRowProps) {
  const gt = useGT();
  const { list, row, acts } = props;
  const { lead } = row;
  const accepted = acts.accepted(row.id);
  const busy = acts.busy === row.id || accepted !== undefined;
  const slow = useSlow(acts.busy === row.id || accepted?.saved === null);
  const toggleCol = avalonCheckColumn(list);
  const toggleRaw = toggleCol === null ? undefined : row.row.cells[toggleCol.name];
  const toggled = toggleCol !== null && (toggleRaw === true || toggleRaw === "yes");
  const canToggle =
    toggleCol !== null &&
    toggleCol.editable &&
    acts.onToggle !== null &&
    row.row.can.includes("edit");
  const done = accepted?.on ?? (row.tone === "done" || toggled);
  const holdable = row.can.length > 0;
  const secondCells =
    toggleCol === null ? row.second : row.second.filter((cell) => cell.name !== toggleCol.name);
  const toned: AvalonCellLook | undefined = secondCells.find(
    (cell) => ROW_TONES[cell.tone] !== undefined && cell.text !== null,
  );
  const said =
    (lead._tag === "level" || lead._tag === "stage") &&
    !secondCells.some((cell) => cell.text === lead.text)
      ? { text: lead.text, tone: ROW_TONES[lead.tone] }
      : null;
  // Red alone doesn't say why: "12 days late · due Dec 11", as on the web.
  const why =
    row.late !== null && toned?.tone === "late" && !secondCells.some((one) => one.text === row.late)
      ? `${row.late} · `
      : "";
  const mark =
    toned?.text != null
      ? { text: `${why}${toned.text}`, tone: ROW_TONES[toned.tone] ?? "quiet" }
      : said?.tone !== undefined
        ? { text: said.text, tone: said.tone }
        : // Under its day's own heading there is no day beside it to say it.
          row.late !== null && !secondCells.some((one) => one.text === row.late)
          ? { text: row.late, tone: "late" as const }
          : undefined;
  const line = [
    said !== null && said.text !== mark?.text ? said.text : null,
    ...secondCells.filter((cell) => cell !== toned).map((cell) => cell.text),
  ]
    .filter(isText)
    // "Late 1" never ends one line and begins the next.
    .map((text) => text.replace(/ (?=\S{1,6}$)/, "\u00a0"))
    .join(" · ");
  const run = lead._tag === "tick" ? lead.run : null;
  const symbol = slow ? (
    <AppActivityIndicator />
  ) : (
    <AvalonWorkStateSymbol state={done ? "done" : "open"} late={!done && row.tone === "late"} />
  );
  const spoken =
    toggleCol === null
      ? row.spoken
      : [
          toggled ? toggleCol.label : gt`Not ${{ label: toggleCol.label.toLowerCase() }}`,
          avalonRowName(row),
        ]
          .filter(Boolean)
          .join(", ");
  const toggleNext = () => {
    if (toggleCol === null || acts.onToggle === null) return;
    const next = toggleCol.type._tag === "yesno" ? !toggled : toggled ? "no" : "yes";
    acts.onToggle(row, toggleCol, next);
  };
  return (
    <RecordRow
      title={row.title}
      accessibilityLabel={spoken}
      separated={props.separated}
      done={done}
      busy={slow}
      {...(lead._tag === "date" || lead._tag === "time" ? { when: lead.text } : {})}
      {...(lead._tag === "tick"
        ? {
            tick:
              run === null ? (
                <View className="min-h-12 justify-center">{symbol}</View>
              ) : (
                <AvalonTick
                  className="justify-center"
                  label={gt`${{ action: run.label }}: ${{ title: avalonRowName(row) }}`}
                  disabled={busy}
                  onPress={() => acts.onAct(run, row)}
                >
                  {symbol}
                </AvalonTick>
              ),
          }
        : toggleCol !== null
          ? {
              tick: canToggle ? (
                <AvalonTick
                  className="justify-center"
                  label={
                    toggled
                      ? gt`Undo ${{ action: toggleCol.label }}: ${{ title: avalonRowName(row) }}`
                      : gt`${{ action: toggleCol.label }}: ${{ title: avalonRowName(row) }}`
                  }
                  disabled={busy}
                  onPress={toggleNext}
                >
                  {symbol}
                </AvalonTick>
              ) : (
                <View className="min-h-12 justify-center">{symbol}</View>
              ),
            }
          : {})}
      {...(lead._tag === "file"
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
      line={engineWholeNumbers(line)}
      amount={row.trailing?.text ?? undefined}
      onPress={() => acts.onOpen(row)}
      onLongPress={holdable ? () => acts.onHold(list, row) : undefined}
      more={
        props.moves === true && holdable
          ? {
              label: gt`What you can do with ${{ title: avalonRowName(row) }}`,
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

const SLOW_MS = 250;
/** Whether something on its way is worth showing: most saves are back before anyone would see it. */
function useSlow(waits: boolean) {
  const [slow, setSlow] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows a save as slow once the host has had time to answer
  useEffect(() => {
    if (!waits) return;
    const cancel = avalonSchedule(() => setSlow(true), SLOW_MS);
    return () => {
      cancel();
      setSlow(false);
    };
  }, [waits]);
  return waits && slow;
}

/** Lanes on a phone: unfinished ones first, and the other finished ones behind a row in the last. */
export function EngineBoard(props: {
  readonly list: AvalonListLook;
  readonly acts: EngineRowActs;
  readonly onShowList?: () => void;
}) {
  const gt = useGT();
  const { list, acts } = props;
  const [unfolded, setUnfolded] = useState(false);
  const folded = list.lanes.filter((lane) => lane.folded && lane.count > 0);
  const lanes = list.lanes.filter((lane) => !lane.folded || (unfolded && lane.count > 0));
  return (
    <BoardLanes
      accessibilityLabel={list.label}
      startAt={Math.max(
        0,
        lanes.findIndex((lane) => lane.count > 0),
      )}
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
                <AvalonRow
                  key={row.id}
                  id={row.id}
                  leaving={acts.accepted(row.id) !== undefined}
                  glides
                >
                  <EngineRow list={list} row={row} separated={at > 0} moves acts={acts} />
                </AvalonRow>
              ))
            )}
            {lane.rows.length < lane.count && lane.rows.length > 0 ? (
              props.onShowList === undefined ? (
                <ListRowLayout
                  label={gt`${{ count: lane.count - lane.rows.length }} more in the list view`}
                  disabled
                />
              ) : (
                <ListActionRow
                  label={gt`${{ count: lane.count - lane.rows.length }} more in the list view`}
                  tone="accent"
                  onPress={props.onShowList}
                />
              )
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
