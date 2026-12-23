import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinActsBeside } from "@t3tools/client-runtime/kin/engine/act";
import { KIN_LIST_QUERY, type KinListQuery } from "@t3tools/client-runtime/kin/engine/lists";
import {
  kinPageTabs,
  kinPageHolds,
  kinUnused,
  spaceLook,
  type KinBlockLook,
  type KinListLook,
  type KinLookContext,
  type KinTabsLook,
} from "@t3tools/client-runtime/kin/engine/spaceLook";
import {
  formatKinWhen,
  type KinEngineCard,
  type KinEngineDoable,
  type KinEnginePageView,
  type KinEnginePrintOption,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowLeftIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/utils";
import { hasDesktopWindowChrome } from "../kinDesktopWindow";
import { KinLoadFailed, KinWorkNotice } from "../KinWorkParts";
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
import { EngineLinksSheet } from "./EngineLinks";
import { EnginePrintDialog } from "./EnginePrint";
import { EngineRecordFields } from "./EngineRecord";
import { useEngineActs } from "./useEngineActs";

export type EnginePageState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly cause: unknown; readonly retry: () => void }
  /** Not there, or not this reader's to see: the same words for both. */
  | { readonly _tag: "gone" }
  /** A draft with mistakes in it has no page to draw yet. */
  | { readonly _tag: "blank"; readonly name: string }
  | {
      readonly _tag: "ready";
      readonly page: KinEnginePageView;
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
  const { state, record, host, place } = props;
  const home = state._tag === "ready" ? state.page : null;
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
  const gt = useGT();
  const m = useMessages();
  const { state } = props;
  if (state._tag === "failed")
    return (
      <div className={cn("mx-auto w-full max-w-3xl", props.pane !== true && "p-4")}>
        <KinLoadFailed
          what={m(KIN_SPACE_COPY.loadFailed)}
          cause={state.cause}
          onRetry={state.retry}
          className="w-full"
        />
      </div>
    );
  if (state._tag === "gone")
    return (
      <KinWorkNotice
        title={props.pane === true ? gt`This isn't here any more` : m(KIN_SPACE_COPY.noAccessTitle)}
        detail={
          props.pane === true
            ? gt`It was removed, or it's no longer shared with you.`
            : m(KIN_SPACE_COPY.goneDetail)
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
  const label = props.name ?? gt`Space`;
  const back = over?.to ?? label;
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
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
function useEngineScreen(page: KinEnginePageView, host: EngineHost, openId: string | null) {
  const m = useMessages();
  const locale = useLocale();
  const context: KinLookContext = { now: host.now, zone: host.zone, locale, m };
  const look = spaceLook(page, context);
  const own = page.blocks.filter((one) => one._tag === "list");
  const said = new Set(
    look.blocks.flatMap((one) =>
      one._tag === "figures" ? one.items.flatMap(({ text }) => text ?? []) : [],
    ),
  );
  const kit = useEngineKit(host, openId);
  const acts = useEngineActs({
    host,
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
  const list = (
    block: KinListLook,
    narrow: boolean,
    tabs?: { readonly start: KinListQuery; readonly shown: Omit<EngineTabs, "current"> },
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
      start={tabs?.start}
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
          tabs={tabs === undefined ? undefined : { ...tabs.shown, current: block.id }}
        />
      )}
    </host.ListRead>
  );
  const draw = (block: KinBlockLook | KinTabsLook, narrow: boolean) => {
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
        return list(block, narrow);
      case "tabs":
        return (
          <TabbedLists key={block.id} look={block} list={(one, tabs) => list(one, narrow, tabs)} />
        );
    }
  };
  return { look, acts, draw, context };
}

/** One of several lists at a time. The words typed stay when the reader goes to another. */
function TabbedLists(props: {
  readonly look: KinTabsLook;
  readonly list: (
    look: KinListLook,
    tabs: { readonly start: KinListQuery; readonly shown: Omit<EngineTabs, "current"> },
  ) => React.ReactNode;
}) {
  const { lists, open } = props.look;
  const [picked, setPicked] = useState<{ readonly id: string; readonly start: KinListQuery }>();
  // An empty first tab gives way to one that holds something, once: a tab never changes underfoot.
  const [opened] = useState(() => {
    const first = lists.find((one) => one.id === open);
    return (first?.count === 0 ? lists.find((one) => one.count > 0)?.id : undefined) ?? open;
  });
  const shown =
    lists.find((one) => one.id === picked?.id) ??
    lists.find((one) => one.id === opened) ??
    lists.find((one) => one.id === open);
  return shown === undefined
    ? null
    : props.list(shown, {
        start: picked?.start ?? KIN_LIST_QUERY,
        shown: {
          lists: lists.map((one) => ({ id: one.id, label: one.label, count: one.block.count })),
          pick: (id, { search }) =>
            setPicked({ id, start: search === undefined ? KIN_LIST_QUERY : { search } }),
        },
      });
}

function ReadyPage(props: {
  readonly page: KinEnginePageView;
  readonly readAt: number | null;
  readonly host: EngineHost;
  readonly main: boolean;
  readonly notice?: React.ReactNode;
  readonly place?: EnginePlaceBar | undefined;
  readonly pane: React.ReactNode;
  readonly openId: string | null;
}) {
  const { page, host } = props;
  const { look, acts, draw, context } = useEngineScreen(page, host, props.openId);
  const unused = kinUnused(page, context);
  const adds = [look.can.main, ...look.can.more];
  const first = unused?.add ?? null;
  const ordered = adds.filter((one) => first === null || one !== first);
  const entries = ordered.flatMap((one) =>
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
              ? kinPageHolds(kinPageTabs(look)).map((block) => draw(block, props.pane !== null))
              : null}
            {unused === null ? null : (
              <KinWorkNotice
                title={unused.title}
                detail={unused.detail}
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
    </>
  );
}

function PageNotes(props: {
  readonly host: EngineHost;
  readonly readAt: number | null;
  readonly space: KinEngineCard;
}) {
  const gt = useGT();
  const { host, readAt } = props;
  const time = readAt === null ? null : formatKinWhen(readAt, "time", { zone: host.zone });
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
          <AlertDescription>
            {gt`This Space is paused. You can read it, but nothing can be changed.`}
          </AlertDescription>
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
      document.querySelector<HTMLElement>(`[data-kin-row="${CSS.escape(id)}"]`)?.focus(),
    );
}

const focusOnMount = (node: HTMLDivElement | null) => node?.focus();

/** One record: where it stands, what to do next, what belongs to it, then its own fields. */
function EngineRecordPage(props: {
  readonly page: KinEnginePageView;
  readonly host: EngineHost;
  readonly main: boolean;
}) {
  const { page, host } = props;
  const gt = useGT();
  const row = page.about?.row;
  const { look, acts, draw } = useEngineScreen(page, host, null);
  const { title } = look;
  const kindCard = page.space.kinds.find((one) => one.kind === row?.kind);
  const stages = kindCard?.stages ?? [];
  const prints = host.made === true || !host.online ? [] : (page.about?.prints ?? []);
  const [printing, setPrinting] = useState<KinEnginePrintOption | null>(null);
  const [pinning, setPinning] = useState(false);
  const [linking, setLinking] = useState(false);
  const run = (one: KinEngineDoable) => void acts.run(one, one.id === "add" ? undefined : row);
  const { main } = look.can;
  const edit = host.made === true ? undefined : look.can.more.find((one) => one.id === "edit");
  const more = look.can.more.filter((one) => one.id !== "edit");
  const disabled = !host.online || !host.may || acts.busy !== null || page.space.paused;
  const close = () => closeRecord(host, row?.id ?? null);
  const beside = kinActsBeside(more);
  // With no move to make, the menu sits by the name.
  const bare = host.made === true || (main === null && more.every((one) => one.id === "reverse"));
  const menu = (
    <EngineMore
      title={title}
      can={more.filter((one) => !beside.includes(one))}
      row={row ?? null}
      disabled={disabled}
      size="icon-sm"
      onRun={run}
      prints={prints}
      lastStage={stages.at(-1)?.id}
      {...(kindCard === undefined ? {} : { kindLabel: kindCard.one })}
      onPrint={setPrinting}
      onLinks={
        host.made === true || page.about?.links !== true ? undefined : () => setLinking(true)
      }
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
              <Button size="sm" disabled={disabled} onClick={() => run(main)}>
                {main.label}
              </Button>
            )}
            {beside.map((one) => (
              <Button
                key={`${one.kind}:${one.id}`}
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => run(one)}
              >
                {one.label}
              </Button>
            ))}
            {menu}
          </div>
        )}
      </div>
      <PageNotes host={host} readAt={null} space={page.space} />
      {kinPageTabs(look).map((block) => draw(block, true))}
      {host.made === true || row === undefined ? null : (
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
      {row === undefined || page.about?.links !== true ? null : (
        <EngineLinksSheet
          target={host.target}
          space={page.space.space}
          record={row.id}
          zone={host.zone}
          online={host.online}
          open={linking}
          onClose={() => setLinking(false)}
        />
      )}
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
      aria-label={m(KIN_SPACE_COPY.close)}
      onClick={props.onClose}
    >
      <XIcon />
    </Button>
  );
}
