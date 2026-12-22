import { kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import type {
  KinBarsLook,
  KinCellLook,
  KinFiguresLook,
  KinLookTone,
  KinPageLook,
  KinRecordLook,
} from "@t3tools/client-runtime/kin/engine/lookTypes";
import { kinChartProblem, type KinEngineBlockView, type KinEngineCell } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { LevelMark } from "../../../components/ui/LevelMark";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { KinListPickRow } from "../components/KinListPickRow";
import { KinStatusChip } from "../components/KinStatusChip";
import { KinFigureTile } from "../KinSpaceFigures";
import { KinChart } from "../widgets/KinChart";
import { engineCharts } from "./enginePage";

const ON_A_PHONE = 3;

/** The first three across the top; the rest wait behind one row. Large text gives each its own line. */
export function EngineFigures(props: { readonly figures: KinFiguresLook }) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const [all, setAll] = useState(false);
  const { items } = props.figures;
  const shown = all ? items : items.slice(0, ON_A_PHONE);
  const stacks = fontScale >= 1.3;
  const rows = stacks
    ? shown.map((one) => [one])
    : Array.from({ length: Math.ceil(shown.length / ON_A_PHONE) }, (_, row) =>
        shown.slice(row * ON_A_PHONE, (row + 1) * ON_A_PHONE),
      );
  return (
    <View className="gap-3">
      {rows.map((row) => (
        <View key={row[0]!.name} className="flex-row gap-3 px-2">
          {row.map((figure) => (
            <View key={figure.name} className="min-w-0 flex-1">
              <KinFigureTile
                name={[
                  figure.from === null || figure.from === figure.label
                    ? figure.label
                    : `${figure.from}: ${figure.label}`,
                  figure.period,
                ]
                  .filter(Boolean)
                  .join(", ")}
                value={figure.each.length > 1 ? figure.each.join("\n") : (figure.text ?? "–")}
                spoken={figure.spoken}
                late={figure.late}
              />
            </View>
          ))}
        </View>
      ))}
      {items.length > shown.length ? (
        <ListSection>
          <ListActionRow
            tone="accent"
            label={gt`${{ count: items.length - shown.length }} more`}
            onPress={() => setAll(true)}
          />
        </ListSection>
      ) : null}
    </View>
  );
}

/** A figure by its parts, drawn by the app's own chart. */
export function EngineBars(props: {
  readonly block: Extract<KinEngineBlockView, { readonly _tag: "bars" }>;
  readonly look: KinBarsLook;
}) {
  const { block, look } = props;
  const labels = new Map(
    look.series.flatMap((one) => one.bars.map((bar) => [bar.key, bar.label] as const)),
  );
  const charts = engineCharts(block, (key) => labels.get(key) ?? key);
  const drawable = charts.every((chart) => kinChartProblem(chart) === null);
  return (
    <ListSection title={block.label}>
      {charts.length > 0 && drawable
        ? charts.map((chart) => (
            <View key={chart.title} className="px-4 py-3">
              <KinChart view={kinChartView(chart)} />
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

const LINKS: Partial<Record<KinCellLook["role"], (text: string) => string>> = {
  phone: (text) => `tel:${text.replaceAll(/[^\d+]/g, "")}`,
  email: (text) => `mailto:${text}`,
  address: (text) =>
    `${Platform.OS === "ios" ? "https://maps.apple.com/" : "geo:0,0"}?q=${encodeURIComponent(text)}`,
  web: (text) => (/^https?:\/\//i.test(text) ? text : `https://${text}`),
};
/** Longer than this wraps under its label rather than being cut at the row's end. */
export const FITS_BESIDE = 18;

export interface EngineFieldActs {
  readonly busy: boolean;
  /** Null while this person can't change the record. */
  readonly onSet: ((name: string, value: string | boolean | null) => void) | null;
  /** Opens the form on one field. */
  readonly onEdit: ((name: string) => void) | null;
  readonly onOpen: (id: string, kind: string) => void;
  readonly onOpenFile: (id: string, name: string) => void;
}

function Field(props: {
  readonly cell: KinCellLook;
  readonly raw: KinEngineCell;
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
      <KinListPickRow
        labelFirst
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
  const url = cell.text === null ? undefined : LINKS[cell.role]?.(cell.text);
  const edit = cell.column.editable ? acts.onEdit : null;
  const opens = cell.parts.flatMap((part) =>
    type._tag === "link" && part.id !== null
      ? [{ id: part.id, text: part.text, kind: type.kind }]
      : [],
  );
  const files = cell.parts.flatMap((part) =>
    type._tag === "file" && part.id !== null ? [{ id: part.id, text: part.text }] : [],
  );
  return (
    <>
      {url !== undefined ? (
        <ListRow {...words} onPress={() => void tryOpenExternalUrl(url)} />
      ) : opens.length > 0 ? (
        opens.map((one, index) => (
          <ListRow
            key={one.id}
            label={index === 0 ? cell.label : one.text}
            {...(index > 0
              ? {}
              : one.text.length <= limit
                ? { detail: one.text }
                : { description: one.text })}
            onPress={() => acts.onOpen(one.id, one.kind)}
          />
        ))
      ) : files.length > 0 ? (
        <>
          {files.map((one, index) => (
            <ListRow
              key={one.id}
              icon="doc"
              label={index === 0 ? cell.label : one.text}
              {...(index > 0
                ? {}
                : one.text.length <= limit
                  ? { detail: one.text }
                  : { description: one.text })}
              onPress={() => acts.onOpenFile(one.id, one.text)}
            />
          ))}
          {edit === null ? null : (
            <ListActionRow
              icon="plus"
              tone="accent"
              label={
                type._tag === "file" && type.many
                  ? gt`Add file`
                  : gt`Change ${{ field: cell.label }}`
              }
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

const CHIP_TONES: Partial<Record<KinLookTone, "success" | "warning">> = {
  done: "success",
  late: "warning",
  near: "warning",
};

/** A record's own name in full, where it stands, how late it is, and its next step. */
export function EngineHead(props: {
  /** Null when the bar already says it. */
  readonly title: string | null;
  readonly head: KinPageLook["head"];
  readonly next: {
    readonly label: string;
    readonly busy: boolean;
    readonly onPress: () => void;
  } | null;
}) {
  const { head, next } = props;
  const lead = head?.lead ?? null;
  const stage = lead?._tag === "stage" ? lead : null;
  const late = head?.late ?? null;
  return (
    <View className="gap-3">
      <View className="gap-2 px-2">
        {stage === null ? null : (
          <View className="flex-row flex-wrap">
            <KinStatusChip tone={CHIP_TONES[stage.tone] ?? "secondary"} label={stage.text} />
          </View>
        )}
        {props.title === null ? null : (
          <Text
            textRole="title"
            accessibilityRole="header"
            className="font-t3-semibold text-foreground"
          >
            {props.title}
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
        {late === null ? null : (
          <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
            {late}
          </Text>
        )}
      </View>
      {next === null ? null : (
        <Button
          fullWidth
          tone="primary"
          label={next.label}
          loading={next.busy}
          onPress={next.onPress}
        />
      )}
    </View>
  );
}

/** A record's fields, each changed where it sits. */
export function EngineRecord(props: {
  readonly record: KinRecordLook;
  readonly acts: EngineFieldActs;
}) {
  const { record, acts } = props;
  const shown = record.fields.filter(
    (cell) => cell.text !== null || (cell.column.editable && acts.onEdit !== null),
  );
  if (shown.length === 0) return null;
  return (
    <ListSection>
      {shown.map((cell) => (
        <Field key={cell.name} cell={cell} raw={record.row.cells[cell.name] ?? null} acts={acts} />
      ))}
    </ListSection>
  );
}
