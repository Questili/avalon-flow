import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import { avalonPaidMyself } from "@t3tools/client-runtime/avalon/engine/forms";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { AvalonWait } from "../AvalonWait";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { useAvalonBehind } from "@t3tools/client-runtime/avalon/engine/behind";
import { avalonPanelShown } from "@t3tools/client-runtime/avalon/engine/panel";
import { avalonStack } from "@t3tools/client-runtime/avalon/engine/stack";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  AVALON_PRINT_COPY,
  avalonPrintLabel,
  avalonPrintsPlaced,
} from "@t3tools/client-runtime/avalon/engine/prints";
import {
  avalonActDoes,
  avalonActIdle,
  avalonActLabel,
  avalonStagesOf,
} from "@t3tools/client-runtime/avalon/engine/act";
import { avalonEngineNow } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  AVALON_LIST_QUERY,
  type AvalonListQuery,
} from "@t3tools/client-runtime/avalon/engine/lists";
import {
  avalonPageHolds,
  avalonPageGlance,
  avalonPageTabs,
  avalonTabActs,
  avalonUnused,
  spaceLook,
  type AvalonBlockLook,
  type AvalonListLook,
  type AvalonLookContext,
  type AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import {
  useAvalonPageTabs,
  type AvalonLanded,
} from "@t3tools/client-runtime/avalon/engine/tabHooks";
import type {
  AvalonEngineCard,
  AvalonEngineDoable,
  AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEnginePrintOption } from "@t3tools/contracts/avalonEnginePrints";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  MailIcon,
  PlusIcon,
  ReceiptTextIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useReducer, useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { Spinner } from "../../components/ui/spinner";
import { cn } from "../../lib/utils";
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import { AvalonBackToChat } from "../AvalonBackToChat";
import { AvalonPhoneBell } from "../AvalonPhoneBell";
import { AvalonLoadFailed, AvalonWorkNotice } from "../AvalonWorkParts";
import { ACTION_ICONS } from "../avalonActionIcons";
import { AddButton } from "../space/AddButton";
import { SpaceCanvas, SpacePane } from "../space/SpaceCanvas";
import { SPACE_CANVAS, SPACE_VARS, SpaceRowSkeletons } from "../space/surfaces";
import { EngineKey, EngineMore, EngineStands } from "./EngineBlocks";
import { enginePageAhead } from "./engineAhead";
import { useEngineKit, withEngineTick } from "./engineDrawn";
import type { EngineHost, EngineOpening } from "./engineHost";
import { EngineList, type EngineTabs } from "./EngineList";
import { EnginePlaceTabs, type EnginePlaceBar } from "./EnginePlace";
import { EngineBehindBar, EnginePanel } from "./EnginePanel";
import { EnginePinDialog } from "./EnginePin";
import { EnginePrintDialog, useAvalonSendPage } from "./EnginePrint";
import {
  EngineSeedContext,
  engineRowPage,
  useEnginePrefetch,
  type EngineRowSeed,
} from "./engineRecordOpening";
import { EngineRecordFields } from "./EngineRecord";
import { EngineShortList, EngineStackSearch } from "./EngineStack";
import { EngineStream, useEngineStream } from "./EngineStream";
import { useEngineActs } from "./useEngineActs";
import { useAvalonPageTitle } from "../avalonPageTitle";
import { toastAvalonDone } from "../avalonUndoToast";

export type EnginePageState =
  | { readonly _tag: "loading"; readonly id?: string | null }
  | { readonly _tag: "failed"; readonly cause: unknown; readonly retry: () => void }
  /** Not there, or not this reader's to see: the same words for both, and the same way to ask. */
  | { readonly _tag: "gone"; readonly detail?: string; readonly ask?: React.ReactNode }
  /** A draft with mistakes in it has no page to draw yet. */
  | { readonly _tag: "blank"; readonly name: string }
  | {
      readonly _tag: "ready";
      readonly page: AvalonEnginePageView;
      /** When it was read, if it is older than the host now. */
      readonly readAt: number | null;
    };

/** A Space's page, and the open record beside it on a wide screen or over it on a phone. */
export function EnginePage(props: {
  readonly state: EnginePageState;
  readonly record: EnginePageState | null;
  readonly prefetchRecord?: (record: string) => void;
  readonly host: EngineHost;
  /** A record opens as the whole page, as this reader's chats do. */
  readonly main: boolean;
  /** Above the page, such as what a draft says about itself. */
  readonly notice?: React.ReactNode;
  /** The one place this Space is part of, or its own pages. */
  readonly place?: EnginePlaceBar | undefined;
}) {
  const { state, place } = props;
  const [seed, setSeed] = useState<EngineRowSeed & { readonly seq: number }>();
  const prefetch = useEnginePrefetch(props.host.online ? props.prefetchRecord : undefined);
  const preview =
    state._tag === "ready" &&
    props.record?._tag === "loading" &&
    seed !== undefined &&
    seed.seq === state.page.seq &&
    seed.row.id === props.record.id
      ? { _tag: "ready" as const, page: engineRowPage(state.page, seed), readAt: state.readAt }
      : null;
  const record = preview ?? props.record;
  const home = state._tag === "ready" ? state.page : null;
  const { now, zone } = props.host;
  // Offline age is relative to the device, not the company day frozen in the page.
  const readTime = (at: number | null) =>
    props.host.online || at === null ? null : avalonHostWhen(now)(at);
  const host = { ...props.host, now: avalonEngineNow(home?.today, now, zone) };
  return (
    <div
      className={cn("@container/space flex min-h-0 flex-1 flex-col", SPACE_CANVAS)}
      style={SPACE_VARS}
      {...prefetch}
      data-engine-page
    >
      {home === null ? (
        <>
          <EngineHeader
            name={place?.name ?? (state._tag === "blank" ? state.name : null)}
            loading={state._tag === "loading" && place === undefined}
          />
          <EnginePlaceTabs place={place} />
          {state._tag === "blank" ? (
            <SpaceCanvas>{props.notice}</SpaceCanvas>
          ) : (
            <PageGap state={state} />
          )}
        </>
      ) : (
        <EngineSeedContext value={(next) => setSeed({ ...next, seq: home.seq })}>
          <ReadyPage
            key={`${home.space.space}:${home.screen.id}`}
            {...props}
            page={home}
            readTime={state._tag === "ready" ? readTime(state.readAt) : null}
            host={host}
            openId={record?._tag === "ready" ? (record.page.about?.row.id ?? null) : null}
            pane={
              record === null ? null : (
                <SpacePane
                  main={props.main}
                  label={record._tag === "ready" ? record.page.screen.title : home.space.name}
                >
                  {record._tag === "ready" ? (
                    <EngineRecordPage
                      key={record.page.about?.row.id ?? ""}
                      page={record.page}
                      readTime={readTime(record.readAt)}
                      preview={preview !== null}
                      host={{
                        ...host,
                        open: (row, how) =>
                          host.open(row, row === null ? how : { over: record.page.screen.title }),
                      }}
                      main={props.main}
                    />
                  ) : (
                    <div className="flex flex-col gap-4 p-5">
                      {props.main ? null : (
                        <span className="@max-[62rem]/space:hidden">
                          <CloseRecord onClose={() => host.open(null, { all: true })} />
                        </span>
                      )}
                      <PageGap state={record} pane />
                    </div>
                  )}
                </SpacePane>
              )
            }
          />
        </EngineSeedContext>
      )}
    </div>
  );
}

function PageGap(props: { readonly state: EnginePageState; readonly pane?: boolean }) {
  const m = useMessages();
  const { state } = props;
  if (state._tag === "failed")
    return (
      <div className={cn("mx-auto w-full max-w-3xl", props.pane !== true && "p-4")}>
        <AvalonLoadFailed
          what={m(AVALON_SPACE_COPY.loadFailed)}
          cause={state.cause}
          onRetry={state.retry}
          className="w-full"
        />
      </div>
    );
  if (state._tag === "gone")
    return (
      <AvalonWorkNotice
        title={
          props.pane === true ? m(AVALON_ENGINE_PAGE_COPY.gone) : m(AVALON_SPACE_COPY.noAccessTitle)
        }
        detail={
          props.pane === true
            ? m(AVALON_ENGINE_PAGE_COPY.goneDetail)
            : (state.detail ?? m(AVALON_SPACE_COPY.goneDetail))
        }
        action={state.ask}
      />
    );
  return props.pane === true ? (
    <AvalonWait aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-32 w-full" />
    </AvalonWait>
  ) : (
    // What any Space's page may be: its numbers, then rows. Its real shape isn't known yet.
    <SpaceCanvas>
      <AvalonWait aria-hidden className="flex flex-col gap-8">
        <Skeleton className="h-20 w-full" />
        <div className="flex flex-col gap-3">
          <Skeleton className="h-7 w-56" />
          <SpaceRowSkeletons rows={5} />
        </div>
      </AvalonWait>
    </SpaceCanvas>
  );
}

function EngineHeader(props: {
  readonly name: string | null;
  readonly loading: boolean;
  /** Set while a record covers the page: always, or only where there is no room beside it. */
  readonly over?:
    | { readonly always: boolean; readonly back: () => void; readonly to: string | undefined }
    | undefined;
  readonly children?: React.ReactNode;
}) {
  const { over } = props;
  const gt = useGT();
  useAvalonPageTitle(props.name);
  const label = props.name ?? gt`Space`;
  const back = over?.to ?? label;
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
      <AvalonBackToChat>
        {over === undefined ? null : (
          <span className={over.always ? undefined : "@min-[62rem]/space:hidden"}>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Back to ${back}`}
              title={gt`Back to ${back}`}
              onClick={over.back}
            >
              <ArrowLeftIcon className="rtl:rotate-180" />
            </Button>
          </span>
        )}
      </AvalonBackToChat>
      <WorkspaceBreadcrumb ariaLabel={label}>
        <WorkspaceBreadcrumbItem current>
          {props.loading ? (
            <Skeleton className="h-4 w-24" />
          ) : props.name === null ? (
            <span className="min-w-0 truncate text-muted-foreground">{label}</span>
          ) : (
            <h1 className="min-w-0 truncate">{props.name}</h1>
          )}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div
        className={cn(
          "ms-auto flex shrink-0 items-center gap-2",
          over !== undefined && (over.always ? "hidden" : "@max-[62rem]/space:hidden"),
        )}
      >
        {props.children}
        <AvalonPhoneBell />
      </div>
    </WorkspacePageHeader>
  );
}

/** What a page and a record share: its look, its lists as narrowed, and everything done on it. */
function useEngineScreen(
  whole: AvalonEnginePageView,
  host: EngineHost,
  openId: string | null,
  /** Under the Space's own row of tabs, so its lists stand under each other. */
  isStacked: boolean,
) {
  const m = useMessages();
  // A draft's records are made up, and can't be asked for again.
  const behind = useAvalonBehind(whole);
  const { page, pressed } = behind;
  const stacked = isStacked && pressed === null;
  const locale = useLocale();
  const context: AvalonLookContext = { now: host.now, zone: host.zone, me: host.me, locale, m };
  const [allTotals, setAllTotals] = useState(false);
  const drawn = spaceLook(page, context);
  // Lists that are being searched now: one that stops leaves the others' as they are.
  const [searches, countSearch] = useReducer(
    (count: number, on: boolean) => count + (on ? 1 : -1),
    0,
  );
  const searching = searches > 0;
  const { held, look } = avalonPanelShown(drawn, { all: allTotals, searching });
  const own = whole.blocks.filter((one) => one._tag === "list");
  const said = new Set(
    look.blocks.flatMap((one) =>
      one._tag === "panel" ? [one.lead, ...one.rest].flatMap((each) => each?.text ?? []) : [],
    ),
  );
  const kit = useEngineKit(host, openId);
  const [landed, setLanded] = useState<AvalonLanded | null>(null);
  const tabs = useAvalonPageTabs(look, page.seq, landed, stacked);
  /** The words typed stay when the reader goes to another of its lists. */
  const [words, setWords] = useState<{ readonly list: string; readonly start: AvalonListQuery }>();
  const acts = useEngineActs({
    host,
    onLanded: (made) => setLanded((held) => ({ ...made, at: (held?.at ?? 0) + 1 })),
    space: page.space.space,
    about: page.about?.row,
    page,
    columns: (kind) => {
      const record = page.blocks.find((one) => one._tag === "record" && one.row.kind === kind);
      if (record?._tag === "record") return record.columns;
      return own.find((one) => one.kind === kind)?.columns ?? [];
    },
  });
  const ahead = enginePageAhead(page, acts.ahead);
  const listKit = withEngineTick(kit, {
    saving: (row) => acts.busy === row.id || acts.ahead(row.row) !== null,
    disabled: !acts.may,
    toggle: (row, column, on) => {
      const cells = { [column.name]: column.type._tag === "yesno" ? on : on ? "yes" : "no" };
      void acts.send([{ do: "edit", id: row.id, rev: row.row.rev, with: cells }], row.row, {
        ahead: { cells },
      });
    },
  });
  // A record's first button stands in sight; its others wait in a menu, so lists keep their own.
  const buttons = (
    page.about === undefined ? [look.can.main, ...look.can.more] : [look.can.main]
  ).filter((one) => one !== null);
  const stack = stacked ? avalonStack(look) : null;
  const every = stack?.blocks ?? avalonPageTabs(look);
  /** One of its lists, opened as all there is to the page. */
  const [opened, setOpened] = useState<string | null>(null);
  const alone = (stacked ? look.blocks : every).filter((one) =>
    one._tag === "tabs" ? one.lists.some(({ id }) => id === opened) : one.id === opened,
  );
  const [only] = alone;
  const short = stack?.short === true && only === undefined;
  const glance = alone.length > 0 ? new Map<string, number>() : avalonPageGlance(look, every);
  const list = (
    block: AvalonListLook,
    narrow: boolean,
    /** Where on the page it is: one of several lists there, or its own. */
    place: string,
    beside?: Omit<EngineTabs, "current">,
  ) => (
    <host.ListRead
      key={block.id}
      target={host.target}
      place={{
        space: page.space.space,
        screen: page.screen.id,
        ...(page.about === undefined ? {} : { record: page.about.row.id }),
      }}
      block={block.block}
      seq={page.seq}
      start={
        beside === undefined
          ? undefined
          : words?.list === block.id
            ? words.start
            : AVALON_LIST_QUERY
      }
      saves={host.saves}
    >
      {(read) => (
        <EngineList
          state={read}
          host={host}
          space={page.space}
          context={context}
          kit={listKit}
          acts={acts}
          about={page.about?.row}
          narrow={narrow}
          openId={openId}
          addShown={
            block.add === null ||
            buttons.some((one) => one.id === "add" && one.kind === block.block.kind)
          }
          alone={alone.length > 0}
          said={said}
          tabs={beside === undefined ? undefined : { ...beside, current: block.id }}
          landed={landed?.id}
          glance={glance.get(place)}
          onShowAll={() => setOpened(block.id)}
          onSearching={countSearch}
          behind={pressed !== null}
        />
      )}
    </host.ListRead>
  );
  const narrowed = (block: AvalonListLook, narrow: boolean) => (
    <Fragment key={block.id}>
      {pressed === null || block.id !== behind.lists[0]?.id ? null : (
        <EngineBehindBar
          key={pressed.key}
          what={pressed.what}
          onClear={() => {
            behind.clear();
            // The keyboard goes back to the number it came from.
            document
              .querySelector<HTMLElement>(`[data-avalon-behind="${CSS.escape(pressed.key)}"]`)
              ?.focus();
          }}
        />
      )}
      {list(block, narrow, block.id)}
    </Fragment>
  );
  const draw = (block: AvalonBlockLook | AvalonTabsLook, narrow: boolean): React.ReactNode => {
    switch (block._tag) {
      case "panel":
        return (
          <EnginePanel
            key={block.id}
            look={block}
            behind={
              host.made === true
                ? undefined
                : { pressed: pressed?.key ?? null, press: behind.press }
            }
            top={
              host.Source === undefined || page.about !== undefined
                ? undefined
                : (fresh, className) =>
                    host.Source === undefined ? null : (
                      <host.Source
                        target={host.target}
                        space={page.space.space}
                        online={host.online}
                        otherwise={fresh}
                        className={className}
                      />
                    )
            }
          />
        );
      case "record":
        return (
          <EngineRecordFields
            key={block.id}
            look={block}
            edit={page.about?.can.find((one) => one.id === "edit")}
            host={host}
            kit={kit}
            acts={acts}
          />
        );
      case "list":
        return short ? (
          <EngineShortList
            key={`short/${block.id}`}
            look={block}
            page={page}
            host={host}
            context={context}
            kit={listKit}
            acts={acts}
            said={said}
            landed={landed?.id}
            named={stack.named.has(block.id)}
            onShowAll={() => setOpened(block.id)}
          />
        ) : (
          narrowed(block, narrow)
        );
      case "tabs":
        return list(tabs.shown(block), narrow, block.id, {
          row: block,
          held: tabs.held[block.id],
          pick: (id, { search }) => {
            tabs.pick(block.id, id);
            setWords(search === undefined ? undefined : { list: id, start: { search } });
          },
        });
    }
  };
  return {
    // What it says of itself changes with the tap; its buttons, once it is saved.
    look: ahead === null ? look : { ...look, head: spaceLook(ahead, context).head },
    acts,
    draw,
    context,
    can: stacked && only?._tag === "list" ? avalonTabActs(look.can, only) : tabs.can,
    places: alone.length > 0 ? alone : every,
    /** Several lists stand under each other, each with its first rows. */
    short,
    totals: held === 0 ? undefined : { all: allTotals, show: setAllTotals },
    /** Back to all of the page, while one of its lists is all there is. */
    leave: alone.length > 0 ? () => setOpened(null) : null,
  };
}

function ReadyPage(props: {
  readonly page: AvalonEnginePageView;
  readonly readTime: string | null;
  readonly host: EngineHost;
  readonly main: boolean;
  readonly notice?: React.ReactNode;
  readonly place?: EnginePlaceBar | undefined;
  readonly pane: React.ReactNode;
  readonly openId: string | null;
}) {
  const { page, host } = props;
  const m = useMessages();
  const gt = useGT();
  const { look, acts, draw, context, can, places, short, totals, leave } = useEngineScreen(
    page,
    host,
    props.openId,
    props.place !== undefined && props.place.tabs.length > 0,
  );
  const unused = avalonUnused(page, context);
  const adds = [can.main, ...can.more];
  const first = unused?.add ?? null;
  const ordered = adds.filter((one) => first === null || one !== first);
  const [isPaidOpen, setPaidOpen] = useState(false);
  /** The words looked for in all of the page's lists; null while its search is closed. */
  const [words, setWords] = useState<string | null>(null);
  const name = props.place?.name ?? look.title;
  const searches = short && unused === null && host.made !== true;
  const looksFor = searches ? words : null;
  const { ownMail } = page.space;
  const mine = avalonPaidMyself(page, m);
  const paid =
    ownMail === undefined || host.WhatIPaid === undefined
      ? []
      : [
          {
            key: "what-i-paid",
            label: m(AVALON_ENGINE_MAIL_COPY.whatIPaid),
            icon: ReceiptTextIcon,
            run: () => setPaidOpen(true),
          },
        ];
  const actions = ordered.flatMap((one) =>
    one === null || host.made === true
      ? []
      : [
          {
            key: `${one.kind}:${one.id}`,
            label: one.label,
            icon: ACTION_ICONS[avalonActDoes(one, avalonStagesOf(page.space, one.kind), undefined)],
            disabled: !host.online || !host.may || page.space.paused,
            run: () => void acts.run(one, undefined),
          },
        ],
  );
  // Another way to add the same, so it stands right under it.
  const under = actions.findIndex((one) => one.key === `${ownMail}:add`) + 1 || actions.length;
  const entries = [...actions.slice(0, under), ...paid, ...actions.slice(under)];
  const drawn = leave === null ? look.blocks : places;
  const wide = !short && drawn.some((one) => one._tag === "list" && one.view === "board");
  /** It says where the records are from on top of it, in place of who changed them last. */
  const hasPanel = drawn.some((one) => one._tag === "panel");
  return (
    <>
      <EngineHeader
        name={name}
        loading={false}
        over={
          props.pane === null
            ? undefined
            : {
                always: props.main,
                back: () => closeRecord(host, props.openId),
                to: host.under,
              }
        }
      >
        {searches ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Search ${name}`}
            title={gt`Search`}
            aria-pressed={words !== null}
            onClick={() => setWords(words === null ? "" : null)}
          >
            <SearchIcon />
          </Button>
        ) : null}
        {/* A Space nobody has used shows its first button in the page, and a draft its next step. */}
        {entries.length === 0 ? null : (
          <AddButton entries={entries} primary={first === null && props.notice === undefined} />
        )}
        {host.Manage === undefined ? null : (
          <host.Manage
            reviews={host.reviews}
            target={host.target}
            space={page.space}
            zone={host.zone}
            online={host.online}
            may={host.may}
            // A list takes itself out, from its own menu.
            exports={!page.blocks.some((one) => one._tag === "list")}
            totals={unused === null ? totals : undefined}
          />
        )}
      </EngineHeader>
      <EnginePlaceTabs
        place={props.place}
        className={
          props.pane === null ? undefined : props.main ? "hidden" : "@max-[62rem]/space:hidden"
        }
      />
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            props.pane !== null
              ? props.main
                ? "hidden"
                : "hidden @min-[62rem]/space:flex"
              : "flex",
          )}
        >
          {/* A list opened by itself starts at its top. */}
          <SpaceCanvas key={leave === null ? "page" : "list"} wide={wide}>
            {leave === null ? props.notice : null}
            <PageNotes host={host} readTime={props.readTime} space={page.space} />
            {host.Source === undefined || (hasPanel && page.about === undefined) ? null : (
              <host.Source target={host.target} space={page.space.space} online={host.online} />
            )}
            {leave === null ? null : <BackTo title={look.title} onBack={leave} />}
            {looksFor === null ? null : (
              <EngineStackSearch
                host={host}
                page={page}
                context={context}
                name={name}
                text={looksFor}
                openId={props.openId}
                onText={setWords}
                onClose={() => setWords(null)}
              />
            )}
            {unused === null && (looksFor ?? "").trim() === ""
              ? avalonPageHolds(places).map((block) => draw(block, props.pane !== null))
              : null}
            {unused === null ? null : (
              <AvalonWorkNotice
                title={unused.title}
                {...(unused.detail === null ? {} : { detail: unused.detail })}
                action={
                  first === null || host.made === true ? undefined : (
                    <Button
                      disabled={!host.online || !host.may || page.space.paused}
                      onClick={() => void acts.run(first, undefined)}
                    >
                      <PlusIcon />
                      {first.label}
                    </Button>
                  )
                }
              />
            )}
          </SpaceCanvas>
        </div>
        {props.pane}
      </div>
      {acts.dialog}
      {host.WhatIPaid === undefined || ownMail === undefined ? null : (
        <host.WhatIPaid
          target={host.target}
          space={page.space}
          zone={host.zone}
          online={host.online}
          may={host.may}
          open={isPaidOpen}
          onOpenChange={setPaidOpen}
          onRecord={(id) => {
            setPaidOpen(false);
            host.open({ id, kind: ownMail });
          }}
          onAddOne={
            mine === null
              ? undefined
              : () => {
                  setPaidOpen(false);
                  void acts.run(mine, undefined, m(AVALON_ENGINE_MAIL_COPY.owedToYou));
                }
          }
        />
      )}
    </>
  );
}

function PageNotes(props: {
  readonly host: EngineHost;
  readonly readTime: string | null;
  readonly space: AvalonEngineCard;
}) {
  const gt = useGT();
  const m = useMessages();
  const { host, readTime: time } = props;
  return (
    <>
      {host.online ? null : (
        <Alert variant="info">
          <AlertDescription>
            {time === null
              ? gt`You're offline. You can read this page, and change it when you're back.`
              : gt`You're offline. This is how it was at ${time}.`}
          </AlertDescription>
        </Alert>
      )}
      {props.space.paused ? (
        <Alert variant="warning">
          <AlertDescription>{m(AVALON_ENGINE_PAGE_COPY.pausedReadOnly)}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

/** Closes the open record and gives the keyboard back to its row. */
function closeRecord(host: EngineHost, id: string | null, how?: EngineOpening) {
  host.open(null, how);
  if (id !== null)
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-avalon-row="${CSS.escape(id)}"]`)?.focus(),
    );
}

const focusOnMount = (node: HTMLElement | null) => node?.focus();

/** One record: what it is and where it stands, what to do next, what it says, then what was said and done. */
function EngineRecordPage(props: {
  readonly readTime: string | null;
  readonly preview: boolean;
  readonly page: AvalonEnginePageView;
  readonly host: EngineHost;
  readonly main: boolean;
}) {
  const { page, host } = props;
  const gt = useGT();
  const m = useMessages();
  const row = page.about?.row;
  const { look, acts, draw, places, leave } = useEngineScreen(page, host, null, false);
  const { title } = look;
  const kindCard = page.space.kinds.find((one) => one.kind === row?.kind);
  const stages = kindCard?.stages ?? [];
  const previewOnly = props.preview || host.made === true;
  const prints = previewOnly || !host.online ? [] : (page.about?.prints ?? []);
  const placed = avalonPrintsPlaced(prints, stages, page.about?.stage);
  const [printing, setPrinting] = useState<AvalonEnginePrintOption | null>(null);
  const [pinning, setPinning] = useState(false);
  const stream = useEngineStream(host, previewOnly ? null : (row?.id ?? null), page.seq);
  const run = (one: AvalonEngineDoable) => void acts.run(one, one.id === "add" ? undefined : row);
  const { back, main, more } = look.can;
  const sending = useAvalonSendPage(host.target, {
    space: page.space.space,
    record: row?.id,
    option: placed.button,
    seq: page.seq,
  });
  // Sending holds the page too, so its own button gives way to that and waits in the menu.
  const toPrint = sending === null ? placed.button : null;
  const inMenu = sending === null ? placed.menu : prints;
  const hasRow = main !== null || back !== null || placed.button !== null;
  const isSaving = acts.busy !== null || (row !== undefined && acts.ahead(row) !== null);
  const disabled = !host.online || !host.may || isSaving || page.space.paused;
  const close = () => closeRecord(host, row?.id ?? null);
  const menu = previewOnly ? null : (
    <EngineMore
      title={title}
      can={more}
      row={row ?? null}
      stage={page.about?.stage}
      disabled={disabled}
      size="icon-sm"
      onRun={run}
      prints={inMenu}
      solePrint={prints.length === 1}
      stages={stages}
      {...(kindCard === undefined ? {} : { kindLabel: kindCard.one })}
      onPrint={setPrinting}
      onPin={!host.online || row === undefined ? undefined : () => setPinning(true)}
      onTalk={stream.talk}
      changes={stream.changes}
    />
  );
  return (
    <div
      ref={focusOnMount}
      tabIndex={-1}
      className={cn(
        "flex flex-col gap-6 px-5 pt-5 pb-8 outline-none sm:px-6",
        props.main && "mx-auto w-full max-w-3xl",
      )}
      data-engine-record={row?.id}
      aria-busy={props.preview}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement
        )
          return;
        event.preventDefault();
        close();
      }}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-2">
          {props.main || host.under === undefined ? null : (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              className="@max-[62rem]/space:hidden"
              aria-label={gt`Back to ${host.under}`}
              title={gt`Back to ${host.under}`}
              onClick={close}
            >
              <ArrowLeftIcon className="rtl:rotate-180" />
            </Button>
          )}
          <h2 className="min-w-0 flex-1 text-xl font-semibold tracking-tight text-foreground wrap-anywhere">
            {title}
          </h2>
          {/* With no button to press, the menu sits by the name. */}
          {hasRow ? null : menu}
          {/* Where the record covers the page, the page's own header leads back. */}
          {props.main ? null : (
            <span className="@max-[62rem]/space:hidden">
              <CloseRecord onClose={() => closeRecord(host, row?.id ?? null, { all: true })} />
            </span>
          )}
        </div>
        {look.head === null ? null : <EngineStands head={look.head} stages={stages} />}
        {hasRow ? (
          <div className="flex flex-wrap items-center gap-2">
            {sending === null ? null : (
              <Button
                size="sm"
                disabled={!host.online || sending.busy}
                aria-busy={sending.busy}
                title={sending.to}
                onClick={() =>
                  void sending.send().then((why) => {
                    if (why !== null) toastAvalonDone("", why);
                  })
                }
              >
                {sending.busy ? <Spinner /> : <MailIcon />}
                {m(AVALON_PRINT_COPY.send)}
              </Button>
            )}
            {main === null ? null : (
              <Button
                size="sm"
                variant={sending === null ? "default" : "outline"}
                disabled={disabled || avalonActIdle(main, page.about?.stage)}
                onClick={() => run(main)}
              >
                {avalonActLabel(main, m)}
              </Button>
            )}
            {back === null ? null : (
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => run(back)}>
                {avalonActLabel(back, m)}
              </Button>
            )}
            {toPrint === null ? null : (
              <Button size="sm" variant="outline" onClick={() => setPrinting(toPrint)}>
                <ACTION_ICONS.print />
                {avalonPrintLabel(toPrint, prints.length === 1, kindCard?.one, m)}
              </Button>
            )}
            {menu}
          </div>
        ) : null}
        {look.head === null ? null : <EngineKey head={look.head} />}
      </div>
      <PageNotes host={host} readTime={props.readTime} space={page.space} />
      {previewOnly || row === undefined || host.Source === undefined ? null : (
        <host.Source
          target={host.target}
          space={page.space.space}
          record={row.id}
          online={host.online}
        />
      )}
      {page.about?.unasked === undefined ? null : (
        <Alert variant="warning">
          <AlertDescription>{page.about.unasked}</AlertDescription>
        </Alert>
      )}
      {leave === null ? null : <BackTo title={title} onBack={leave} />}
      {places.map((block) => draw(block, true))}
      {previewOnly || row === undefined || leave !== null ? null : (
        <EngineStream host={host} record={row} space={page.space} stream={stream} />
      )}
      {props.preview ? (
        <AvalonWait aria-hidden>
          <Skeleton className="h-32 w-full" />
        </AvalonWait>
      ) : null}
      {stream.dialog(page.space, row)}
      {acts.dialog}
      {pinning && row !== undefined ? (
        <EnginePinDialog
          target={host.target}
          record={row.id}
          title={row.title}
          online={host.online}
          onClose={() => setPinning(false)}
        />
      ) : null}
      {row === undefined ? null : (
        <EnginePrintDialog
          target={host.target}
          space={page.space.space}
          recordId={row.id}
          option={printing}
          online={host.online}
          onClose={() => setPrinting(null)}
        />
      )}
    </div>
  );
}

/** From one list of a page back to all of it. */
function BackTo(props: { readonly title: string; readonly onBack: () => void }) {
  const gt = useGT();
  const { title } = props;
  return (
    <Button
      ref={focusOnMount}
      size="sm"
      variant="ghost-muted"
      className="-ms-2 self-start"
      onClick={props.onBack}
    >
      <ArrowLeftIcon className="rtl:rotate-180" />
      {gt`Back to ${title}`}
    </Button>
  );
}

function CloseRecord(props: { readonly onClose: () => void }) {
  const m = useMessages();
  return (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      aria-label={m(AVALON_SPACE_COPY.close)}
      onClick={props.onClose}
    >
      <XIcon />
    </Button>
  );
}
