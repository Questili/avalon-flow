import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_SEARCH,
  KIN_SEARCH_MESSAGES,
  kinSearchFull,
  kinSearchHit,
  kinSearchMessageRow,
  kinSearchNothing,
  type KinSearchHitView,
  type KinSearchMessageRow,
  type KinSearchState,
} from "@t3tools/client-runtime/kin/kinDocs";
import type { KinShell } from "@t3tools/contracts";
import type { KinViewerScope } from "@t3tools/client-runtime/kin/kinViewerScope";
import { useMessages, useGT } from "gt-react";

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
 * What a search found: each hit opens the task, client, project or doc, a doc at the section; a
 * message opens its chat at that message.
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
  return (
    <ul className={cn("flex flex-col", state.loading && "opacity-70")} aria-label={gt`Results`}>
      {state.failed ? (
        <li>
          <p role="alert" className="px-2 pb-2 text-xs text-destructive-foreground">
            {kinFailureText(state.failed.cause, `${KIN_SEARCH.failed}.`, undefined, m)}
          </p>
        </li>
      ) : null}
      {hits.map((hit) => (
        <li key={hit.id} className="border-b border-border/60 py-1">
          <button
            type="button"
            aria-label={hit.accessibilityLabel}
            onClick={() => props.onOpen(hit)}
            className={ROW}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-sm text-foreground">{hit.title}</span>
                {hit.section === null ? null : (
                  <span className="truncate text-sm text-muted-foreground">
                    › {hit.section.title}
                  </span>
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
      ))}
      {kinSearchFull(state) === null ? null : (
        <li>
          <p className="px-2 py-2 text-xs text-muted-foreground">{kinSearchFull(state)}</p>
        </li>
      )}
      {messages.length === 0 ? null : (
        <li>
          <h3 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
            {m(KIN_SEARCH_MESSAGES)}
          </h3>
          <ul className="flex flex-col" aria-label={m(KIN_SEARCH_MESSAGES)}>
            {messages.map((row) => (
              <li key={row.id} className="border-b border-border/60 py-1">
                <button
                  type="button"
                  aria-label={row.accessibilityLabel}
                  onClick={() => props.onOpenMessage?.(row)}
                  className={ROW}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="line-clamp-2 text-sm text-foreground">{row.excerpt}</span>
                    <span className="truncate text-xs text-muted-foreground">{row.meta}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </li>
      )}
    </ul>
  );
}
