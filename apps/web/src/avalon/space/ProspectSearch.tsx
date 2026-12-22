import { useSpaceFocus } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_DEALS,
  avalonDealPill,
  avalonDealRow,
  avalonDealsMatching,
  avalonDealsNotRead,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_SPACE_COPY as copy } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  useProspectMatches,
  visibleParts,
} from "@t3tools/client-runtime/avalon/react/avalonProspectSearch";
import { AVALON_DEALS_CAP, type AvalonDealState } from "@t3tools/contracts";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { AvalonDealRowButton } from "../AvalonDealRow";
import { AvalonLoadFailed, AvalonWorkRowSkeletons } from "../AvalonWorkParts";
import { useAvalonDeals } from "../useAvalonDeals";
import { useAvalonWorkDirectory } from "../useAvalonWork";
import { reads, type Kit } from "./kit";
import { openDeal } from "./SpaceDeal";

export function ProspectSearch({ kit }: { kit: Kit }) {
  const [localText, setText] = useState("");
  const focus = useSpaceFocus();
  const shared = kit.listTools?.work;
  const text = shared && focus ? (focus.typed?.query ?? "") : localText;
  const label = reads(kit, "clients") ? kit.m(copy.searchProspects) : AVALON_DEALS.search;
  const query = text.trim();
  return (
    <>
      <div className="min-w-0 basis-64 grow sm:ms-auto sm:max-w-xs">
        <Input
          type="search"
          value={text}
          placeholder={label}
          aria-label={label}
          onChange={(e) =>
            shared && focus ? focus.search(shared, e.target.value) : setText(e.target.value)
          }
        />
      </div>
      {query && <Matches kit={kit} query={query} />}
    </>
  );
}

function useSearchDeals(kit: Kit, state: AvalonDealState | null) {
  return useAvalonDeals(
    kit.target,
    state === null
      ? null
      : {
          orgId: kit.target.orgId,
          state,
          limit: AVALON_DEALS_CAP,
          ...(kit.owner ? { owner: kit.owner } : {}),
        },
  );
}

function Matches({ kit, query }: { kit: Kit; query: string }) {
  const { names } = useAvalonWorkDirectory(kit.target, true);
  const prospects = useProspectMatches(kit, query);
  const parts = visibleParts(kit.view.body.pages.find((page) => !page.param)?.blocks ?? []);
  const open = parts.some((part) => part.type === "list" && part.source.list === "deals");
  const closed = parts.some((part) => part.type === "slot" && part.slot === "closedDeals");
  const pipeline = useSearchDeals(kit, open ? "open" : null);
  const won = useSearchDeals(kit, closed ? "won" : null);
  const lost = useSearchDeals(kit, closed ? "lost" : null);
  const deals = [];
  let more = 0;
  for (const read of [...(open ? [pipeline] : []), ...(closed ? [won, lost] : [])]) {
    const { state } = read;
    const refused = avalonDealsNotRead(state);
    if (refused) return <p>{refused.title}</p>;
    if (state._tag === "failed")
      return (
        <AvalonLoadFailed
          what={AVALON_DEALS.loadFailed}
          cause={state.cause}
          onRetry={read.refresh}
        />
      );
    if (state._tag !== "ready" || state.stale)
      return (
        <div className="basis-full">
          <AvalonWorkRowSkeletons />
        </div>
      );
    more += state.value.more;
    for (const deal of avalonDealsMatching(state.value.deals, query))
      deals.push({ deal, stages: state.value.stages });
  }
  const page = prospects.openPage;
  return (
    <div className="flex min-w-0 basis-full flex-col gap-1">
      {page &&
        prospects.rows.map((row) => (
          <button
            key={row.key}
            type="button"
            className="rounded-md px-3 py-2 text-start text-sm wrap-anywhere hover:bg-muted"
            onClick={() => kit.open(page, row.key)}
          >
            <span className="text-muted-foreground">{kit.m(copy.prospectMatch)} · </span>
            {String(row.values.title ?? row.key)}
          </button>
        ))}
      {prospects.waiting ? (
        <AvalonWorkRowSkeletons />
      ) : prospects.problem ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          {prospects.problem}
          {prospects.retry ? (
            <Button size="xs" variant="outline" onClick={prospects.retry}>
              {kit.m(AVALON_READ_COPY.retry)}
            </Button>
          ) : null}
        </p>
      ) : prospects.more ? (
        <Button variant="ghost" onClick={prospects.more}>
          {kit.m(copy.showMore)}
        </Button>
      ) : null}
      {deals.slice(0, prospects.dealLimit).map(({ deal, stages }) => (
        <AvalonDealRowButton
          key={deal.key}
          selected={kit.openKey === deal.key}
          row={{
            ...avalonDealRow(deal, names, new Date(kit.now)),
            title: kit.m(copy.dealMatch) + " · " + deal.title,
          }}
          pill={avalonDealPill(deal, stages)}
          onOpen={() => openDeal(kit, deal.key)}
        />
      ))}
      {deals.length > prospects.dealLimit && (
        <Button variant="ghost" onClick={prospects.moreDeals}>
          {kit.m(copy.showMore)}
        </Button>
      )}
      {more > 0 && <p>{AVALON_DEALS.more(more)}</p>}
      {!prospects.waiting &&
        !prospects.problem &&
        !prospects.more &&
        !prospects.rows.length &&
        !deals.length && <p className="text-sm text-muted-foreground">{kit.m(copy.noMatches)}</p>}
    </div>
  );
}
