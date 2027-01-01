import type { AvalonLookContext } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonEngineHitLate, avalonFoundLine } from "@t3tools/client-runtime/avalon/engine/search";
import type { AvalonEngineSearchHit } from "@t3tools/contracts/avalonEngineSearch";
import { useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
import {
  SPACE_HAIRLINE,
  SPACE_ROW_STATES,
  SpaceHeading,
  SpaceNote,
  SpaceSurface,
} from "../space/surfaces";

/** What the words typed over a list find in its Space's other lists, finished ones last. */
export function EngineFound(props: {
  readonly hits: ReadonlyArray<AvalonEngineSearchHit>;
  /** There are more than these. */
  readonly more: boolean;
  /** The kind the list holds, which needn't be said. */
  readonly kind: string;
  /** Named where the list itself found something, to tell these from its own. */
  readonly space: string | null;
  readonly context: AvalonLookContext;
  readonly openId: string | null;
  readonly onOpen: (hit: AvalonEngineSearchHit) => void;
}) {
  const m = useMessages();
  const { hits, space } = props;
  return (
    <>
      {space === null || hits.length === 0 ? null : (
        <SpaceHeading title={m(AVALON_ENGINE_PAGE_COPY.alsoIn(space))} />
      )}
      {hits.length === 0 ? null : (
        <SpaceSurface className="overflow-hidden">
          <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)} data-engine-found>
            {hits.map((hit) => {
              const line = avalonFoundLine(hit, props.kind);
              const late = avalonEngineHitLate(hit, props.context);
              return (
                <li key={hit.id}>
                  <button
                    type="button"
                    data-avalon-row={hit.id}
                    aria-current={props.openId === hit.id ? true : undefined}
                    className={cn(
                      "flex min-h-12 w-full min-w-0 items-center gap-3 px-4 py-2 text-start",
                      SPACE_ROW_STATES,
                    )}
                    onClick={() => props.onOpen(hit)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span
                        dir="auto"
                        className={cn(
                          "line-clamp-2 text-sm font-medium wrap-anywhere",
                          hit.done === true ? "text-muted-foreground" : "text-foreground",
                        )}
                      >
                        {hit.title}
                      </span>
                      {line === "" && late === null ? null : (
                        <span className="flex min-w-0 gap-x-2 text-xs text-muted-foreground">
                          {late === null ? null : (
                            <span
                              className={cn("shrink-0 font-medium", AVALON_TASK_LEAD_TONE.late)}
                            >
                              {late}
                            </span>
                          )}
                          <span dir="auto" className="min-w-0 truncate">
                            {line}
                          </span>
                        </span>
                      )}
                    </span>
                    {hit.stage === undefined ? null : (
                      <span className="shrink-0 text-xs font-medium text-muted-foreground">
                        {hit.stage}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </SpaceSurface>
      )}
      {props.more ? <SpaceNote>{m(AVALON_ENGINE_PAGE_COPY.narrowSearch)}</SpaceNote> : null}
    </>
  );
}
