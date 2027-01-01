import { useMessages } from "gt-react";
import { AvalonWait } from "../AvalonWait";
import { AVALON_RETRY, avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon } from "lucide-react";
import type * as React from "react";
import type { ReactNode } from "react";

import { SettingsGroup } from "../../components/settings/SettingsGroup";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";

/**
 * Avalon's Settings pages, one anatomy for all of them (docs: plan-detail/web-settings-patterns.md).
 * The modal header carries the page's name, so a page starts with what it is for, then sections.
 */
export function AvalonSettingsPage(props: {
  /** What comes before the purpose: a section's own switch. */
  readonly top?: ReactNode;
  /** One sentence on what the page is for, from the person's side. */
  readonly purpose?: ReactNode;
  /** The page's one primary action, beside the purpose: "Add check-in". */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    // Every sentence here is marked text-pretty; capping those at 34em keeps a line near 75 characters.
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-4 sm:px-6 [&_.text-pretty]:max-w-[34em]">
      {props.top}
      {props.purpose === undefined && props.action === undefined ? null : (
        // On a narrow screen the action goes under the purpose, so it never squeezes the sentence.
        <div className="flex min-h-8 flex-col items-start gap-3 sm:flex-row sm:justify-between sm:gap-4">
          {props.purpose === undefined ? null : (
            <p className="text-pretty pt-1 text-sm text-muted-foreground">{props.purpose}</p>
          )}
          {props.action === undefined ? null : (
            <div className="ms-auto shrink-0">{props.action}</div>
          )}
        </div>
      )}
      {props.children}
    </div>
  );
}

/** A titled group of rows in one card. `plain` drops the card for a free block. */
export function AvalonSettingsSection(props: {
  readonly title?: string;
  readonly description?: ReactNode;
  /** One quiet action for the section, at the right of its title. */
  readonly action?: ReactNode;
  /** The last change's failure, said under the card until the next change. */
  readonly problem?: string | null;
  /** What the last change did, when the host says more than the rows show. */
  readonly said?: string | null;
  /** `useSearchableSetting(...).id`, so a settings search lands here. */
  readonly searchId?: string;
  readonly plain?: boolean;
  readonly children: ReactNode;
}) {
  const hasHeader =
    props.title !== undefined || props.description !== undefined || props.action !== undefined;
  return (
    <section
      id={props.searchId}
      tabIndex={props.searchId === undefined ? undefined : -1}
      aria-label={props.title}
      className="flex flex-col gap-2 outline-none"
    >
      {hasHeader ? (
        <div className="flex min-h-7 flex-wrap items-end justify-between gap-x-3 gap-y-2 px-1">
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
            {props.title === undefined ? null : (
              <h3 className="text-sm font-semibold text-foreground">{props.title}</h3>
            )}
            {props.description === undefined ? null : (
              <p className="text-pretty text-xs text-muted-foreground">{props.description}</p>
            )}
          </div>
          {props.action === undefined ? null : (
            <div className="ml-auto shrink-0">{props.action}</div>
          )}
        </div>
      ) : null}
      <SettingsGroup variant={props.plain === true ? "plain" : "grouped"}>
        {props.children}
      </SettingsGroup>
      {props.problem == null ? null : (
        <AvalonSettingsProblem>{props.problem}</AvalonSettingsProblem>
      )}
      {props.said == null ? null : (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          {props.said}
        </p>
      )}
    </section>
  );
}

/** Where a settings search lands on sections that take no `searchId` of their own. */
export function AvalonSettingsAnchor(props: {
  readonly searchId: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      id={props.searchId}
      tabIndex={-1}
      className="flex flex-col gap-5 outline-none empty:hidden"
    >
      {props.children}
    </div>
  );
}

/**
 * The one row, in one of four kinds: a value, a switch or choice, one action, or a way in (`onOpen`).
 * `control` holds one control: a second action gets its own row, page or dialog. `status` shows only
 * when something is not fine.
 */
export function AvalonSettingsRow(props: {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** A mark before the text: a 24px avatar, or a 16px icon centred in the same slot. */
  readonly leading?: ReactNode;
  readonly status?: ReactNode;
  readonly control?: ReactNode;
  readonly onOpen?: () => void;
  /** What a screen reader hears for the row's target, when the title alone isn't enough. */
  readonly openLabel?: string;
  /** Lets a long main text wrap instead of cutting it: a sentence, not a name. */
  readonly wrap?: boolean;
  /**
   * A wide control: it drops below the text when both don't fit, and the text breaks anywhere.
   * `"wide"` keeps the text at least 20rem wide first, for a sentence-long detail.
   */
  readonly stack?: boolean | "wide";
  /** `useSearchableSetting(...).id`, so a settings search lands on this row. */
  readonly searchId?: string;
  /** A right-click on the row: the row's own menu, where it has one. */
  readonly onContextMenu?: (event: React.MouseEvent<HTMLDivElement>) => void;
}) {
  const stack = props.stack === true || props.stack === "wide";
  // Beside a status or control the text keeps a readable width; at large text they drop below it.
  const beside = !stack && (props.status != null || props.control != null);
  const text =
    props.wrap === true ? "text-pretty" : stack ? "[overflow-wrap:anywhere]" : "truncate";
  return (
    <div
      data-slot="avalon-settings-row"
      id={props.searchId}
      onContextMenu={props.onContextMenu}
      tabIndex={props.searchId === undefined ? undefined : -1}
      // A found row rings inside the card, so the ring never covers the rows beside it.
      className={`relative flex min-h-11 items-center gap-3 px-4 py-2 outline-none first:rounded-t-xl last:rounded-b-xl has-[[data-avalon-row-open]:hover]:bg-accent/50 data-[avalon-setting-found]:ring-inset! data-[avalon-setting-found]:ring-offset-0!${stack || beside ? " flex-wrap" : ""}`}
    >
      {props.leading === undefined ? null : (
        <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
          {props.leading}
        </span>
      )}
      <div
        className={`flex ${beside ? "min-w-[min(100%,--spacing(24))]" : "min-w-0"} flex-1 flex-col gap-0.5${props.stack === "wide" ? " basis-80" : stack ? " basis-48" : ""}`}
      >
        {props.onOpen === undefined ? (
          <span className={`${text} text-sm font-medium text-foreground`}>{props.title}</span>
        ) : (
          <button
            type="button"
            data-avalon-row-open
            aria-label={props.openLabel}
            onClick={props.onOpen}
            className={`${text} text-start text-sm font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring`}
          >
            {props.title}
          </button>
        )}
        {props.detail === undefined || props.detail === null ? null : (
          <span className={`${text} text-xs text-muted-foreground`}>{props.detail}</span>
        )}
      </div>
      {props.status === undefined || props.status === null ? null : (
        <span className="ms-auto shrink-0">{props.status}</span>
      )}
      {props.control === undefined || props.control === null ? null : (
        <div
          className={`relative z-10 flex max-w-full shrink-0 items-center gap-2${props.status == null ? " ms-auto" : ""}${stack ? " flex-wrap justify-end" : ""}`}
        >
          {props.control}
        </div>
      )}
      {props.onOpen === undefined ? null : (
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
    </div>
  );
}

/**
 * A row's state. `attention` and `error` are badges; `quiet` (Off, Paused) is plain text. A fine
 * row passes no status at all, except where being fine is what the row is there to say: `ok`.
 */
export function AvalonSettingsStatus(props: {
  readonly tone: "ok" | "attention" | "error" | "quiet";
  readonly children: ReactNode;
}) {
  return props.tone === "ok" ? (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-success" />
      {props.children}
    </span>
  ) : props.tone === "quiet" ? (
    <span className="text-xs text-muted-foreground">{props.children}</span>
  ) : (
    <Badge variant={props.tone === "error" ? "error" : "warning"}>{props.children}</Badge>
  );
}

/** Inside a section's card when it has nothing: one sentence, then the way to add the first. */
export function AvalonSettingsEmpty(props: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-pretty text-sm text-muted-foreground">{props.children}</p>
      {props.action === undefined ? null : <div className="shrink-0">{props.action}</div>}
    </div>
  );
}

/** Rows' shape while the first answer comes, so nothing jumps when it does. */
export function AvalonSettingsLoading(props: { readonly rows?: number }) {
  return (
    <AvalonWait aria-busy role="status" aria-label={AVALON_SETTINGS_COPY.loading}>
      {Array.from({ length: props.rows ?? 3 }, (_, index) => (
        <div key={index} className="flex min-h-11 items-center gap-3 px-4 py-2">
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
        </div>
      ))}
    </AvalonWait>
  );
}

/**
 * The first read failed: what couldn't load, why, and Try again where it can help. `what` with the read's `cause` has
 * its reason added here; `children` is a whole sentence its caller made.
 */
export function AvalonSettingsLoadFailed(
  props: { readonly onRetry: () => void } & (
    | { readonly children: ReactNode }
    | { readonly what: string; readonly cause: unknown }
  ),
) {
  const m = useMessages();
  const failure =
    "what" in props
      ? avalonFailure(props.cause, `${props.what.replace(/\.$/, "")}.`, undefined, m)
      : null;
  return (
    <AvalonSettingsEmpty
      action={
        failure?.retry === false ? undefined : (
          <Button size="xs" variant="outline" onClick={props.onRetry}>
            {m(AVALON_RETRY)}
          </Button>
        )
      }
    >
      <span role="alert">{"what" in props ? failure?.text : props.children}</span>
    </AvalonSettingsEmpty>
  );
}

/**
 * The last line of a long list's card: the first rows show, and this shows the rest. Lists stay
 * short to open; a person who wants all of them asks once.
 */
export function AvalonSettingsShowAll(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onShow: () => void;
}) {
  return (
    <div className="flex min-h-10 items-center px-2 py-1">
      <Button size="xs" variant="ghost" disabled={props.disabled === true} onClick={props.onShow}>
        {props.label}
      </Button>
    </div>
  );
}

/**
 * Several read-mostly values that one form edits, read at a glance: label, then value, one line
 * each, wrapping long values. The section's own action opens the form, so there is one way in,
 * not one per line. `attention` marks only a line missing something the reader needs.
 */
export function AvalonSettingsFacts(props: {
  readonly facts: ReadonlyArray<{
    readonly label: string;
    readonly value: ReactNode;
    readonly attention?: ReactNode;
  }>;
}) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(8rem,auto)_1fr] sm:gap-y-2">
      {props.facts.map((fact) => (
        <div key={fact.label} className="contents">
          <dt className="pt-1 text-xs text-muted-foreground sm:pt-0 sm:text-sm">{fact.label}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
            <span className="min-w-0 whitespace-pre-line break-words">{fact.value}</span>
            {fact.attention === undefined || fact.attention === null ? null : (
              <AvalonSettingsStatus tone="attention">{fact.attention}</AvalonSettingsStatus>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Lines stacked in a row's detail, each on its own line; a null line is left out. */
export function AvalonSettingsLines(props: { readonly lines: ReadonlyArray<string | null> }) {
  return (
    <>
      {props.lines.flatMap((line) =>
        line === null
          ? []
          : [
              <span key={line} className="block">
                {line}
              </span>,
            ],
      )}
    </>
  );
}

/** A change that didn't go through, in one line under where it was made. */
function AvalonSettingsProblem(props: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="px-1 text-xs text-destructive-foreground">
      {props.children}
    </p>
  );
}

/**
 * Finished or quiet rows folded into one counted row that opens in place and closes from the same
 * row, or from `hideLabel` under what it opened: "Paused · 6".
 */
export function AvalonSettingsFold(props: {
  readonly title: string;
  readonly count: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly hideLabel: string;
  readonly children: ReactNode;
}) {
  const Chevron = props.open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <AvalonSettingsSection>
      <button
        type="button"
        aria-expanded={props.open}
        onClick={() => props.onOpenChange(!props.open)}
        className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <span className="text-foreground">
          {props.title}
          <span className="text-muted-foreground">{` · ${props.count}`}</span>
        </span>
        <Chevron aria-hidden className="ms-auto size-4 shrink-0 text-muted-foreground" />
      </button>
      {props.open ? (
        <>
          {props.children}
          <AvalonSettingsShowAll label={props.hideLabel} onShow={() => props.onOpenChange(false)} />
        </>
      ) : null}
    </AvalonSettingsSection>
  );
}

/** The honest last line of a list that is the whole page: how many, and that nothing is cut off. */
export function AvalonSettingsEnd(props: { readonly children: ReactNode }) {
  return <p className="px-1 text-xs text-muted-foreground">{props.children}</p>;
}
