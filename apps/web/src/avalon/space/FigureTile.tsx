import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { SPACE_HAIRLINE, SPACE_RAISED, SpaceSurface } from "./surfaces";
import { Amount, NoValue, ToneDot } from "./values";

type Tone = { readonly light: string; readonly dark: string } | null;

/** One share of a figure: its name, how much of the bar it takes, and how it reads. */
export interface FigurePart {
  readonly key: string;
  readonly label: string;
  readonly tone: Tone;
  readonly share: number;
  readonly text: string;
  readonly quiet: boolean;
  /** This reader can't see its values: a rule, never a zero. */
  readonly hidden?: boolean;
}

/** One number: its title, the number, a scope note, and each part's share as a bar and a line. */
export function FigureTile(props: {
  readonly id: string;
  readonly title: string;
  readonly none: string;
  /** Null draws the rule that says there is no value. */
  readonly numbers: ReadonlyArray<string> | null;
  readonly note?: string | undefined;
  readonly parts?: ReadonlyArray<FigurePart>;
  readonly framed?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly selected?: boolean;
  readonly late?: boolean | undefined;
  readonly menu?: ReactNode;
  readonly onSelect?: (() => void) | undefined;
  /** In place of the number, where it can't be read. */
  readonly unread?: ReactNode;
}) {
  const framed = props.framed !== false;
  const selected = props.selected === true;
  const Frame = framed ? SpaceSurface : "div";
  const frame = cn(
    "group/figure relative flex min-w-0 flex-col px-4 py-2",
    framed && "h-full",
    props.compact &&
      "max-sm:min-h-11 max-sm:flex-col-reverse max-sm:justify-end max-sm:p-0 max-sm:[&>div]:min-h-0",
    selected && "bg-primary/5",
  );
  const head = (
    <div className="flex min-h-7 items-center gap-2">
      <h2
        className={cn(
          "min-w-0 flex-1 text-xs font-medium",
          props.compact ? "wrap-anywhere max-sm:wrap-break-word" : "wrap-anywhere",
          selected ? "text-primary dark:text-info-foreground" : "text-muted-foreground",
        )}
      >
        {props.title}
      </h2>
      {props.menu}
    </div>
  );
  if (props.unread !== undefined)
    return (
      <Frame className={frame} data-avalon-block={props.id} data-avalon-unread>
        {head}
        <p className="mt-1 text-sm text-muted-foreground">{props.unread}</p>
      </Frame>
    );
  const parts = props.parts ?? [];
  return (
    <Frame className={frame} data-avalon-block={props.id} data-avalon-layout="figure">
      {head}
      {props.onSelect === undefined ? null : (
        <button
          type="button"
          aria-label={props.title}
          aria-pressed={selected}
          className="absolute inset-0 cursor-pointer rounded-sm hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={props.onSelect}
        />
      )}
      <div className="flex min-h-7 flex-col justify-center">
        {props.numbers === null ? (
          <span className="flex h-5 items-center sm:h-7">
            <NoValue label={props.none} large />
          </span>
        ) : null}
        {props.numbers?.map((text) => (
          <Amount
            key={text}
            text={text}
            large
            className={cn(
              "text-xl leading-tight font-semibold tracking-tight tabular-nums sm:text-2xl",
              props.compact && "max-sm:text-base max-sm:whitespace-nowrap",
              props.late
                ? "text-destructive"
                : selected
                  ? "text-primary dark:text-info-foreground"
                  : "text-foreground",
            )}
          />
        ))}
      </div>
      {props.note === undefined ? null : (
        <p
          className={cn(
            "mt-0.5 text-xs text-muted-foreground",
            // The tile is upside down on a phone: first is under the title.
            props.compact && "max-sm:order-first max-sm:mt-0",
          )}
        >
          {props.note}
        </p>
      )}
      {parts.length === 0 ? null : (
        <div className="mt-3 flex flex-col gap-2.5">
          {parts.some((part) => part.share > 0) ? (
            <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
              {parts.map((part) =>
                part.share <= 0 ? null : (
                  <span
                    key={part.key}
                    className={cn(
                      "h-full",
                      part.tone === null
                        ? "bg-muted-foreground/45"
                        : "bg-(--tone) dark:bg-(--tone-dark)",
                    )}
                    style={
                      {
                        flexGrow: part.share,
                        ...(part.tone === null
                          ? {}
                          : { "--tone": part.tone.light, "--tone-dark": part.tone.dark }),
                      } as React.CSSProperties
                    }
                  />
                ),
              )}
            </div>
          ) : null}
          <dl className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {parts.map((part) => (
              <div key={part.key} className="flex min-w-0 items-center gap-1.5">
                <ToneDot tone={part.tone} />
                <dt className="min-w-0 truncate text-muted-foreground">{part.label}</dt>
                <dd className={cn("shrink-0", !part.quiet && "font-semibold text-foreground")}>
                  {part.hidden === true ? (
                    <NoValue label={props.none} />
                  ) : (
                    <Amount quiet={part.quiet} text={part.text} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Frame>
  );
}

/**
 * Figures side by side as one strip, divided by hairlines, so the page's numbers read together as
 * its first stop. One with a breakdown takes the room; plain ones (`chips`) scroll on a phone.
 */
export function FigureStrip(props: {
  readonly chips: boolean;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly broken: boolean;
    readonly tile: ReactNode;
  }>;
}) {
  const { chips } = props;
  return (
    <div
      className={cn(
        "@container/figures overflow-hidden rounded-xl",
        SPACE_RAISED,
        chips &&
          "max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent dark:max-sm:bg-transparent max-sm:shadow-none",
      )}
    >
      {/* Tiles wrap as the width allows; each draws its top and start hairline, and the outer
          ones are pulled under the frame's edge. */}
      <div
        className={cn(
          "-ms-px -mt-px flex flex-wrap",
          // Four or six stand in even rows, never with a stretched one left over.
          props.items.length === 4 && "sm:grid sm:grid-cols-2 sm:@2xl/figures:grid-cols-4",
          props.items.length === 6 && "sm:grid sm:grid-cols-2 sm:@xl/figures:grid-cols-3",
          chips && "max-sm:m-0 max-sm:flex-nowrap max-sm:gap-3",
        )}
      >
        {props.items.map((item) => (
          <div
            key={item.id}
            className={cn(
              "min-w-0 border-s border-t",
              SPACE_HAIRLINE,
              chips && "max-sm:min-w-min max-sm:grow max-sm:basis-auto max-sm:border-0",
              item.broken ? "grow-4 basis-88" : "grow basis-40",
            )}
          >
            {item.tile}
          </div>
        ))}
      </div>
    </div>
  );
}
