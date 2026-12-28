import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { SPACE_HAIRLINE, SPACE_RAISED } from "./surfaces";
import { Amount, NoValue } from "./values";

/** One number: its title, the number, and a scope note. */
export function FigureTile(props: {
  readonly id: string;
  readonly title: string;
  readonly none: string;
  /** Null draws the rule that says there is no value. */
  readonly numbers: ReadonlyArray<string> | null;
  readonly note?: string | undefined;
  readonly compact?: boolean | undefined;
  readonly late?: boolean | undefined;
}) {
  return (
    <div
      className={cn(
        "group/figure relative flex min-w-0 flex-col px-4 py-2",
        props.compact &&
          "max-sm:min-h-11 max-sm:flex-col-reverse max-sm:justify-end max-sm:p-0 max-sm:[&>div]:min-h-0",
      )}
      data-avalon-block={props.id}
      data-avalon-layout="figure"
    >
      <div className="flex min-h-7 items-center gap-2">
        <h2
          className={cn(
            "min-w-0 flex-1 text-xs font-medium text-muted-foreground",
            props.compact ? "wrap-anywhere max-sm:wrap-break-word" : "wrap-anywhere",
          )}
        >
          {props.title}
        </h2>
      </div>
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
              props.late ? "text-destructive" : "text-foreground",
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
    </div>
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
