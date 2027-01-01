import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type {
  AvalonBarLook,
  AvalonBarsLook,
  AvalonBehindLook,
  AvalonFigureLook,
  AvalonPanelLook,
  AvalonPlotLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";

import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { SPACE_HAIRLINE, SPACE_RAISED } from "../space/surfaces";
import { Amount, NoValue } from "../space/values";

/** One colour and one grey; only what is late is red. */
const FILLS = ["bg-primary", "bg-foreground/30", "bg-primary/45", "bg-foreground/55"];
const fillOf = ({ series }: AvalonPlotLook, at: number) =>
  series[at]?.late ? "bg-destructive" : FILLS[at % FILLS.length];
/** Past this many names, the smallest wait behind a button. */
const ROWS = 6;
/** Room for the name of one month or day, and for the thinnest bar with its gap, in pixels. */
const NAME = 44;
const LEAST_BAR = 8;
/** A chart's height, and that of one block in it. */
const TALL = 128;
const BLOCK = 28;
const titleOf = (one: AvalonFigureLook) =>
  one.from === null || one.from === one.label ? one.label : `${one.from}: ${one.label}`;
const notesOf = (one: AvalonFigureLook) =>
  [one.period, one.of, one.partly].filter((note) => note !== null).join(" · ");

export interface EnginePress {
  /** The pressed number, by its `key`. */
  readonly pressed: string | null;
  readonly press: (behind: AvalonBehindLook) => void;
}
const PressContext = createContext<EnginePress | undefined>(undefined);

const FOCUS =
  "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** A number: a button where it opens what it counts, and only itself where it can't. */
function Figure(props: {
  readonly look: AvalonFigureLook;
  readonly className: string;
  readonly children: React.ReactNode;
}) {
  const { behind, spoken } = props.look;
  const on = useContext(PressContext);
  if (behind === null || on === undefined)
    return <div className={props.className}>{props.children}</div>;
  return (
    <button
      type="button"
      aria-label={spoken}
      aria-pressed={on.pressed === behind.key}
      data-avalon-behind={behind.key}
      onClick={() => on.press(behind)}
      className={cn(
        "rounded-lg text-start hover:bg-accent/60 aria-pressed:bg-accent",
        FOCUS,
        props.className,
      )}
    >
      {props.children}
    </button>
  );
}

/**
 * What a page's records come to: the number it is opened for, the others beside it, then a chart or
 * two. Above the list on every width, in the same order.
 */
export function EnginePanel(props: {
  readonly look: AvalonPanelLook;
  /** Opens what a number counts; absent where nothing can be read for it. */
  readonly behind?: EnginePress | undefined;
  /** Draws the line on top where more is known than who changed it last. */
  readonly top?: ((fresh: string | null, className: string) => React.ReactNode) | undefined;
}) {
  const gt = useGT();
  const { charts, fresh, id, lead, rest } = props.look;
  const hasNumbers = lead !== null || rest.length > 0;
  const [first, second] = charts;
  const line = cn(
    "border-b px-4 py-2 text-xs text-muted-foreground @md/panel:px-5",
    SPACE_HAIRLINE,
  );
  return (
    <PressContext value={props.behind}>
      <section
        aria-label={gt`In numbers`}
        className={cn("@container/panel min-w-0 overflow-hidden rounded-xl", SPACE_RAISED)}
        data-avalon-block={id}
      >
        {props.top !== undefined ? (
          props.top(fresh, line)
        ) : fresh === null ? null : (
          <p className={line}>{fresh}</p>
        )}
        <div
          className={cn(
            "grid min-w-0",
            hasNumbers &&
              first !== undefined &&
              "@3xl/panel:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]",
            hasNumbers &&
              second !== undefined &&
              "@4xl/panel:grid-cols-[minmax(0,3fr)_minmax(0,4fr)_minmax(0,4fr)]",
            !hasNumbers && second !== undefined && "@3xl/panel:grid-cols-2",
          )}
        >
          {hasNumbers ? (
            <Numbers
              lead={lead}
              rest={rest}
              beside={first !== undefined}
              tall={charts.length === 2}
            />
          ) : null}
          {charts.map((chart, at) => (
            <Chart
              key={chart.id}
              chart={chart}
              folds={at > 0}
              className={cn(
                (at > 0 || hasNumbers) && "border-t",
                at === 0
                  ? hasNumbers && "@3xl/panel:border-s @3xl/panel:border-t-0"
                  : hasNumbers
                    ? "@4xl/panel:border-s @4xl/panel:border-t-0"
                    : "@3xl/panel:border-s @3xl/panel:border-t-0",
              )}
            />
          ))}
        </div>
      </section>
    </PressContext>
  );
}

function Numbers(props: {
  readonly lead: AvalonFigureLook | null;
  readonly rest: ReadonlyArray<AvalonFigureLook>;
  /** A chart stands beside them, so they stay one column. */
  readonly beside: boolean;
  /** Two do, and under the first from a narrower width than they stand beside each other. */
  readonly tall: boolean;
}) {
  const m = useMessages();
  const { beside, lead, rest, tall } = props;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 p-4 @md/panel:px-5",
        tall && "@3xl/panel:row-span-2 @4xl/panel:row-span-1",
        !beside && "@2xl/panel:flex-row @2xl/panel:items-stretch @2xl/panel:gap-0",
      )}
    >
      {lead === null ? null : (
        <Figure
          look={lead}
          className={cn(
            "-mx-2 -my-1.5 flex min-w-0 flex-col items-start justify-start px-2 py-1.5",
            !beside && "@2xl/panel:me-2 @2xl/panel:min-w-48 @2xl/panel:flex-1",
          )}
        >
          <span className="text-sm text-muted-foreground wrap-anywhere">{titleOf(lead)}</span>
          {lead.each.length === 0 ? (
            <span className="flex h-10 items-center">
              <NoValue label={m(AVALON_SPACE_COPY.none)} large />
            </span>
          ) : (
            lead.each.map((text) => (
              <Amount
                key={text}
                text={text}
                large
                className={cn(
                  "mt-0.5 block font-semibold tracking-tight",
                  lead.each.length > 1 || text.length > 9 ? "text-3xl" : "text-4xl",
                  lead.late ? "text-destructive" : "text-foreground",
                )}
              />
            ))
          )}
          {notesOf(lead) === "" ? null : (
            <span className="mt-0.5 text-xs text-muted-foreground">{notesOf(lead)}</span>
          )}
        </Figure>
      )}
      {rest.length === 0 ? null : (
        <ul
          className={cn(
            "flex min-w-0 flex-col divide-y",
            !beside && "@2xl/panel:flex-3 @2xl/panel:flex-row @2xl/panel:divide-y-0",
          )}
        >
          {rest.map((one) => (
            <li
              key={one.name}
              className={cn(
                "flex min-w-0 flex-col py-0.5",
                SPACE_HAIRLINE,
                !beside && "@2xl/panel:flex-1 @2xl/panel:border-s @2xl/panel:py-0 @2xl/panel:ps-3",
              )}
            >
              <Figure
                look={one}
                className={cn(
                  "-mx-2 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 px-2 py-1.5",
                  !beside &&
                    "@2xl/panel:mx-0 @2xl/panel:-my-1.5 @2xl/panel:flex-1 @2xl/panel:grid-cols-1 @2xl/panel:content-start @2xl/panel:gap-y-1",
                )}
              >
                <span className="min-w-0 text-sm text-muted-foreground wrap-break-word">
                  {titleOf(one)}
                </span>
                <span className={cn("text-end", !beside && "@2xl/panel:text-start")}>
                  {one.stopped ? (
                    <span className="text-xs text-muted-foreground">{one.text}</span>
                  ) : one.each.length === 0 ? (
                    <NoValue label={m(AVALON_SPACE_COPY.none)} />
                  ) : (
                    one.each.map((text) => (
                      <Amount
                        key={text}
                        text={text}
                        className={cn(
                          "block text-sm font-semibold",
                          !beside && "@2xl/panel:text-xl @2xl/panel:tracking-tight",
                          one.late ? "text-destructive" : "text-foreground",
                        )}
                      />
                    ))
                  )}
                </span>
                {notesOf(one) === "" ? null : (
                  <span className="text-xs text-muted-foreground">{notesOf(one)}</span>
                )}
              </Figure>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Chart(props: {
  readonly chart: AvalonBarsLook;
  /** Where the panel is one column it starts as its name alone. */
  readonly folds: boolean;
  readonly className: string;
}) {
  const { chart, folds } = props;
  const [open, setOpen] = useState(!folds);
  const on = useContext(PressContext);
  const isNarrowed =
    on !== undefined &&
    on.pressed !== null &&
    chart.plots.some(({ groups }) =>
      groups.some(({ bars }) => bars.some((bar) => bar.behind?.key === on.pressed)),
    );
  return (
    <div
      data-narrowed={isNarrowed || undefined}
      className={cn(
        "group/chart @container/chart flex min-w-0 flex-col gap-3 p-4 @md/panel:px-5",
        SPACE_HAIRLINE,
        props.className,
      )}
    >
      <h2 className="flex min-w-0 items-baseline gap-2 text-sm text-muted-foreground">
        {folds ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="-my-2 flex min-h-9 flex-1 items-center justify-between gap-2 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @3xl/panel:hidden"
          >
            {[chart.label, ...chart.notes].join(" · ")}
            <ChevronDownIcon
              className={cn(
                "size-4 shrink-0 transition-transform motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          </button>
        ) : null}
        <span className={cn("min-w-0 wrap-break-word", folds && "hidden @3xl/panel:inline")}>
          {chart.label}
        </span>
        {chart.notes.length === 0 ? null : (
          <span className={cn("text-xs", folds && "hidden @3xl/panel:inline")}>
            {chart.notes.join(" · ")}
          </span>
        )}
      </h2>
      <div className={cn("flex min-w-0 flex-col gap-4", !open && "hidden @3xl/panel:flex")}>
        {chart.plots.map((plot) => (
          <div key={plot.key} className="flex min-w-0 flex-col gap-2">
            {plot.label === null ? null : (
              <h3 className="text-xs text-muted-foreground">{plot.label}</h3>
            )}
            {plot.upright ? <Columns plot={plot} /> : <Rows plot={plot} />}
            {plot.series.length < 2 ? null : (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {plot.series.map((one, at) => (
                  <li key={one.name} className="flex items-center gap-1.5">
                    <span aria-hidden className={cn("size-2 rounded-xs", fillOf(plot, at))} />
                    {one.label}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One bar, or as many blocks as it counts while those are few. */
function Fill(props: {
  readonly bar: AvalonBarLook;
  readonly fill: string | undefined;
  readonly upright: boolean;
}) {
  const { bar, fill, upright } = props;
  if (bar.blocks === null || bar.blocks === 0)
    return (
      <span className={cn("block size-full", fill, upright ? "rounded-t-xs" : "rounded-e-xs")} />
    );
  return (
    <span className={cn("flex size-full gap-0.5", upright ? "flex-col-reverse" : "flex-row")}>
      {Array.from({ length: bar.blocks }, (_, at) => (
        <span key={at} className={cn("min-h-0 min-w-0 flex-1 rounded-xs", fill)} />
      ))}
    </span>
  );
}

/** Says in full what the bar is, to a pointer and to a screen reader. */
function Bar(props: {
  readonly bar: AvalonBarLook;
  readonly className: string;
  readonly children: React.ReactNode;
}) {
  const { behind, spoken } = props.bar;
  const on = useContext(PressContext);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          behind === null || on === undefined ? (
            <div className={props.className} />
          ) : (
            <button
              type="button"
              aria-pressed={on.pressed === behind.key}
              data-avalon-behind={behind.key}
              onClick={() => on.press(behind)}
              className={cn(
                "rounded-xs text-start hover:opacity-80 group-data-narrowed/chart:not-aria-pressed:opacity-40",
                FOCUS,
                props.className,
              )}
            />
          )
        }
      >
        <span className="sr-only">{spoken}</span>
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{spoken}</TooltipPopup>
    </Tooltip>
  );
}

const atLatest = (node: HTMLElement | null) => {
  if (node !== null) node.scrollLeft = node.scrollWidth;
};

/** Months or days side by side, over one line. Past what fits it scrolls, and opens on the latest. */
function Columns(props: { readonly plot: AvalonPlotLook }) {
  const { plot } = props;
  const { below, blocks, groups, series, step } = plot;
  const bars = groups.length * series.length;
  const said = (bar: AvalonBarLook) =>
    bar.share === 0
      ? "hidden"
      : bar.peak || bars <= 8
        ? undefined
        : bars <= 14
          ? "hidden @lg/chart:inline"
          : "hidden";
  return (
    <ul
      ref={atLatest}
      className="flex min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
    >
      {groups.map((group) => (
        <li
          key={group.key}
          className="flex flex-1 flex-col gap-1"
          style={{ minWidth: Math.max(NAME / step, group.bars.length * LEAST_BAR) }}
        >
          <div className={cn("flex justify-center pt-4", below > 0 && "pb-4")}>
            <div
              className={cn("relative flex w-full justify-center gap-0.5", step === 1 && "px-1")}
              style={{ height: blocks === null ? TALL : Math.min(TALL, blocks * BLOCK) }}
            >
              <span
                aria-hidden
                className="absolute inset-x-0 h-px bg-border"
                style={{ bottom: `${below * 100}%` }}
              />
              {group.bars.map((bar, at) => (
                <Bar key={bar.key} bar={bar} className="relative min-w-1 max-w-10 flex-1">
                  <span
                    aria-hidden
                    className={cn("absolute inset-x-0", bar.share < 0 && "rotate-180")}
                    style={{
                      bottom: `${(bar.share < 0 ? below + bar.share : below) * 100}%`,
                      // Too small to see is still something.
                      height: bar.share === 0 ? 0 : `max(2px, ${Math.abs(bar.share) * 100}%)`,
                    }}
                  >
                    <Fill bar={bar} fill={fillOf(plot, at)} upright />
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "absolute start-1/2 -translate-x-1/2 text-3xs whitespace-nowrap text-foreground/80 tabular-nums rtl:translate-x-1/2",
                      said(bar),
                    )}
                    style={
                      bar.share < 0
                        ? { top: `calc(${(1 - below - bar.share) * 100}% + 2px)` }
                        : { bottom: `calc(${(below + bar.share) * 100}% + 2px)` }
                    }
                  >
                    {bar.short}
                  </span>
                </Bar>
              ))}
            </div>
          </div>
          {/* Out of the flow, so it is centred on its bars and may reach over unnamed ones. */}
          <span aria-hidden className="relative h-4">
            {group.named ? (
              <span className="absolute start-1/2 -translate-x-1/2 text-2xs whitespace-nowrap text-muted-foreground rtl:translate-x-1/2">
                {group.label}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Choices, people or records: a row each, the largest first, so a long name is read whole. */
function Rows(props: { readonly plot: AvalonPlotLook }) {
  const gt = useGT();
  const { plot } = props;
  const [all, setAll] = useState(false);
  const shown = all || plot.groups.length <= ROWS + 1 ? plot.groups : plot.groups.slice(0, ROWS);
  const more = plot.groups.length - shown.length;
  return (
    <>
      <ul className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
        {shown.map((group) => (
          <li key={group.key} className="contents">
            <span aria-hidden dir="auto" className="text-xs text-foreground wrap-break-word">
              {group.label}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              {group.bars.map((bar, at) => (
                <Bar
                  key={bar.key}
                  bar={bar}
                  className="relative flex items-center gap-2 after:absolute after:inset-x-0 after:-inset-y-1"
                >
                  <span
                    aria-hidden
                    className={cn("h-3.5 min-w-0.5", bar.share < 0 && "opacity-50")}
                    style={{ width: `${Math.abs(bar.share) * 75}%` }}
                  >
                    <Fill bar={bar} fill={fillOf(plot, at)} upright={false} />
                  </span>
                  <span
                    aria-hidden
                    className="text-xs whitespace-nowrap text-foreground/80 tabular-nums"
                  >
                    {bar.text}
                  </span>
                </Bar>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {more === 0 ? null : (
        <Button size="xs" variant="ghost-muted" className="self-start" onClick={() => setAll(true)}>
          {gt`Show ${{ count: more }} more`}
        </Button>
      )}
    </>
  );
}

const intoSight = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

/** Over the lists of a pressed number: what they are narrowed to, and the way back to all of them. */
export function EngineBehindBar(props: { readonly what: string; readonly onClear: () => void }) {
  const gt = useGT();
  const { what } = props;
  return (
    <div
      ref={intoSight}
      // With room under it for the first of what it found.
      className="-mb-4 flex min-w-0 scroll-mb-56 flex-wrap items-center gap-2"
    >
      <Button
        size="sm"
        variant="secondary"
        className="h-auto max-w-full min-h-8 whitespace-normal text-start"
        aria-label={gt`Remove ${{ filter: what }}`}
        onClick={props.onClear}
      >
        <span className="min-w-0 wrap-break-word">{what}</span>
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}
