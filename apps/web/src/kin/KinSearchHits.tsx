import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_SEARCH,
  kinSearchCategoryGroups,
  kinSearchFull,
  kinSearchHit,
  kinSearchMessageRow,
  kinSearchNothing,
  type KinSearchCategoryId,
  type KinSearchHitView,
  type KinSearchMessageRow,
  type KinSearchState,
} from "@t3tools/client-runtime/kin/kinDocs";
import type { KinShell } from "@t3tools/contracts";
import type { KinViewerScope } from "@t3tools/client-runtime/kin/kinViewerScope";
import { useMessages, useGT } from "gt-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { cn } from "../lib/utils";
import {
  KinLoadFailed,
  KinWorkNotice,
  KinWorkPrivateMark,
  KinWorkRowSkeletons,
} from "./KinWorkParts";

const ROW =
  "flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent";

/**
 * What a search found, grouped by category: each hit opens the task, client, project or doc (at
 * the matching section); a message opens its chat at that message.
 */
export function KinSearchHits(props: {
  readonly state: KinSearchState;
  readonly onRetry: () => void;
  readonly onOpen: (hit: KinSearchHitView) => void;
  readonly onOpenMessage?: (row: KinSearchMessageRow) => void;
  /** Hits are all docs, so none needs to say what it is. */
  readonly docsOnly?: boolean;
  readonly scope?: KinViewerScope;
  readonly shell?: KinShell | null | undefined;
}) {
  const m = useMessages();
  const { state } = props;
  const gt = useGT();
  const [selectedCategory, setSelectedCategory] = useState<KinSearchCategoryId | "all">("all");
  if (state.hits === null) {
    return state.failed ? (
      <KinLoadFailed
        what={KIN_SEARCH.failed}
        cause={state.failed.cause}
        onRetry={props.onRetry}
        className="py-4"
      />
    ) : (
      <div role="status" aria-label={gt`Searching`}>
        <KinWorkRowSkeletons />
      </div>
    );
  }
  const hits = state.hits.map((hit) => kinSearchHit(hit, props.shell));
  const messages =
    props.onOpenMessage === undefined
      ? []
      : state.messages.map((hit) => kinSearchMessageRow(hit, m));
  if (hits.length === 0 && messages.length === 0)
    return <KinWorkNotice {...kinSearchNothing(state.answered, props.scope)} />;
  const groups = kinSearchCategoryGroups(hits, messages, props.shell, m);
  const activeCategory =
    selectedCategory === "all" || groups.some((group) => group.id === selectedCategory)
      ? selectedCategory
      : "all";
  const visibleGroups =
    activeCategory === "all" ? groups : groups.filter((group) => group.id === activeCategory);
  const totalCount = hits.length + messages.length;
  const showChips = !props.docsOnly && groups.length > 1;
  const renderHit = (hit: KinSearchHitView) => (
    <li key={hit.id} className="border-b border-border/60 py-1">
      <button
        type="button"
        data-kin-search-row=""
        aria-label={hit.accessibilityLabel}
        onClick={() => props.onOpen(hit)}
        className={ROW}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm text-foreground">{hit.title}</span>
            {hit.section === null ? null : (
              <span className="truncate text-sm text-muted-foreground">› {hit.section.title}</span>
            )}
            {hit.private ? <KinWorkPrivateMark /> : null}
          </span>
          {hit.snippet === null ? null : (
            <span className="line-clamp-2 text-xs text-muted-foreground">{hit.snippet}</span>
          )}
        </span>
        {hit.closed === null ? null : (
          <Badge size="sm" variant="outline">
            {hit.closed}
          </Badge>
        )}
        <span className="shrink-0 text-xs text-muted-foreground">
          {[props.docsOnly ? null : hit.kindLabel, hit.identifier].filter(Boolean).join(" · ")}
        </span>
      </button>
    </li>
  );

  return (
    <div className={cn("flex flex-col gap-2", state.loading && "opacity-70")}>
      {state.failed ? (
        <p role="alert" className="px-2 text-xs text-destructive-foreground">
          {kinFailureText(state.failed.cause, `${KIN_SEARCH.failed}.`, undefined, m)}
        </p>
      ) : null}
      {showChips ? (
        <div role="tablist" aria-label={gt`Filter results`} className="flex flex-wrap gap-1.5 px-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === "all"}
            onClick={() => setSelectedCategory("all")}
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-medium outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset",
              activeCategory === "all"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            {m(KIN_SEARCH.allCategory)} ({totalCount})
          </button>
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={activeCategory === group.id}
              onClick={() => setSelectedCategory(group.id)}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-medium outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset",
                activeCategory === group.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {group.label} ({group.count})
            </button>
          ))}
        </div>
      ) : null}
      {props.docsOnly ? (
        <ul className="flex flex-col" aria-label={gt`Results`}>
          {hits.map(renderHit)}
        </ul>
      ) : (
        <div className="flex flex-col gap-2" aria-label={gt`Results`}>
          {visibleGroups.map((group) => (
            <section key={group.id} className="flex flex-col">
              <h3 className="px-2 pt-1 pb-1 text-xs font-medium text-muted-foreground">
                {group.label}
              </h3>
              <ul className="flex flex-col" aria-label={group.label}>
                {group.id === "messages"
                  ? group.messages.map((row) => (
                      <li key={row.id} className="border-b border-border/60 py-1">
                        <button
                          type="button"
                          data-kin-search-row=""
                          aria-label={row.accessibilityLabel}
                          onClick={() => props.onOpenMessage?.(row)}
                          className={ROW}
                        >
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="line-clamp-2 text-sm text-foreground">
                              {row.excerpt}
                            </span>
                            <span className="truncate text-xs text-muted-foreground">
                              {row.meta}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))
                  : group.hits.map(renderHit)}
              </ul>
            </section>
          ))}
        </div>
      )}
      {kinSearchFull(state) === null ? null : (
        <p className="px-2 py-1 text-xs text-muted-foreground">{kinSearchFull(state)}</p>
      )}
    </div>
  );
}
