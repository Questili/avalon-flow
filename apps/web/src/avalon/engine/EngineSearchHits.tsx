import {
  avalonEngineHitLabel,
  avalonEngineHitMeta,
  avalonEngineSearchGroups,
  type AvalonEngineSearchState,
} from "@t3tools/client-runtime/avalon/engine/search";
import type { AvalonEngineSearchHit } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { Badge } from "../../components/ui/badge";
import { cn } from "../../lib/utils";

const ROW =
  "flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent";

/** Ranked Space hits inside the global search dialog, grouped by Space. */
export function EngineSearchHits(props: {
  readonly state: AvalonEngineSearchState;
  readonly onOpen: (hit: AvalonEngineSearchHit) => void;
}) {
  const gt = useGT();
  const hits = props.state.hits ?? [];
  if (hits.length === 0) return null;
  const groups = avalonEngineSearchGroups(hits);

  return (
    <div
      className={cn("flex flex-col gap-2", props.state.loading && "opacity-70")}
      aria-label={gt`Space records`}
    >
      {groups.map((group) => (
        <section key={group.space} className="flex flex-col">
          <h3 className="px-2 pt-1 pb-1 text-xs font-medium text-muted-foreground">
            {group.spaceName}
          </h3>
          <ul className="flex flex-col" aria-label={group.spaceName}>
            {group.hits.map((hit) => {
              const meta = avalonEngineHitMeta(hit);
              return (
                <li key={hit.id} className="border-b border-border/60 py-1">
                  <button
                    type="button"
                    data-avalon-search-row=""
                    aria-label={avalonEngineHitLabel(hit)}
                    onClick={() => props.onOpen(hit)}
                    className={ROW}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm text-foreground">{hit.title}</span>
                      {hit.snippet === undefined ? null : (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {hit.snippet}
                        </span>
                      )}
                    </span>
                    {hit.late === true && hit.done !== true ? (
                      <Badge size="sm" variant="warning">
                        {gt`Late`}
                      </Badge>
                    ) : hit.done === true ? (
                      <Badge size="sm" variant="outline">
                        {gt`Done`}
                      </Badge>
                    ) : null}
                    {meta === "" ? null : (
                      <span className="shrink-0 text-xs text-muted-foreground">{meta}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {props.state.more ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {gt`Add a word to narrow Space results.`}
        </p>
      ) : null}
    </div>
  );
}
