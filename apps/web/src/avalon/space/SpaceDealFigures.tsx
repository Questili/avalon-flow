import {
  AVALON_DEAL_NUMBERS,
  AVALON_DEALS,
  avalonDealConcernRows,
  avalonDealFigures,
  avalonDealMonthRows,
  avalonDealPeopleRows,
  avalonDealsHeader,
  avalonDealsNotRead,
  avalonDealsRaised,
  avalonDealsRaisedInput,
  avalonDealWeekGroups,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type {
  AvalonDealNumbers,
  AvalonDealsInput,
  AvalonRecordKey,
  AvalonSpaceSlot,
  AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { AvalonDealRowButton } from "../AvalonDealRow";
import { avalonSpaceOwnerOf, avalonSpaceOwnerParam } from "../avalonPlaces";
import {
  AvalonLoadFailed,
  AvalonWorkNotice,
  AvalonWorkRowSkeletons,
  AvalonWorkSection,
} from "../AvalonWorkParts";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonDeals } from "../useAvalonDeals";
import { useAvalonRates } from "../useAvalonMoney";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkDirectory } from "../useAvalonWork";
import { BlockHeader } from "./BlockHeader";
import { reads, type Kit } from "./kit";
import { ProspectSearch } from "./ProspectSearch";
import { openDeal } from "./SpaceDeal";
import { SpaceNote, SpaceRowSkeletons, SpaceSurface } from "./surfaces";

/**
 * Deals' figures and concerns, read once for both slots through Deals' own read: only the figures,
 * every one narrowed to whose deals the reader picked, so nothing is counted a second way.
 */
function useDealFigures(kit: Kit) {
  const input: AvalonDealsInput = {
    orgId: kit.target.orgId,
    state: "open",
    figuresOnly: true,
    ...(kit.owner === null ? {} : { owner: kit.owner }),
  };
  return { input, ...useAvalonDeals(kit.target, input) };
}

/** Who a principal is to this reader: Me, their name, or Someone for one no longer listed. */
function whoName(kit: Kit, owner: AvalonWorkPrincipal) {
  const id = avalonSpaceOwnerParam(owner);
  if (id === kit.view.me) return kit.m(AVALON_SPACE_COPY.me);
  return kit.view.people.find((one) => one.id === id)?.name ?? kit.m(AVALON_SPACE_COPY.someone);
}

/**
 * Looked after by: whose deals the page shows, for now only. Every deals part on it narrows with
 * the choice (the pipeline, the figures, What we hear, Won and lost), and Clear shows everyone's.
 */
export function SpaceDealFilters(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  const { kit } = props;
  if (!reads(kit, "deals")) return null;
  const me = avalonSpaceOwnerOf(kit.view.me);
  const current = kit.owner === null ? "everyone" : avalonSpaceOwnerParam(kit.owner);
  const label = kit.owner === null ? kit.m(AVALON_SPACE_COPY.everyone) : whoName(kit, kit.owner);
  const others = kit.view.people.filter((one) => one.id !== kit.view.me);
  const lookedAfterBy = kit.m(AVALON_SPACE_COPY.lookedAfterBy);
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-2" data-avalon-block={props.block.id}>
      <span className="text-sm text-muted-foreground">{lookedAfterBy}</span>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="sm"
              variant={kit.owner === null ? "outline" : "secondary"}
              aria-label={`${lookedAfterBy}: ${label}`}
            />
          }
        >
          <span className="max-w-48 truncate">{label}</span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuRadioGroup
            value={current}
            onValueChange={(value: string) =>
              kit.narrowTo(value === "everyone" ? null : avalonSpaceOwnerOf(value))
            }
          >
            <MenuRadioItem value="everyone" closeOnClick>
              {kit.m(AVALON_SPACE_COPY.everyone)}
            </MenuRadioItem>
            {me === null ? null : (
              <MenuRadioItem value={avalonSpaceOwnerParam(me)} closeOnClick>
                {kit.m(AVALON_SPACE_COPY.me)}
              </MenuRadioItem>
            )}
            {others.length === 0 ? null : (
              <MenuGroup>
                <MenuGroupLabel>{kit.m(AVALON_SPACE_COPY.someoneElse)}</MenuGroupLabel>
                {others.map((one) => (
                  <MenuRadioItem key={one.id} value={one.id} closeOnClick>
                    {one.name}
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            )}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
      {kit.owner === null ? null : (
        <Button size="sm" variant="ghost" onClick={() => kit.narrowTo(null)}>
          <XIcon />
          {kit.m(AVALON_SPACE_COPY.clear)}
        </Button>
      )}
      <ProspectSearch kit={kit} />
    </div>
  );
}

/** A slot's frame while it loads, fails, or has nothing for the reader's choice. */
function SlotState(props: {
  readonly block: AvalonSpaceSlot;
  readonly kit: Kit;
  readonly read: ReturnType<typeof useDealFigures>;
  readonly failed: string;
}) {
  const { block, kit, read } = props;
  if (read.state._tag === "loading")
    return (
      <section className="flex flex-col gap-3" data-avalon-block={block.id} aria-busy>
        <BlockHeader block={block} kit={kit} />
        <SpaceRowSkeletons rows={2} />
      </section>
    );
  if (read.state._tag === "failed" && avalonDealsNotRead(read.state) === null)
    return (
      <section className="flex flex-col gap-3" data-avalon-block={block.id}>
        <BlockHeader block={block} kit={kit} />
        <AvalonLoadFailed what={props.failed} cause={read.state.cause} onRetry={read.refresh} />
      </section>
    );
  return null;
}

/**
 * Deals' figures, as Deals counts them: won this month and this week up top, then this week's
 * deals, each person's (only their own for a teammate) and the owner level's month, folded. Nothing
 * while the reader sees no deal; a narrowed page with none says how to see everyone's again.
 */
export function SpaceDealFigures(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  // Deals off, or a reader who sees no deals: nothing deal-shaped, and no read is sent.
  return reads(props.kit, "deals") ? <DealFigures {...props} /> : null;
}

function DealFigures(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  const { block, kit } = props;
  const read = useDealFigures(kit);
  const ownerLevel = useAvalonOwnerLevel(kit.target.environmentId);
  const rates = useAvalonRates(kit.target, ownerLevel);
  const directory = useAvalonWorkDirectory(kit.target, true);
  if (read.state._tag !== "ready")
    return (
      <SlotState
        block={block}
        kit={kit}
        read={read}
        failed={kit.m(AVALON_SPACE_COPY.figuresFailed)}
      />
    );
  const numbers = read.state.value.numbers;
  if (numbers === undefined)
    return kit.owner === null ? null : (
      <section className="flex flex-col gap-3" data-avalon-block={block.id}>
        <BlockHeader block={block} kit={kit} />
        <SpaceNote>{kit.m(AVALON_SPACE_COPY.narrowedNothing)}</SpaceNote>
      </section>
    );
  const figures = avalonDealFigures(numbers);
  const estimate = avalonDealsHeader(read.state.value.open, rates).estimate;
  return (
    <section className="flex flex-col gap-3" data-avalon-block={block.id}>
      <BlockHeader block={block} kit={kit} />
      <SpaceSurface className="flex flex-col">
        <div className="flex flex-wrap gap-x-10 gap-y-3 px-4 py-3.5 sm:px-5">
          {figures === null ? null : (
            <Figure
              label={figures.won.label}
              lines={figures.won.values}
              under={figures.won.count}
            />
          )}
          {figures?.week == null ? null : (
            <Figure label={AVALON_DEAL_NUMBERS.thisWeek} lines={[figures.week]} small />
          )}
          {estimate === null ? null : (
            <Figure label={AVALON_DEALS.open} lines={[AVALON_DEALS.estimate(estimate)]} small />
          )}
        </div>
        <DealNumbers
          numbers={numbers}
          names={directory.names}
          narrowed={kit.owner}
          onNarrow={kit.narrowTo}
        />
      </SpaceSurface>
    </section>
  );
}

function Figure(props: {
  readonly label: string;
  readonly lines: ReadonlyArray<string>;
  readonly under?: string;
  readonly small?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col" aria-label={`${props.label}: ${props.lines.join(", ")}`}>
      <span className="text-sm font-medium text-muted-foreground">{props.label}</span>
      {props.lines.map((line) => (
        <span
          key={line}
          className={cn(
            "font-semibold tracking-tight text-foreground tabular-nums",
            props.small === true ? "text-base leading-8" : "text-xl leading-tight sm:text-2xl",
          )}
        >
          {line}
        </span>
      ))}
      {props.under === undefined ? null : (
        <span className="text-xs text-muted-foreground">{props.under}</span>
      )}
    </div>
  );
}

/**
 * The figures' folded sections: this week in deals, each person's, and the owner level's month. A
 * person's open value narrows the page to their deals, as it narrowed Deals' list.
 */
function DealNumbers(props: {
  readonly numbers: AvalonDealNumbers;
  readonly names: AvalonWorkDirectory["names"];
  readonly narrowed: AvalonWorkPrincipal | null;
  readonly onNarrow: (owner: AvalonWorkPrincipal) => void;
}) {
  const figures = avalonDealFigures(props.numbers);
  const groups = avalonDealWeekGroups(props.numbers, props.names);
  const people = avalonDealPeopleRows(props.numbers, props.names);
  const month = avalonDealMonthRows(props.numbers);
  if (groups.length === 0 && people.length === 0 && month.rows.length <= 1) return null;
  return (
    <div className="flex flex-col gap-1 border-t border-border/70 px-2 py-2 dark:border-foreground/[0.08]">
      {groups.length === 0 ? null : (
        <AvalonWorkSection
          title={AVALON_DEAL_NUMBERS.thisWeekInDeals}
          fold={{ summary: figures?.week ?? null }}
        >
          <p className="px-2 text-xs text-muted-foreground">
            {AVALON_DEAL_NUMBERS.since(props.numbers.weekStart)}
          </p>
          {groups.map((group) => (
            <section key={group.id} aria-label={group.title} className="px-2">
              <h4 className="text-xs font-medium text-muted-foreground">{group.title}</h4>
              <ul className="flex flex-col">
                {group.rows.map((row) => (
                  <li key={row.key} className="flex items-baseline gap-3 py-0.5 text-sm">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-foreground">{row.title}</span>
                      {row.line === null ? null : (
                        <span className="truncate text-xs text-muted-foreground">{row.line}</span>
                      )}
                    </span>
                    {row.value === null ? null : <span className="tabular-nums">{row.value}</span>}
                  </li>
                ))}
              </ul>
              {group.more === 0 ? null : (
                <p className="text-xs text-muted-foreground">
                  {AVALON_DEAL_NUMBERS.more(group.more)}
                </p>
              )}
            </section>
          ))}
        </AvalonWorkSection>
      )}
      {people.length === 0 ? null : (
        <AvalonWorkSection
          // Only the owner level is sent the rate, and everyone's rows with it.
          title={
            props.numbers.winRate === undefined
              ? AVALON_DEAL_NUMBERS.yours
              : AVALON_DEAL_NUMBERS.byPerson
          }
          fold={{ summary: null }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="px-2 py-1 text-start font-medium">{AVALON_DEAL_NUMBERS.person}</th>
                  <th className="px-2 py-1 text-end font-medium">
                    {AVALON_DEAL_NUMBERS.openValue}
                  </th>
                  <th className="px-2 py-1 text-end font-medium">
                    {AVALON_DEAL_NUMBERS.wonThisMonth}
                  </th>
                  <th className="px-2 py-1 text-end font-medium">
                    {AVALON_DEAL_NUMBERS.lateFollowUps}
                  </th>
                </tr>
              </thead>
              <tbody>
                {people.map((row) => {
                  const already =
                    props.narrowed !== null &&
                    avalonSpaceOwnerParam(props.narrowed) === avalonSpaceOwnerParam(row.owner);
                  return (
                    <tr key={row.id}>
                      <td className="px-2 py-1 text-foreground">{row.name}</td>
                      <td className="px-2 py-1 text-end tabular-nums">
                        {row.openCount === 0 || already ? (
                          row.open.join(" · ")
                        ) : (
                          <Button
                            variant="link"
                            size="xs"
                            aria-label={AVALON_DEAL_NUMBERS.openDeals(row.name)}
                            onClick={() => props.onNarrow(row.owner)}
                          >
                            {row.open.join(" · ")}
                          </Button>
                        )}
                      </td>
                      <td className="px-2 py-1 text-end tabular-nums">{row.won.join(" · ")}</td>
                      <td className="px-2 py-1 text-end tabular-nums">{row.late}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </AvalonWorkSection>
      )}
      {month.rows.length <= 1 ? null : (
        <AvalonWorkSection title={AVALON_DEAL_NUMBERS.month} fold={{ summary: null }}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 px-2 text-sm">
            {month.rows.map((row) => (
              <div key={row.label} className="contents">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="text-end tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
          {month.sources.length === 0 ? null : (
            <>
              <h4 className="px-2 pt-2 text-xs font-medium text-muted-foreground">
                {AVALON_DEAL_NUMBERS.sources}
              </h4>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 px-2 text-sm">
                {month.sources.map((row) => (
                  <div key={row.label} className="contents">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="text-end tabular-nums">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </AvalonWorkSection>
      )}
    </div>
  );
}

/**
 * What we hear: the concerns raised on the deals the reader sees (narrowed as the page is), how
 * many deals raised each and how they stand. One opens the deals that raised it; nothing shows
 * until one is raised.
 */
export function SpaceDealConcerns(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  // Deals off, or a reader who sees no deals: nothing deal-shaped, and no read is sent.
  return reads(props.kit, "deals") ? <DealConcerns {...props} /> : null;
}

function DealConcerns(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  const { block, kit } = props;
  const read = useDealFigures(kit);
  const [concern, setConcern] = useState<string | null>(null);
  if (read.state._tag !== "ready")
    return (
      <SlotState
        block={block}
        kit={kit}
        read={read}
        failed={kit.m(AVALON_SPACE_COPY.concernsFailed)}
      />
    );
  const rows = avalonDealConcernRows(read.state.value.concerns);
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" data-avalon-block={block.id}>
      <BlockHeader block={block} kit={kit} count={rows.length} />
      <SpaceSurface className="flex flex-col px-2 py-2">
        <ul className="flex flex-col">
          {rows.map((row) => (
            <li key={row.label}>
              <button
                type="button"
                aria-label={`${AVALON_DEALS.openConcern(row.label)}: ${row.deals}, ${row.stands}`}
                onClick={() => setConcern(row.label)}
                className="flex w-full flex-wrap items-baseline gap-x-3 rounded-md px-2 py-1.5 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
              >
                <span className="min-w-0 flex-1 text-foreground">{row.label}</span>
                <span className="tabular-nums">{row.deals}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{row.stands}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="px-2 pt-1 text-xs text-muted-foreground">{AVALON_DEALS.whatWeHearHint}</p>
      </SpaceSurface>
      {concern === null ? null : (
        <ConcernDealsDialog
          kit={kit}
          label={concern}
          input={avalonDealsRaisedInput(read.input, concern)}
          onOpen={(key) => {
            setConcern(null);
            openDeal(kit, key);
          }}
          onClose={() => setConcern(null)}
        />
      )}
    </section>
  );
}

/** The deals one concern was raised on, as the reader sees them; one opens its page. */
function ConcernDealsDialog(props: {
  readonly kit: Kit;
  readonly label: string;
  readonly input: AvalonDealsInput;
  readonly onOpen: (key: AvalonRecordKey) => void;
  readonly onClose: () => void;
}) {
  const { state, refresh } = useAvalonDeals(props.kit.target, props.input);
  const directory = useAvalonWorkDirectory(props.kit.target, true);
  const now = new Date(useNowMinuteMs());
  const notRead =
    state._tag === "ready" || state._tag === "loading" ? null : avalonDealsNotRead(state);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{props.label}</DialogTitle>
          <DialogDescription>{AVALON_DEALS.raisedBy}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {state._tag === "ready" ? (
            <ul className="-mx-2 flex flex-col">
              {avalonDealsRaised(state.value.stages, state.value.deals, directory.names, now).map(
                (row) => (
                  <li key={row.key}>
                    <AvalonDealRowButton
                      row={row}
                      pill={row.pill}
                      selected={false}
                      onOpen={() => props.onOpen(row.key)}
                    />
                  </li>
                ),
              )}
              {state.value.more === 0 ? null : (
                <li className="px-2 py-1 text-xs text-muted-foreground">
                  {AVALON_DEALS.more(state.value.more)}
                </li>
              )}
            </ul>
          ) : state._tag === "loading" ? (
            <div role="status" aria-busy aria-label={AVALON_DEALS.openConcern(props.label)}>
              <AvalonWorkRowSkeletons />
            </div>
          ) : notRead !== null || state._tag !== "failed" ? (
            <AvalonWorkNotice {...(notRead ?? AVALON_DEALS.refused)} />
          ) : (
            <AvalonLoadFailed
              what={AVALON_DEALS.loadFailed}
              cause={state.cause}
              onRetry={refresh}
            />
          )}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {AVALON_DEALS.close}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
