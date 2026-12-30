import { avalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import type {
  AvalonBarsLook,
  AvalonCellLook,
  AvalonFiguresLook,
  AvalonLookTone,
  AvalonPageLook,
  AvalonRecordLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonPeriodLabel } from "@t3tools/client-runtime/avalon/engine/copy";
import { avalonDetailsCopy } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { avalonChartProblem } from "@t3tools/contracts/avalonChart";
import type { AvalonEngineBlockView, AvalonEngineCell } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import { LevelMark } from "../../../components/ui/LevelMark";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { AvalonListPickRow } from "../components/AvalonListPickRow";
import { AvalonStatusChip } from "../components/AvalonStatusChip";
import { AvalonFigureTile } from "../components/AvalonFigureTile";
import { AvalonChart } from "../widgets/AvalonChart";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineFileRow } from "./EngineFileRow";
import { engineCharts, engineFieldOpenPlan } from "./enginePage";

const ACROSS = 3;
const AT_FIRST = 6;

/** Two short rows of numbers; the rest a tap away. Large text gives each its own line. */
export function EngineFigures(props: { readonly figures: AvalonFiguresLook }) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const [all, setAll] = useState(false);
  const { items } = props.figures;
  const shown = all || items.length === AT_FIRST + 1 ? items : items.slice(0, AT_FIRST);
  // Four stand two by two: one alone under three reads as left over.
  const across = fontScale >= 1.3 ? 1 : shown.length === 4 ? 2 : ACROSS;
  const rows = Array.from({ length: Math.ceil(shown.length / across) }, (_, row) =>
    shown.slice(row * across, (row + 1) * across),
  );
  return (
    <View className="gap-3">
      {rows.map((row) => (
        <View key={row[0]!.name} className="flex-row gap-3 px-2">
          {row.map((figure) => (
            <View key={figure.name} className="min-w-0 flex-1">
              <AvalonFigureTile
                name={[
                  figure.from === null ? figure.label : `${figure.from}: ${figure.label}`,
                  figure.period?.toLocaleLowerCase(),
                ]
                  .filter(Boolean)
                  .join(" ")
                  .concat(figure.partly === null ? "" : ` · ${figure.partly}`)}
                value={figure.each.length > 1 ? figure.each.join("\n") : (figure.text ?? "–")}
                spoken={figure.spoken}
                late={figure.late}
              />
            </View>
          ))}
          {/* A short last row keeps the columns above it. */}
          {Array.from({ length: across - row.length }, (_, at) => (
            <View key={at} className="flex-1" />
          ))}
        </View>
      ))}
      {items.length > shown.length ? (
        <View className="flex-row px-1">
          <Button
            tone="text"
            size="compact"
            label={gt`${{ count: items.length - shown.length }} more`}
            onPress={() => setAll(true)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** A figure by its parts, drawn by the app's own chart. */
export function EngineBars(props: {
  readonly block: Extract<AvalonEngineBlockView, { readonly _tag: "bars" }>;
  readonly look: AvalonBarsLook;
}) {
  const m = useMessages();
  const { block, look } = props;
  const labels = new Map(
    look.series.flatMap((one) => one.bars.map((bar) => [bar.key, bar.label] as const)),
  );
  const charts = engineCharts(
    block,
    (key) => labels.get(key) ?? key,
    (period) => avalonPeriodLabel(period, m) ?? period,
  );
  const drawable = charts.every((chart) => avalonChartProblem(chart) === null);
  return (
    <ListSection title={block.label}>
      {charts.length > 0 && drawable
        ? charts.map((chart) => (
            <View key={chart.title} className="px-4 py-3">
              <AvalonChart view={avalonChartView(chart)} />
            </View>
          ))
        : look.series.flatMap((one) =>
            one.bars.map((bar) => (
              <ListRowLayout key={`${one.name}/${bar.key}`} label={bar.label} detail={bar.text} />
            )),
          )}
    </ListSection>
  );
}

const mapUrl = (query: string) =>
  `${Platform.OS === "ios" ? "https://maps.apple.com/" : "geo:0,0"}?q=${query}`;
/** Longer than this wraps under its label rather than being cut at the row's end. */
export const FITS_BESIDE = 18;

export interface EngineFieldActs {
  /** The company its files are read from; null while its records are made up. */
  readonly target: AvalonWorkTarget | null;
  readonly busy: boolean;
  /** Editable fields that must keep a value, so inline choice pickers omit "None". */
  readonly required?: ReadonlySet<string> | undefined;
  /** Null while this person can't change the record. */
  readonly onSet: ((name: string, value: string | boolean | null) => void) | null;
  /** Opens the form on one field. */
  readonly onEdit: ((name: string) => void) | null;
  readonly onOpen: (id: string, kind: string) => void;
  readonly onOpenFile: (id: string, name: string) => void;
}

function Field(props: {
  readonly cell: AvalonCellLook;
  readonly raw: AvalonEngineCell;
  readonly acts: EngineFieldActs;
}) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const { cell, acts } = props;
  const { type } = cell.column;
  const changes = cell.column.editable && acts.onSet !== null;
  const value = cell.text ?? "";
  if (changes && type._tag === "yesno")
    return (
      <ListToggleRow
        label={cell.label}
        value={props.raw === true}
        disabled={acts.busy}
        onValueChange={(next) => acts.onSet?.(cell.name, next)}
      />
    );
  if (changes && type._tag === "choice")
    return (
      <AvalonListPickRow
        labelFirst
        needs={acts.required?.has(cell.name) ? gt`Choose` : undefined}
        label={cell.label}
        shown={cell.text}
        current={typeof props.raw === "string" ? props.raw : null}
        choices={type.of.map((one) => ({ value: one.id, label: one.label }))}
        disabled={acts.busy}
        onPick={(next) => acts.onSet?.(cell.name, next)}
      />
    );
  const limit = fontScale >= 1.3 ? 10 : FITS_BESIDE;
  const beside = value.length <= limit && !value.includes("\n");
  const words = {
    label: cell.label,
    ...(value === "" ? {} : beside ? { detail: value } : { description: value }),
  };
  const edit = cell.column.editable ? acts.onEdit : null;
  const openPlan = engineFieldOpenPlan({
    cell,
    raw: props.raw,
    canEdit: acts.onEdit !== null,
    mapUrl,
  });
  return (
    <>
      {openPlan.opens.length > 0 ? (
        <>
          {openPlan.opens.map((one, index) => (
            <ListRow
              key={one.key}
              label={index === 0 ? cell.label : one.text}
              {...(index > 0
                ? {}
                : one.text.length <= limit
                  ? { detail: one.text }
                  : { description: one.text })}
              onPress={() =>
                one._tag === "record"
                  ? acts.onOpen(one.id, one.kind)
                  : void tryOpenExternalUrl(one.url)
              }
            />
          ))}
          {openPlan.showEditAction && edit !== null ? (
            <ListActionRow
              icon="pencil"
              tone="accent"
              label={gt`Change ${{ field: cell.label }}`}
              disabled={acts.busy}
              onPress={() => edit(cell.name)}
            />
          ) : null}
        </>
      ) : type._tag === "file" && cell.parts.length > 0 ? (
        <>
          {cell.parts.map((part) => (
            <EngineFileRow
              key={part.id ?? part.text}
              target={acts.target}
              part={part}
              label={cell.label}
              onOpen={acts.onOpenFile}
            />
          ))}
          {edit === null ? null : (
            <ListActionRow
              icon="plus"
              tone="accent"
              label={type.many ? gt`Add file` : gt`Change ${{ field: cell.label }}`}
              disabled={acts.busy}
              onPress={() => edit(cell.name)}
            />
          )}
        </>
      ) : edit !== null ? (
        <ListRow
          {...words}
          {...(value === "" ? { detail: gt`Add` } : {})}
          disabled={acts.busy}
          onPress={() => edit(cell.name)}
        />
      ) : (
        <ListRowLayout {...words} />
      )}
    </>
  );
}

const CHIP_TONES: Partial<Record<AvalonLookTone, "success" | "warning">> = {
  done: "success",
  late: "warning",
  near: "warning",
};

/** A record's own name in full, where it stands and who has it, its next step, then what it is opened for. */
export function EngineHead(props: {
  /** Null when the bar already says it. */
  readonly title: string | null;
  readonly head: AvalonPageLook["head"];
  readonly next: EngineNext | null;
  /** Sending its page, when that is what comes next. */
  readonly send: EngineNext | null;
  /** The page it prints, once there is one to hand over. */
  readonly print: EnginePrintAct | null;
}) {
  const { head, next, print, send, title } = props;
  const lead = head?.lead ?? null;
  const stage = lead?._tag === "stage" ? lead : null;
  const late = head?.late ?? null;
  const holder = head?.holder ?? null;
  return (
    <View className="gap-3">
      <View className="gap-2 px-2">
        {title === null ? null : (
          <Text
            textRole="title"
            accessibilityRole="header"
            className="font-t3-semibold text-foreground"
          >
            {title}
          </Text>
        )}
        {stage !== null || head === null || head.text === null ? null : (
          <Text textRole="body" className="font-t3-medium tabular-nums text-foreground">
            {head.text}
          </Text>
        )}
        {lead?._tag === "level" ? (
          <LevelMark
            label={lead.text}
            tight={lead.tone === "near" || lead.tone === "late"}
            filled={lead.dots?.on ?? lead.share * 100}
            of={lead.dots?.of ?? 100}
          />
        ) : null}
        {stage === null && late === null && holder === null ? null : (
          <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
            {stage === null ? null : (
              <AvalonStatusChip tone={CHIP_TONES[stage.tone] ?? "secondary"} label={stage.text} />
            )}
            {late === null ? null : (
              <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
                {late}
              </Text>
            )}
            {holder === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {holder}
              </Text>
            )}
          </View>
        )}
      </View>
      {send === null ? null : <Button fullWidth tone="primary" {...send} />}
      {next === null ? null : (
        <Button fullWidth tone={send === null ? "primary" : "secondary"} {...next} />
      )}
      {print === null ? null : (
        <Button fullWidth label={print.title} icon={print.icon} onPress={print.onPress} />
      )}
      {head === null || head.key.length === 0 ? null : (
        <View className="flex-row flex-wrap gap-x-6 gap-y-2 px-2 pt-1">
          {head.key.map((one) => (
            <View key={one.name} accessible accessibilityLabel={`${one.label}, ${one.text ?? ""}`}>
              <Text
                textRole="title"
                className={
                  one.tone === "late"
                    ? "font-t3-semibold tabular-nums text-danger-foreground"
                    : "font-t3-semibold tabular-nums text-foreground"
                }
              >
                {one.text}
              </Text>
              <Text textRole="caption" className="text-foreground-muted">
                {one.label}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

interface EnginePrintAct {
  readonly title: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
}

interface EngineNext {
  readonly id: string;
  readonly label: string;
  readonly loading: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}

/** A record's fields, each changed where it sits. */
export function EngineRecord(props: {
  readonly record: AvalonRecordLook;
  readonly acts: EngineFieldActs;
}) {
  const gt = useGT();
  const m = useMessages();
  const [all, setAll] = useState(false);
  const { record, acts } = props;
  const readable = (cell: AvalonCellLook) =>
    cell.text !== null || (cell.column.editable && acts.onEdit !== null);
  const folded = record.folded.filter(readable);
  const shown = [...record.fields.filter(readable), ...(all ? folded : [])];
  if (shown.length === 0 && folded.length === 0) return null;
  return (
    <ListSection>
      {shown.map((cell) => (
        <Field key={cell.name} cell={cell} raw={record.row.cells[cell.name] ?? null} acts={acts} />
      ))}
      {folded.length === 0 ? null : (
        <ListActionRow
          icon={all ? "chevron.up" : "chevron.down"}
          tone="accent"
          label={all ? gt`Fewer details` : m(avalonDetailsCopy(record, acts.onEdit !== null))}
          onPress={() => setAll(!all)}
        />
      )}
    </ListSection>
  );
}
