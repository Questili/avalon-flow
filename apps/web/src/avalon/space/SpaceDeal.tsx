import { AvalonRecordFields } from "./RecordFields";
import { avalonDealRow } from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonWorkDraft, AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type {
  AvalonDealsInput,
  AvalonRecordKey,
  AvalonSpaceBody,
  AvalonSpaceSlot,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, TrendingUpIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { avalonClient } from "../avalonClient";
import { AvalonDealRowButton } from "../AvalonDealRow";
import { AvalonLazy } from "../AvalonLazy";
import { AvalonLoadingLine } from "../AvalonPageLine";
import {
  AvalonDealNewDialog,
  AvalonDealPage,
  AvalonProjectDialog,
  AvalonWorkNewDialog,
} from "../avalonPlacePanels";
import { AVALON_SPACE_DEAL_PAGE, avalonRecordPlace } from "../avalonPlaces";
import { toastAvalonUndo } from "../avalonUndoToast";
import { AvalonLoadFailed, AvalonWorkRowSkeletons } from "../AvalonWorkParts";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonDeals, useAvalonDealSend } from "../useAvalonDeals";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import {
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "../useAvalonWork";
import { BlockHeader } from "./BlockHeader";
import { reads, type Kit } from "./kit";
import { useSpaceAdd } from "./SpaceAdds";

/** The page that draws a whole deal (`slot: "deal"`), where a deal opens in the space. */
export const dealPageOf = (body: AvalonSpaceBody) =>
  body.pages.find(
    (page) =>
      page.param === "key" &&
      page.blocks.some((block) => block.type === "slot" && block.slot === "deal"),
  )?.id ?? null;

/** A deal opens on the layout's own deal page, or on the one the space draws for any layout. */
export const openDeal = (kit: Kit, key: AvalonRecordKey) =>
  kit.open(dealPageOf(kit.view.body) ?? AVALON_SPACE_DEAL_PAGE, key);

type Adding =
  | { readonly type: "task"; readonly draft: AvalonWorkDraft }
  | { readonly type: "project"; readonly party: AvalonWorkRef }
  | null;

/** Opens a record where it lives, as a message link or a search hit does. */
function useOpenElsewhere(target: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (kind: "task" | "client" | "project", key: AvalonRecordKey) =>
    void navigate({
      ...avalonRecordPlace({ kind, key }),
      state: { avalonRecordPushed: kind === "client" || kind === "project" },
      params: { environmentId: target.environmentId, orgId: target.orgId },
    });
}

/**
 * A deal's page in a space: the whole deal as Deals draws it, its stage and moves, Won and Lost,
 * value, history, people, notes, files and tasks. Every change goes through Deals' own calls,
 * so who may change what is exactly as there.
 */
export function SpaceDeal(props: { readonly kit: Kit; readonly dealKey: AvalonRecordKey }) {
  const { target } = props.kit;
  const elsewhere = useOpenElsewhere(target);
  const directory = useAvalonWorkDirectory(target, true);
  const ownerLevel = useAvalonOwnerLevel(target.environmentId);
  const canAddTask = useAtomValue(avalonClient.workCreate.permissionAtom(target.environmentId));
  const canAddProject = useAtomValue(
    avalonClient.workProjectCreate.permissionAtom(target.environmentId),
  );
  const [adding, setAdding] = useState<Adding>(null);
  const choices = useAvalonWorkChoices(target, adding !== null, adding?.type === "task");
  const send = useAvalonDealSend(target);
  const { m } = props.kit;
  return (
    <>
      <AvalonLazy fallback={<AvalonWorkRowSkeletons />}>
        <AvalonDealPage
          key={props.dealKey}
          {...target}
          dealKey={props.dealKey}
          frame="pane"
          fields={
            <AvalonRecordFields
              target={target}
              list="deals"
              record={props.dealKey}
              current={props.kit}
            />
          }
          directory={directory}
          onOpenTask={(key) => elsewhere("task", key)}
          onOpenClient={(key) => elsewhere("client", key)}
          onStartProject={
            canAddProject && ownerLevel ? (party) => setAdding({ type: "project", party }) : null
          }
          onAddTask={canAddTask ? (draft) => setAdding({ type: "task", draft }) : null}
          // Won or Lost takes the deal off the open list; the toast's Undo reopens it as Deals does.
          onMoved={(deal, to) => {
            if (to._tag !== "won" && to._tag !== "lost") return;
            toastAvalonUndo({
              title: `${m(to._tag === "won" ? AVALON_SPACE_COPY.markedWon : AVALON_SPACE_COPY.markedLost)}: ${deal.title}`,
              timeout: AVALON_UNDO_MS,
              undone: m(AVALON_SPACE_COPY.reopened),
              undo: async () => {
                const out = await send.move(deal, { _tag: "reopen" });
                return out.ok ? null : out.problem;
              },
            });
          }}
          onClose={() => props.kit.close?.()}
        />
      </AvalonLazy>
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setAdding(null)}>
        {adding?.type === "task" ? (
          <AvalonWorkNewDialog
            {...target}
            directory={directory}
            choices={choices}
            start={adding.draft}
            // Added from the deal, it shows on the deal: the page stays put.
            onAdded={() => setAdding(null)}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "project" ? (
          <AvalonProjectDialog
            {...target}
            editing={null}
            party={adding.party}
            choices={choices}
            directory={directory}
            onSaved={(key) => {
              setAdding(null);
              elsewhere("project", key);
            }}
            onOpenExisting={(key) => {
              setAdding(null);
              elsewhere("project", key);
            }}
            onClose={() => setAdding(null)}
          />
        ) : null}
      </AvalonLazy>
    </>
  );
}

/**
 * An add over deals in a space: Deals' own new-deal form (what, for whom, how much, when, stage,
 * who looks after it, the first next step), so a deal is added one way. The new deal opens on the
 * space's deal page.
 */
export function SpaceNewDeal(props: {
  readonly kit: Kit;
  readonly label: string;
  readonly primary: boolean;
  readonly disabled?: boolean;
  /** The space's page a deal opens on; none keeps the space as it is. */
  readonly opens: string | null;
}) {
  const { kit } = props;
  const [open, setOpen] = useState(false);
  const directory = useAvalonWorkDirectory(kit.target, open);
  const choices = useAvalonWorkChoices(kit.target, open);
  // Every new deal is the one form, however the layout places it.
  const lifted = useSpaceAdd({
    label: props.label,
    icon: TrendingUpIcon,
    disabled: props.disabled,
    run: () => setOpen(true),
    same: "deal",
  });
  return (
    <>
      {lifted ? null : (
        <Button
          size="sm"
          disabled={props.disabled}
          variant={props.primary ? "default" : "outline"}
          onClick={() => setOpen(true)}
        >
          <PlusIcon />
          {props.label}
        </Button>
      )}
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setOpen(false)}>
        {open ? (
          <AvalonDealNewDialog
            {...kit.target}
            party={null}
            choices={choices}
            directory={directory}
            onAdded={(key) => {
              setOpen(false);
              if (props.opens !== null) kit.open(props.opens, key);
            }}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </AvalonLazy>
    </>
  );
}

const CLOSED_PAGE = 50;
type Closed = "won" | "lost";

/**
 * The deals won and lost, read from Deals a page at a time with its counts, so a closed deal has
 * a way back: each opens on the space's deal page, where whoever may move it reopens it. Nothing
 * shows while there are none, or for a reader Deals doesn't answer.
 */
export function SpaceClosedDeals(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  // Deals off, or a reader who sees no deals: nothing deal-shaped, and no read is sent.
  return reads(props.kit, "deals") ? <ClosedDeals {...props} /> : null;
}

function ClosedDeals(props: { readonly block: AvalonSpaceSlot; readonly kit: Kit }) {
  const { kit } = props;
  const { orgId } = kit.target;
  const [shown, setShown] = useState<Closed | null>(null);
  const owner = kit.owner === null ? {} : { owner: kit.owner };
  const first = (state: Closed): AvalonDealsInput => ({
    orgId,
    state,
    limit: CLOSED_PAGE,
    ...owner,
  });
  const won = useAvalonDeals(kit.target, first("won"));
  const lost = useAvalonDeals(kit.target, first("lost"));
  const countOf = (read: typeof won) =>
    read.state._tag === "ready" ? read.state.value.deals.length + read.state.value.more : null;
  const counts = { won: countOf(won), lost: countOf(lost) };
  if (won.state._tag === "failed" || lost.state._tag === "failed")
    return (
      <section className="flex flex-col gap-3" data-avalon-block={props.block.id}>
        <BlockHeader block={props.block} kit={kit} />
        <AvalonLoadFailed
          what={kit.m(AVALON_SPACE_COPY.closedFailed)}
          cause={
            won.state._tag === "failed"
              ? won.state.cause
              : lost.state._tag === "failed"
                ? lost.state.cause
                : null
          }
          onRetry={() => {
            won.refresh();
            lost.refresh();
          }}
        />
      </section>
    );
  if (counts.won === null || counts.lost === null || counts.won + counts.lost === 0) return null;
  return (
    <section className="flex flex-col gap-3" data-avalon-block={props.block.id}>
      <BlockHeader block={props.block} kit={kit} count={counts.won + counts.lost} />
      <ToggleGroup
        aria-label={props.block.title ?? kit.m(AVALON_SPACE_COPY.closedDeals)}
        value={shown === null ? [] : [shown]}
        onValueChange={(value) => setShown((value[0] as Closed | undefined) ?? null)}
        className="self-start"
      >
        {(["won", "lost"] as const).map((state) => (
          <Toggle key={state} value={state} disabled={counts[state] === 0}>
            {kit.m(state === "won" ? AVALON_SPACE_COPY.won : AVALON_SPACE_COPY.lost)}
            <span className="tabular-nums text-muted-foreground">{counts[state]}</span>
          </Toggle>
        ))}
      </ToggleGroup>
      {shown === null ? null : (
        <ClosedRows key={`${shown}:${JSON.stringify(kit.owner)}`} kit={kit} state={shown} />
      )}
    </section>
  );
}

function ClosedRows(props: { readonly kit: Kit; readonly state: Closed }) {
  const [pages, setPages] = useState(1);
  return (
    <ul className="-mx-2 flex flex-col">
      {Array.from({ length: pages }, (_, index) => (
        <ClosedPage
          key={index}
          kit={props.kit}
          state={props.state}
          offset={index * CLOSED_PAGE}
          last={index === pages - 1}
          onMore={() => setPages(pages + 1)}
        />
      ))}
    </ul>
  );
}

function ClosedPage(props: {
  readonly kit: Kit;
  readonly state: Closed;
  readonly offset: number;
  readonly last: boolean;
  readonly onMore: () => void;
}) {
  const { kit } = props;
  const { orgId } = kit.target;
  const read = useAvalonDeals(kit.target, {
    orgId,
    state: props.state,
    limit: CLOSED_PAGE,
    ...(props.offset === 0 ? {} : { offset: props.offset }),
    ...(kit.owner === null ? {} : { owner: kit.owner }),
  });
  const directory = useAvalonWorkDirectory(kit.target, true);
  const now = new Date(useNowMinuteMs());
  if (read.state._tag === "loading") return <li aria-busy className="h-9" />;
  if (read.state._tag !== "ready") return null;
  // An older host answers with all of them, not a page: keep only this page's share.
  const deals = read.state.value.deals.slice(0, CLOSED_PAGE);
  const more = read.state.value.more + read.state.value.deals.length - deals.length;
  return (
    <>
      {deals.map((deal) => (
        <li key={deal.key}>
          <AvalonDealRowButton
            row={avalonDealRow(deal, directory.names, now)}
            selected={kit.param === deal.key}
            onOpen={() => openDeal(kit, deal.key)}
          />
        </li>
      ))}
      {props.last && more > 0 ? (
        <li>
          <Button size="xs" variant="ghost" className="ms-2" onClick={props.onMore}>
            {kit.m(AVALON_SPACE_COPY.showMore)}
          </Button>
        </li>
      ) : null}
    </>
  );
}
