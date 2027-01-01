import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_ENGINE_SEARCH_MAX } from "@t3tools/client-runtime/avalon/engine/search";
import type {
  AvalonListLook,
  AvalonLookContext,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonShortList } from "@t3tools/client-runtime/avalon/engine/stack";
import type { AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, SearchIcon } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { ListRows } from "../space/ListRows";
import { SPACE_ROW_STATES, SpaceCount, SpaceNote, SpaceRowSkeletons } from "../space/surfaces";
import { Amount } from "../space/values";
import { cn } from "../../lib/utils";
import { useAvalonEngineViews } from "./avalonEngineViewsHooks";
import { engineRowTick } from "./EngineBlocks";
import { engineBlockAhead } from "./engineAhead";
import { engineDrawn, type useEngineKit } from "./engineDrawn";
import { EngineFound } from "./EngineFound";
import type { EngineHost } from "./engineHost";
import { useEngineOpenRow } from "./engineRecordOpening";
import { useAvalonSpaceSearch } from "./engineSearchHooks";
import type { EngineActs } from "./useEngineActs";

/** One of several lists under each other: its name, how many it holds and its first rows. The name opens all of it. */
export function EngineShortList(props: {
  readonly look: AvalonListLook;
  readonly page: AvalonEnginePageView;
  readonly host: EngineHost;
  readonly context: AvalonLookContext;
  readonly kit: ReturnType<typeof useEngineKit>;
  readonly acts: EngineActs;
  /** What the page's totals already say, so a list's own doesn't say it again. */
  readonly said: ReadonlySet<string>;
  /** The record just added here. */
  readonly landed: string | undefined;
  /** Its first rows already stand above, so its name is enough. */
  readonly named: boolean;
  readonly onShowAll: () => void;
}) {
  const { acts, host, look, page } = props;
  // Its page brings most lists with their rows. One it brought without them is read here.
  const isUnread = look.block.later === true || look.block.stopped !== undefined;
  const views = useAvalonEngineViews({
    target: host.target,
    viewer: host.me,
    place:
      isUnread && host.made !== true
        ? { space: page.space.space, screen: page.screen.id }
        : undefined,
    base: look.block,
    seq: page.seq,
    saves: host.saves,
  });
  const block = engineBlockAhead(views.live ? views.block : look.block, undefined, acts.ahead);
  const failed = views.live ? views.failed : null;
  const list = avalonShortList(block, props.context, props.landed);
  const openRow = useEngineOpenRow(host, list);
  const drawn = engineDrawn({
    look: { ...list, from: look.from },
    shape: "rows",
    kit: props.kit,
    group: undefined,
    unfolded: true,
    opener: (row) => () => openRow(row.row),
    move: async () => false,
    slots: {
      control: (row) => engineRowTick(row, acts),
      end: () => null,
    },
  });
  const title = drawn.block.title ?? list.label;
  const total = list.total === null || props.said.has(list.total) ? null : list.total;
  return (
    <section className="flex min-w-0 flex-col gap-2" data-avalon-block={list.id}>
      <h2 className="flex min-w-0">
        <button
          type="button"
          className={cn(
            "-mx-2 -my-1 flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-start sm:my-0 sm:min-h-9",
            SPACE_ROW_STATES,
          )}
          onClick={props.onShowAll}
        >
          <span className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</span>
          {list.count === 0 ? null : <SpaceCount count={list.count} />}
          <ChevronRightIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
          />
          {total === null ? null : (
            <Amount
              text={total}
              className="ms-auto shrink-0 text-sm font-semibold text-foreground"
            />
          )}
        </button>
      </h2>
      {props.named ? null : failed !== null ? (
        <SpaceNote>{failed.problem}</SpaceNote>
      ) : block.later === true ? (
        <SpaceRowSkeletons rows={2} />
      ) : list.rows.length === 0 ? (
        <SpaceNote>{list.empty}</SpaceNote>
      ) : (
        <ListRows {...drawn} />
      )}
    </section>
  );
}

/** One search through every list of a page that shows several. What it finds takes their place. */
export function EngineStackSearch(props: {
  readonly host: EngineHost;
  readonly page: AvalonEnginePageView;
  readonly context: AvalonLookContext;
  readonly name: string;
  readonly text: string;
  readonly openId: string | null;
  readonly onText: (text: string) => void;
  readonly onClose: () => void;
}) {
  const { host, page, text } = props;
  const gt = useGT();
  const m = useMessages();
  const found = useAvalonSpaceSearch(host.target, page.space.space, text, page.seq);
  return (
    <>
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          size="sm"
          autoFocus
          type="search"
          maxLength={AVALON_ENGINE_SEARCH_MAX}
          aria-label={gt`Search ${props.name}`}
          placeholder={gt`Search`}
          value={text}
          onChange={(event) => props.onText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") props.onClose();
          }}
        />
      </InputGroup>
      {text.trim() === "" ? null : found.failed !== null ? (
        <AvalonLoadFailed
          what={m(AVALON_SPACE_COPY.loadFailed)}
          cause={found.failed.cause}
          onRetry={found.retry}
          className="w-full"
        />
      ) : found.waiting ? (
        <SpaceRowSkeletons rows={3} />
      ) : found.hits.length === 0 ? (
        <SpaceNote>{m(AVALON_SPACE_COPY.noMatches)}</SpaceNote>
      ) : (
        <EngineFound
          hits={found.hits}
          more={found.more}
          kind=""
          space={null}
          context={props.context}
          openId={props.openId}
          onOpen={(hit) => host.open({ id: hit.id, kind: hit.kind })}
        />
      )}
    </>
  );
}
