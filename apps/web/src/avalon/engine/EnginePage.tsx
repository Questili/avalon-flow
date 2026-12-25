import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonActIdle,
  avalonActLabel,
  avalonActsBeside,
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
import {
  formatAvalonWhen,
  type AvalonEngineCard,
  type AvalonEngineDoable,
  type AvalonEnginePageView,
  type AvalonEnginePrintOption,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowLeftIcon, PencilIcon, PlusIcon, ReceiptTextIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/utils";
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import { AvalonBackToChat } from "../AvalonBackToChat";
import { AvalonLoadFailed, AvalonWorkNotice } from "../AvalonWorkParts";
import { AddButton } from "../space/AddButton";
import { SpaceCanvas, SpacePane } from "../space/SpaceCanvas";
import { SPACE_CANVAS, SPACE_VARS, SpaceRowSkeletons } from "../space/surfaces";
import { EngineBars, EngineFigures, EngineHead, EngineMore } from "./EngineBlocks";
import { useEngineKit, withEngineTick } from "./engineDrawn";
import type { EngineHost, EngineOpening } from "./engineHost";
import { EngineList, type EngineTabs } from "./EngineList";
import { EngineNotes } from "./EngineNotes";
import { EnginePlaceTabs, type EnginePlaceBar } from "./EnginePlace";
import { EnginePinDialog } from "./EnginePin";
import { EnginePrintDialog } from "./EnginePrint";
import { EngineRecordFields } from "./EngineRecord";
import { EngineTabRow } from "./EngineTabRow";
import { useEngineActs } from "./useEngineActs";
import { useAvalonPageTitle } from "../avalonPageTitle";

export type EnginePageState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly cause: unknown; readonly retry: () => void }
  /** Not there, or not this reader's to see: the same words for both. */
  | { readonly _tag: "gone" }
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
  readonly host: EngineHost;
  /** A record opens as the whole page, as this reader's chats do. */
  readonly main: boolean;
  /** Above the page, such as what a draft says about itself. */
  readonly notice?: React.ReactNode;
  /** The one place this Space is part of, or its own pages. */
  readonly place?: EnginePlaceBar | undefined;
}) {
  const { state, record, place } = props;
  const home = state._tag === "ready" ? state.page : null;
  const { now, zone } = props.host;
  const host = { ...props.host, now: avalonEngineNow(home?.today, now, zone) };
  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)}
      style={SPACE_VARS}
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
        <ReadyPage
          key={`${home.space.space}:${home.screen.id}`}
          {...props}
          page={home}
          readAt={state._tag === "ready" ? state.readAt : null}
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
                      <span className="max-lg:hidden">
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
            : m(AVALON_SPACE_COPY.goneDetail)
        }
      />
    );
  return props.pane === true ? (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-32 w-full" />
    </div>
  ) : (
    // What any Space's page may be: its numbers, then rows. Its real shape isn't known yet.
    <SpaceCanvas>
      <div aria-hidden className="flex flex-col gap-8">
        <Skeleton className="h-20 w-full" />
        <div className="flex flex-col gap-3">
          <Skeleton className="h-7 w-56" />
          <SpaceRowSkeletons rows={5} />
        </div>
      </div>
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
          <span className={over.always ? undefined : "lg:hidden"}>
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
          over !== undefined && (over.always ? "hidden" : "max-lg:hidden"),
        )}
      >
        {props.children}
      </div>
    </WorkspacePageHeader>
  );
}

/** What a page and a record share: its look, its lists as narrowed, and everything done on it. */
function useEngineScreen(
  page: AvalonEnginePageView,
  host: EngineHost,
  openId: string | null,
  /** Whether the Space's own row of tabs stands above it. */
  tabbed: boolean,
) {
  const m = useMessages();
  const locale = useLocale();
  const context: AvalonLookContext = { now: host.now, zone: host.zone, locale, m };
  const look = spaceLook(page, context);
  const own = page.blocks.filter((one) => one._tag === "list");
  const said = new Set(
    look.blocks.flatMap((one) =>
      one._tag === "figures" ? one.items.flatMap(({ text }) => text ?? []) : [],
    ),
  );
  const kit = useEngineKit(host, openId);
  const [landed, setLanded] = useState<AvalonLanded | null>(null);
  const tabs = useAvalonPageTabs(look, page.seq, landed);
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
  const listKit = withEngineTick(kit, {
    busy: acts.busy,
    disabled: !host.online || !host.may || host.made === true || page.space.paused,
    toggle: (row, column, on) =>
      void acts.send(
        [
          {
            do: "edit",
            id: row.id,
            rev: row.row.rev,
            with: { [column.name]: column.type._tag === "yesno" ? on : on ? "yes" : "no" },
          },
        ],
        row.row,
      ),
  });
  // A record's first button stands in sight; its others wait in a menu, so lists keep their own.
  const buttons = (
    page.about === undefined ? [look.can.main, ...look.can.more] : [look.can.main]
  ).filter((one) => one !== null);
  const every = avalonPageTabs(look);
  /** One of a record's lists, opened as all there is to the page. */
  const [opened, setOpened] = useState<string | null>(null);
  const alone = every.filter((one) =>
    one._tag === "tabs" ? one.lists.some(({ id }) => id === opened) : one.id === opened,
  );
  const glance = alone.length > 0 ? new Map<string, number>() : avalonPageGlance(look, every);
  const list = (
    block: AvalonListLook,
    narrow: boolean,
    /** Where on the page it is: one of several lists there, or its own. */
    place: string,
    beside?: Omit<EngineTabs, "current" | "quiet">,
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
          addShown={buttons.some((one) => one.id === "add" && one.kind === block.block.kind)}
          said={said}
          tabs={beside === undefined ? undefined : { ...beside, current: block.id, quiet: tabbed }}
          landed={landed?.id}
          glance={glance.get(place)}
          onShowAll={() => setOpened(block.id)}
        />
      )}
    </host.ListRead>
  );
  const draw = (block: AvalonBlockLook | AvalonTabsLook, narrow: boolean): React.ReactNode => {
    switch (block._tag) {
      case "figures":
        return <EngineFigures key={block.id} look={block} />;
      case "bars": {
        const raw = page.blocks.find((one) => one._tag === "bars" && one.id === block.id);
        return raw?._tag === "bars" ? <EngineBars key={block.id} block={raw} /> : null;
      }
      case "record":
        return (
          <EngineRecordFields
            key={block.id}
            look={block}
            seq={page.seq}
            edits={page.about?.can.some((one) => one.id === "edit") === true}
            host={host}
            kit={kit}
            acts={acts}
          />
        );
      case "list":
        return list(block, narrow, block.id);
      case "tabs": {
        const chart = tabs.chart(block);
        if (chart !== undefined)
          return (
            <div key={chart.id} className="flex min-w-0 flex-col gap-3">
              <EngineTabRow
                tabs={block}
                current={chart.id}
                quiet={tabbed}
                onPick={(id) => tabs.pick(block.id, id)}
              />
              {draw(chart, narrow)}
            </div>
          );
        return list(tabs.shown(block), narrow, block.id, {
          row: block,
          pick: (id, { search }) => {
            tabs.pick(block.id, id);
            setWords(search === undefined ? undefined : { list: id, start: { search } });
          },
        });
      }
    }
  };
  return {
    look,
    acts,
    draw,
    context,
    can: tabs.can,
    places: alone.length > 0 ? alone : every,
    /** Back to all of the record, while one of its lists is all there is. */
    leave: alone.length > 0 ? () => setOpened(null) : null,
  };
}

function ReadyPage(props: {
  readonly page: AvalonEnginePageView;
  readonly readAt: number | null;
  readonly host: EngineHost;
  readonly main: boolean;
  readonly notice?: React.ReactNode;
  readonly place?: EnginePlaceBar | undefined;
  readonly pane: React.ReactNode;
  readonly openId: string | null;
}) {
  const { page, host } = props;
  const m = useMessages();
  const { look, acts, draw, context, can, places } = useEngineScreen(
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
  const { ownMail } = page.space;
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
            disabled: !host.online || !host.may || page.space.paused,
            run: () => void acts.run(one, undefined),
          },
        ],
  );
  // Another way to add the same, so it stands right under it.
  const under = actions.findIndex((one) => one.key === `${ownMail}:add`) + 1 || actions.length;
  const entries = [...actions.slice(0, under), ...paid, ...actions.slice(under)];
  const wide = look.blocks.some((one) => one._tag === "list" && one.view === "board");
  return (
    <>
      <EngineHeader
        name={props.place?.name ?? look.title}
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
        {/* A Space nobody has used shows its first button in the page, and a draft its next step. */}
        {entries.length === 0 ? null : (
          <AddButton entries={entries} primary={first === null && props.notice === undefined} />
        )}
        {host.Manage === undefined ? null : (
          <host.Manage
            target={host.target}
            space={page.space}
            zone={host.zone}
            online={host.online}
            may={host.may}
          />
        )}
      </EngineHeader>
      <EnginePlaceTabs
        place={props.place}
        className={props.pane === null ? undefined : props.main ? "hidden" : "max-lg:hidden"}
      />
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            props.pane !== null ? (props.main ? "hidden" : "hidden lg:flex") : "flex",
          )}
        >
          <SpaceCanvas wide={wide}>
            {props.notice}
            <PageNotes host={host} readAt={props.readAt} space={page.space} />
            {unused === null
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
        />
      )}
    </>
  );
}

function PageNotes(props: {
  readonly host: EngineHost;
  readonly readAt: number | null;
  readonly space: AvalonEngineCard;
}) {
  const gt = useGT();
  const m = useMessages();
  const { host, readAt } = props;
  const time = readAt === null ? null : formatAvalonWhen(readAt, "time");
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

const focusOnMount = (node: HTMLDivElement | null) => node?.focus();

/** One record: where it stands, what to do next, what belongs to it, then its own fields. */
function EngineRecordPage(props: {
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
  const prints = host.made === true || !host.online ? [] : (page.about?.prints ?? []);
  const [printing, setPrinting] = useState<AvalonEnginePrintOption | null>(null);
  const [pinning, setPinning] = useState(false);
  const run = (one: AvalonEngineDoable) => void acts.run(one, one.id === "add" ? undefined : row);
  const idle = (one: AvalonEngineDoable) => avalonActIdle(one, page.about?.stage);
  const { main } = look.can;
  const edit = host.made === true ? undefined : look.can.more.find((one) => one.id === "edit");
  const more = look.can.more.filter((one) => one.id !== "edit");
  const disabled = !host.online || !host.may || acts.busy !== null || page.space.paused;
  const close = () => closeRecord(host, row?.id ?? null);
  const beside = avalonActsBeside(more);
  // With no move to make, the menu sits by the name.
  const bare = host.made === true || (main === null && more.every((one) => one.id === "reverse"));
  const menu = (
    <EngineMore
      title={title}
      can={more.filter((one) => !beside.includes(one))}
      row={row ?? null}
      stage={page.about?.stage}
      disabled={disabled}
      size="icon-sm"
      onRun={run}
      prints={prints}
      lastStage={stages.at(-1)?.id}
      {...(kindCard === undefined ? {} : { kindLabel: kindCard.one })}
      onPrint={setPrinting}
      onPin={
        host.made === true || !host.online || row === undefined ? undefined : () => setPinning(true)
      }
    />
  );
  return (
    <div
      ref={focusOnMount}
      tabIndex={-1}
      className={cn(
        "flex flex-col gap-8 px-5 pt-5 pb-8 outline-none sm:px-6",
        props.main && "mx-auto w-full max-w-3xl",
      )}
      data-engine-record={row?.id}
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
              className="max-lg:hidden"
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
          {edit === undefined ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              aria-label={edit.label}
              onClick={() => run(edit)}
            >
              <PencilIcon />
              {gt`Edit`}
            </Button>
          )}
          {bare && host.made !== true ? menu : null}
          {/* Where the record covers the page, the page's own header leads back. */}
          {props.main ? null : (
            <span className="max-lg:hidden">
              <CloseRecord onClose={() => closeRecord(host, row?.id ?? null, { all: true })} />
            </span>
          )}
        </div>
        {look.head === null ? null : <EngineHead head={look.head} stages={stages} />}
        {bare ? null : (
          <div className="flex flex-wrap items-center gap-2">
            {main === null ? null : (
              <Button size="sm" disabled={disabled || idle(main)} onClick={() => run(main)}>
                {avalonActLabel(main, m)}
              </Button>
            )}
            {beside.map((one) => (
              <Button
                key={`${one.kind}:${one.id}`}
                size="sm"
                variant="outline"
                disabled={disabled || idle(one)}
                onClick={() => run(one)}
              >
                {avalonActLabel(one, m)}
              </Button>
            ))}
            {menu}
          </div>
        )}
      </div>
      <PageNotes host={host} readAt={null} space={page.space} />
      {page.about?.unasked === undefined ? null : (
        <Alert variant="warning">
          <AlertDescription>{page.about.unasked}</AlertDescription>
        </Alert>
      )}
      {leave === null ? null : (
        <Button size="sm" variant="ghost-muted" className="-ms-2 self-start" onClick={leave}>
          <ArrowLeftIcon className="rtl:rotate-180" />
          {gt`Back to ${title}`}
        </Button>
      )}
      {places.map((block) => draw(block, true))}
      {host.made === true || row === undefined || leave !== null ? null : (
        <EngineNotes host={host} record={row} space={page.space} />
      )}
      {acts.dialog}
      {pinning && row !== undefined ? (
        <EnginePinDialog
          target={host.target}
          record={row.id}
          title={title}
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
