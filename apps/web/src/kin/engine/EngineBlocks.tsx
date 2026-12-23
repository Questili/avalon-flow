import { KIN_PINS_COPY } from "@t3tools/client-runtime/kin/kinPins";
import { kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinFiguresLook, KinPageLook } from "@t3tools/client-runtime/kin/engine/lookTypes";
import { kinActEnds } from "@t3tools/client-runtime/kin/engine/act";
import { KIN_OUTSIDE_COPY } from "@t3tools/client-runtime/kin/engine/outside";
import { kinPrintLabel } from "@t3tools/client-runtime/kin/engine/prints";
import {
  kinChartProblem,
  type KinChartSpec,
  type KinEngineBlockView,
  type KinEngineDoable,
  type KinEnginePrintOption,
  type KinEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, LinkIcon, PinIcon, PrinterIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { KinChart } from "../KinChart";
import { KIN_TASK_LEAD_TONE } from "../KinTaskRowParts";
import { FigureStrip, FigureTile } from "../space/FigureTile";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import { Amount, choiceTone, ToneDot } from "../space/values";
import { Badge } from "../../components/ui/badge";
import { Level } from "./engineDrawn";

/** The page's numbers as one strip; the first three on a phone, where the rest scroll. */
export function EngineFigures(props: { readonly look: KinFiguresLook }) {
  const m = useMessages();
  const { items } = props.look;
  const chips = items.length <= 4;
  return (
    <section data-kin-block={props.look.id}>
      <FigureStrip
        chips={chips}
        items={items.map((one) => ({
          id: one.name,
          broken: false,
          tile: (
            <FigureTile
              id={one.name}
              title={
                one.from === null || one.from === one.label
                  ? one.label
                  : `${one.from}: ${one.label}`
              }
              none={m(KIN_SPACE_COPY.none)}
              numbers={one.each.length === 0 ? null : one.each}
              note={[one.period, one.partly].filter(Boolean).join(" · ") || undefined}
              framed={false}
              late={one.late}
              compact={chips}
            />
          ),
        }))}
      />
    </section>
  );
}

const MONTH = /^\d{4}-\d\d$/;
const DAY = /^\d{4}-\d\d-\d\d$/;

/** Figures by month, or by whatever splits them, as the app's own chart: one for each currency. */
export function EngineBars(props: {
  readonly block: Extract<KinEngineBlockView, { readonly _tag: "bars" }>;
}) {
  const m = useMessages();
  const { block } = props;
  const keys = [...new Set(block.series.flatMap((one) => (one.parts ?? []).map(({ key }) => key)))];
  const names = new Map(
    block.series.flatMap((one) => (one.parts ?? []).map(({ key, label }) => [key, label] as const)),
  );
  const currencies = new Set<string | null>();
  for (const { value } of block.series.flatMap((one) => one.parts ?? []))
    if (typeof value === "number") currencies.add(null);
    else if (value !== null && typeof value === "object" && value._tag === "money")
      for (const one of value.amounts) currencies.add(one.currency);
  const charts = [...currencies].flatMap((currency) => {
    const spec: KinChartSpec = {
      chart: "bar",
      title: currencies.size > 1 && currency !== null ? `${block.label}, ${currency}` : block.label,
      caption: block.series[0]?.period ?? null,
      unit: currency === null ? { kind: "count" } : { kind: "money", currency },
      labelType: keys.every((key) => MONTH.test(key))
        ? "month"
        : keys.every((key) => DAY.test(key))
          ? "day"
          : "category",
      labels: keys.map((key) => names.get(key) ?? key),
      series: block.series.map((one) => ({
        name:
          one.from === undefined || one.from === one.label
            ? one.label
            : `${one.from}: ${one.label}`,
        values: keys.map((key) => {
          const value = one.parts?.find((part) => part.key === key)?.value ?? null;
          if (typeof value === "number") return currency === null ? value : null;
          return value !== null && typeof value === "object" && value._tag === "money"
            ? (value.amounts.find((each) => each.currency === currency)?.minor ?? 0)
            : null;
        }),
      })),
      comparison: null,
      valueLabels: true,
    };
    return kinChartProblem(spec) === null ? [{ currency, view: kinChartView(spec) }] : [];
  });
  return (
    <section className="flex min-w-0 flex-col gap-3" data-kin-block={block.id}>
      {charts.length === 0 ? (
        <>
          <SpaceHeading title={block.label} />
          <SpaceNote>{m(KIN_SPACE_COPY.nothing)}</SpaceNote>
        </>
      ) : (
        charts.map(({ currency, view }) => (
          <SpaceSurface key={currency ?? ""} className="min-w-0 px-4 py-3.5 sm:px-5">
            <KinChart view={view} />
          </SpaceSurface>
        ))
      )}
    </section>
  );
}

/** Where a record stands: its step or how much is left, and how late it is. */
export function EngineHead(props: {
  readonly head: NonNullable<KinPageLook["head"]>;
  readonly stages: ReadonlyArray<{ readonly id: string; readonly label: string }>;
}) {
  const { lead, late, key } = props.head;
  const tone =
    lead._tag === "stage"
      ? choiceTone(
          {
            name: "stage",
            label: "",
            kind: "choice",
            writes: false,
            options: props.stages.map((one) => ({ id: one.id, name: one.label })),
          },
          props.stages[lead.step - 1]?.id,
        )
      : null;
  const stands = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {lead._tag !== "stage" ? null : lead.tone === "late" ? (
        <Badge variant="error">{lead.text}</Badge>
      ) : tone === null || lead.tone === "done" ? (
        <Badge variant="secondary">{lead.text}</Badge>
      ) : (
        <Badge variant="label" style={{ "--label": tone.light } as React.CSSProperties}>
          <ToneDot tone={tone} />
          {lead.text}
        </Badge>
      )}
      <Level row={{ lead }} />
      {late === null ? null : (
        <span className={`text-sm font-medium ${KIN_TASK_LEAD_TONE.late}`}>{late}</span>
      )}
    </div>
  );
  return (
    <>
      {lead._tag === "none" && late === null ? null : stands}
      {key.length === 0 ? null : (
        <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-3">
          {key.map((one) => (
            <div key={one.name} className="flex min-w-0 flex-col-reverse">
              <dt className="text-xs text-muted-foreground">{one.label}</dt>
              <dd
                className={cn(
                  "min-w-0 text-xl font-semibold tracking-tight tabular-nums wrap-anywhere",
                  one.tone === "late" ? KIN_TASK_LEAD_TONE.late : "text-foreground",
                )}
              >
                {one.role === "amount" ? <Amount text={one.text ?? ""} /> : one.text}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

/** What else a person may do to one record, in a quiet menu after it. */
export function EngineMore(props: {
  readonly title: string;
  readonly can: ReadonlyArray<KinEngineDoable>;
  readonly row: KinEngineRow | null;
  readonly disabled: boolean;
  readonly size?: "icon-xs" | "icon-sm";
  readonly onRun: (can: KinEngineDoable) => void;
  readonly prints?: ReadonlyArray<KinEnginePrintOption>;
  readonly kindLabel?: string;
  /** The last step its kind has. */
  readonly lastStage?: string | undefined;
  readonly onPrint?: (option: KinEnginePrintOption) => void;
  /** Opens the links there are for people outside. */
  readonly onLinks?: (() => void) | undefined;
  /** Pins the record to one of the reader's chats, or takes it off. */
  readonly onPin?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { onLinks, onPin } = props;
  const prints = props.prints ?? [];
  const reads = prints.length > 0 || onLinks !== undefined || onPin !== undefined;
  if (props.can.length === 0 && !reads) return null;
  const ends = (one: KinEngineDoable) => kinActEnds(one, props.lastStage);
  const calm = props.can.filter((one) => !ends(one));
  const grave = props.can.filter(ends);
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size={props.size ?? "icon-xs"}
            variant="ghost-muted"
            disabled={props.disabled && !reads}
            aria-label={props.title.trim() === "" ? gt`More` : gt`More for ${props.title}`}
          >
            <EllipsisIcon />
          </Button>
        }
      />
      <MenuPopup align="end">
        {calm.map((one) => (
          <MenuItem
            key={`${one.kind}:${one.id}`}
            disabled={props.disabled}
            onClick={() => props.onRun(one)}
          >
            {one.label}
          </MenuItem>
        ))}
        {calm.length > 0 && reads ? <MenuSeparator /> : null}
        {prints.map((option) => (
          <MenuItem key={`print:${option.id}`} onClick={() => props.onPrint?.(option)}>
            <PrinterIcon />
            {kinPrintLabel(option, prints.length === 1, props.kindLabel, m)}
          </MenuItem>
        ))}
        {onLinks === undefined ? null : (
          <MenuItem onClick={onLinks}>
            <LinkIcon />
            {m(KIN_OUTSIDE_COPY.menu)}
          </MenuItem>
        )}
        {onPin === undefined ? null : (
          <MenuItem onClick={onPin}>
            <PinIcon />
            {m(KIN_PINS_COPY.pinToChat)}
          </MenuItem>
        )}
        {grave.length > 0 && (calm.length > 0 || reads) ? <MenuSeparator /> : null}
        {grave.map((one) => (
          <MenuItem
            key={`${one.kind}:${one.id}`}
            variant="destructive"
            disabled={props.disabled}
            onClick={() => props.onRun(one)}
          >
            {one.label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
