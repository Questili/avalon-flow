import {
  KIN_SPACE_COPY,
  kinSpaceAmount,
  kinSpaceBlockTitle,
  kinSpaceListView,
  kinSpaceMorph,
  kinSpaceMorphs,
  kinSpaceValueText,
  type KinSpaceMorph,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  formatKinWhen,
  kinSpaceAggregate,
  kinSpaceCurrencyOf,
  type KinSpaceOp,
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceSourceRows,
  kinSpaceValueKey,
  type KinRecordKey,
  type KinSpaceActions,
  type KinSpaceBlock,
  type KinSpaceContainer,
  type KinSpaceField,
  type KinSpaceFigure,
  type KinSpaceList,
  type KinSpaceListBlock,
  type KinSpacePage as KinSpacePageDef,
  type KinSpaceRecordBlock,
  type KinSpaceRow,
  type KinSpaceValue,
  type KinSpaceValues,
  type KinSpaceView,
} from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react";
import { EllipsisIcon, LayoutPanelTopIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { RenderErrorBoundary } from "../components/RenderErrorBoundary";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { cn, randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { kinClient, retryKinAccess } from "./kinClient";
import { toastKinDone, toastKinUndo } from "./kinUndoToast";
import {
  KinLoadFailed,
  KinWorkNotice,
  KinWorkPrivateMark,
  KinWorkRowSkeletons,
} from "./KinWorkParts";
import { useNowMinuteMs } from "./useKinClock";
import { useKinSpace, useKinSpaceSend } from "./useKinSpace";
import type { KinWorkTarget } from "./useKinWork";

const DRAG_TYPE = "application/x-kin-space-row";
const UNDO_FOR = 10_000;

type Send = ReturnType<typeof useKinSpaceSend>;
type Messages = ReturnType<typeof useMessages>;

/** What every block is given: the space as this reader sees it, and the ways to change it. */
interface Kit {
  readonly view: KinSpaceView;
  readonly m: Messages;
  readonly text: (
    field: KinSpaceField | undefined,
    value: KinSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly now: number;
  /** The open page's record, for `$param.key`. */
  readonly param: string | undefined;
  /** The definition is being saved; changing it waits for it to come back. */
  readonly settling: boolean;
  readonly reshape: (op: KinSpaceOp | null) => void;
  readonly edit: (list: KinSpaceList, row: KinSpaceRow, values: KinSpaceValues) => Promise<boolean>;
  readonly send: Send;
  readonly openKey: KinRecordKey | null;
  readonly open: (page: string, key: KinRecordKey) => void;
}

/**
 * A space, drawn wholly from its stored definition: the first page beside the page a record
 * opens in. Nothing here knows which space it is; every block takes its records from its source.
 */
export function KinSpacePage(
  props: KinWorkTarget & {
    readonly space: string;
    readonly openPage: string | null;
    readonly openKey: KinRecordKey | null;
    readonly onOpen: (to: { readonly page: string; readonly key: KinRecordKey } | null) => void;
  },
) {
  const m = useMessages();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const state = useKinSpace(target, props.space);
  const send = useKinSpaceSend(target, props.space);
  const name = state._tag === "ready" ? state.value.body.name : "";
  const reload = () => {
    retryKinAccess(props.environmentId);
    appAtomRegistry.refresh(
      kinClient.spaceLive({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, space: props.space },
      }),
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WorkspacePageHeader electron={hasDesktopWindowChrome}>
        <WorkspaceBreadcrumb ariaLabel={name}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{name}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {state._tag === "ready" ? <SpaceLayoutMenu view={state.value} send={send} /> : null}
      </WorkspacePageHeader>
      {state._tag === "refused" ? (
        <KinWorkNotice
          title={m(KIN_SPACE_COPY.noAccessTitle)}
          detail={m(KIN_SPACE_COPY.noAccessDetail)}
        />
      ) : state._tag === "gone" ? (
        <KinWorkNotice title={m(KIN_SPACE_COPY.gone)} detail={m(KIN_SPACE_COPY.goneDetail)} />
      ) : state._tag === "failed" ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
          <KinLoadFailed
            what={m(KIN_SPACE_COPY.loadFailed)}
            cause={state.cause}
            onRetry={reload}
            className="w-full"
          />
          <BackToStarter send={send} then={reload} />
        </div>
      ) : state._tag === "loading" ? (
        <div className="mx-auto w-full max-w-3xl p-4">
          <KinWorkRowSkeletons />
        </div>
      ) : (
        <RenderErrorBoundary
          resetKeys={[state.value.rev]}
          fallback={
            <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
              <KinWorkNotice
                title={m(KIN_SPACE_COPY.drawFailed)}
                detail={m(KIN_SPACE_COPY.drawFailedDetail)}
              />
              <BackToStarter send={send} />
            </div>
          }
        >
          <SpaceBody {...props} view={state.value} send={send} />
        </RenderErrorBoundary>
      )}
    </div>
  );
}

function useKit(
  view: KinSpaceView,
  send: Send,
  open: {
    readonly openKey: KinRecordKey | null;
    readonly onOpen: (to: { readonly page: string; readonly key: KinRecordKey } | null) => void;
  },
): Omit<Kit, "param"> {
  const m = useMessages();
  const locale = useLocale();
  const now = useNowMinuteMs();
  const [sentRev, setSentRev] = useState(0);
  const day = (iso: string) => formatKinWhen(Date.parse(iso), "dateYear", { locale });
  return {
    view,
    m,
    now,
    send,
    text: (field, value) => kinSpaceValueText(view, field, value, { day, locale }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, locale),
    settling: sentRev > view.rev,
    reshape: (op) => {
      if (op === null) return;
      void send.shape({ rev: Math.max(view.rev, sentRev), ops: [op] }).then((out) => {
        const problem = shapeProblem(out);
        if (problem !== null || !out.ok || !out.value.ok) {
          toastKinDone("", problem);
          return;
        }
        setSentRev(out.value.rev);
        toastKinUndo({
          title: m(KIN_SPACE_COPY.changed),
          timeout: UNDO_FOR,
          undone: m(KIN_SPACE_COPY.undone),
          undo: async () => {
            const back = await send.shape({ undo: true });
            if (back.ok && back.value.ok) setSentRev(back.value.rev);
            return shapeProblem(back);
          },
        });
      });
    },
    edit: async (list, row, values) => {
      const out = await send.change({ _tag: "edit", list, key: row.key, rev: row.rev, values });
      if (!out.ok) toastKinDone("", out.problem);
      return out.ok;
    },
    openKey: open.openKey,
    open: (page, key) => open.onOpen({ page, key }),
  };
}

type ShapeSent = Awaited<ReturnType<Send["shape"]>>;
/** Why a layout change didn't save, in the host's words, or null when it did. */
const shapeProblem = (out: ShapeSent) =>
  !out.ok ? out.problem : out.value.ok ? null : (out.value.errors[0]?.message ?? null);

/** Says what this person's agent just changed in their layout, with Undo, once per change. */
function useAgentReceipt(view: KinSpaceView, send: Send) {
  const m = useMessages();
  const seen = useRef(view.rev);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a toast is outside React, and it says a change that arrived on the host's stream
  useEffect(() => {
    const last = view.history[0];
    if (view.rev <= seen.current) return;
    seen.current = view.rev;
    if (last === undefined || !last.agent || last.rev !== view.rev) return;
    toastKinUndo({
      title: `${last.by}: ${last.why ?? m(KIN_SPACE_COPY.changed)}`,
      timeout: UNDO_FOR,
      undone: m(KIN_SPACE_COPY.undone),
      undo: async () => shapeProblem(await send.shape({ undo: true })),
    });
  }, [view.rev, view.history, m, send]);
}

/** Back to the starter layout when theirs can't be loaded or drawn; Undo brings theirs back. */
function BackToStarter(props: { readonly send: Send; readonly then?: () => void }) {
  const m = useMessages();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() =>
        void props.send.shape({ restore: 0 }).then((out) => {
          const problem = shapeProblem(out);
          if (problem !== null) toastKinDone("", problem);
          else props.then?.();
        })
      }
    >
      {m(KIN_SPACE_COPY.reset)}
    </Button>
  );
}

/** This person's layout: Undo of their last change, and back to the starter one. */
function SpaceLayoutMenu(props: { readonly view: KinSpaceView; readonly send: Send }) {
  const m = useMessages();
  const { view, send } = props;
  useAgentReceipt(view, send);
  const shape = (change: { readonly undo: true } | { readonly restore: 0 }) =>
    void send.shape(change).then((out) => {
      const problem = shapeProblem(out);
      if (problem !== null || !out.ok || !out.value.ok) {
        toastKinDone("", problem);
        return;
      }
      toastKinUndo({
        title: m("restore" in change ? KIN_SPACE_COPY.backToStarter : KIN_SPACE_COPY.undone),
        timeout: UNDO_FOR,
        undone: m(KIN_SPACE_COPY.undone),
        undo: async () => shapeProblem(await send.shape({ undo: true })),
      });
    });
  return (
    <div className="ms-auto shrink-0">
      <Menu>
        <MenuTrigger
          render={
            <Button size="sm" variant="ghost-muted">
              <LayoutPanelTopIcon />
              <span className="hidden sm:inline">
                {m(view.from === "mine" ? KIN_SPACE_COPY.yours : KIN_SPACE_COPY.starter)}
              </span>
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuItem disabled={view.rev === 0} onClick={() => shape({ undo: true })}>
            {m(KIN_SPACE_COPY.undoLayout)}
          </MenuItem>
          <MenuItem disabled={view.from === "starter"} onClick={() => shape({ restore: 0 })}>
            {m(KIN_SPACE_COPY.reset)}
          </MenuItem>
          <MenuSeparator />
          <p className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">
            {m(KIN_SPACE_COPY.askAgent)}
          </p>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function SpaceBody(
  props: KinWorkTarget & {
    readonly view: KinSpaceView;
    readonly send: Send;
    readonly openPage: string | null;
    readonly openKey: KinRecordKey | null;
    readonly onOpen: (to: { readonly page: string; readonly key: KinRecordKey } | null) => void;
  },
) {
  const kit = useKit(props.view, props.send, props);
  const { body } = props.view;
  const home = body.pages.find((page) => page.param === undefined) ?? body.pages[0];
  const opened =
    props.openKey === null
      ? undefined
      : body.pages.find((page) => page.id === props.openPage && page.param === "key");
  return (
    <div className="flex min-h-0 flex-1">
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both",
          opened !== undefined && "hidden md:block",
        )}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-3 sm:p-5">
          {home === undefined ? null : (
            <PageBlocks page={home} kit={{ ...kit, param: undefined }} />
          )}
        </div>
      </div>
      {opened === undefined || props.openKey === null ? null : (
        <aside
          aria-label={kinSpaceBlockTitle({ ...opened, type: "container" })}
          className="flex min-h-0 w-full flex-col overflow-y-auto border-border bg-background md:w-[26rem] md:shrink-0 md:border-s"
        >
          <div className="flex justify-end px-2 pt-2">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={kit.m(KIN_SPACE_COPY.close)}
              onClick={() => props.onOpen(null)}
            >
              <XIcon />
            </Button>
          </div>
          <div className="flex flex-col gap-6 px-4 pb-6">
            <PageBlocks page={opened} kit={{ ...kit, param: props.openKey }} />
          </div>
        </aside>
      )}
    </div>
  );
}

function PageBlocks(props: { readonly page: KinSpacePageDef; readonly kit: Kit }) {
  const main = props.page.blocks.filter((block) => block.column !== "side");
  const side = props.page.blocks.filter((block) => block.column === "side");
  const draw = (block: KinSpaceBlock) => <Block key={block.id} block={block} kit={props.kit} />;
  return side.length === 0 ? (
    <>{main.map(draw)}</>
  ) : (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-col gap-6 lg:flex-[3]">{main.map(draw)}</div>
      <div className="flex min-w-0 flex-col gap-6 lg:flex-[2]">{side.map(draw)}</div>
    </div>
  );
}

function Block(props: { readonly block: KinSpaceBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  if (block.hidden === true) return null;
  switch (block.type) {
    case "container":
      return <ContainerBlock block={block} kit={kit} />;
    case "list":
      return <ListBlock block={block} kit={kit} />;
    case "figure":
      return <FigureBlock block={block} kit={kit} />;
    case "actions":
      return <ActionsBlock block={block} kit={kit} />;
    case "record":
      return <RecordBlock block={block} kit={kit} />;
    case "chart":
    case "slot":
      return (
        <section className="flex flex-col gap-2" data-kin-block={block.id}>
          <BlockHeader block={block} kit={kit} />
          <p className="px-1 text-sm text-muted-foreground">{kit.m(KIN_SPACE_COPY.notHere)}</p>
        </section>
      );
  }
}

function ContainerBlock(props: { readonly block: KinSpaceContainer; readonly kit: Kit }) {
  const { block, kit } = props;
  const row = block.direction === "row";
  return (
    <section className="flex min-w-0 flex-col gap-3" data-kin-block={block.id}>
      {block.title === undefined ? null : <BlockHeader block={block} kit={kit} />}
      <div className={cn("flex min-w-0 gap-3", row ? "flex-row flex-wrap" : "flex-col gap-6")}>
        {block.blocks.map((child) =>
          child.hidden === true ? null : (
            <div
              key={child.id}
              className={cn(
                "min-w-0",
                row && "min-w-40 flex-1 sm:max-w-sm",
                row && child.type === "figure" && child.groupBy !== undefined && "min-w-56",
              )}
            >
              <Block block={child} kit={kit} />
            </div>
          ),
        )}
      </div>
    </section>
  );
}

/**
 * A block's title, count and total, and for a data block its one-tap "Show as": only the shapes
 * its records fit. Everything else about a layout is asked of the person's agent.
 */
function BlockHeader(props: {
  readonly block: KinSpaceBlock;
  readonly kit: Kit;
  readonly count?: number;
  readonly total?: string | null;
}) {
  const { kit, block } = props;
  const { m, view } = kit;
  const title = kinSpaceBlockTitle(block);
  const data = block.type === "list" || block.type === "figure" ? block : null;
  const fields = data === null ? [] : kinSpaceListView(view, data.source.list).fields;
  const NAMES: Record<KinSpaceMorph, string> = {
    rows: m(KIN_SPACE_COPY.rows),
    table: m(KIN_SPACE_COPY.table),
    board: m(KIN_SPACE_COPY.board),
    calendar: m(KIN_SPACE_COPY.calendar),
    figure: m(KIN_SPACE_COPY.figure),
  };
  const morphs = fields.length === 0 ? [] : kinSpaceMorphs(fields);
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-2 px-1">
      <h2 className="min-w-0 truncate text-sm font-medium text-foreground">{title}</h2>
      {props.count === undefined ? null : (
        <Badge variant="outline" size="sm">
          {props.count}
        </Badge>
      )}
      {props.total === undefined || props.total === null ? null : (
        <span className="shrink-0 text-sm font-medium tabular-nums text-foreground">
          {props.total}
        </span>
      )}
      {data === null || morphs.length < 2 ? null : (
        <div className="ms-auto shrink-0">
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  disabled={kit.settling}
                  aria-label={`${m(KIN_SPACE_COPY.showAs)}: ${title}`}
                >
                  <EllipsisIcon />
                </Button>
              }
            />
            <MenuPopup align="end">
              <MenuGroup>
                <MenuGroupLabel>{m(KIN_SPACE_COPY.showAs)}</MenuGroupLabel>
                <MenuRadioGroup
                  value={data.type === "figure" ? "figure" : data.layout}
                  onValueChange={(next) =>
                    kit.reshape(kinSpaceMorph(view.body, block.id, next as KinSpaceMorph, fields))
                  }
                >
                  {morphs.map((to) => (
                    <MenuRadioItem key={to} value={to} closeOnClick>
                      {NAMES[to]}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
            </MenuPopup>
          </Menu>
        </div>
      )}
    </div>
  );
}

/** One way to name a group: a choice's name, a person's, or none. */
const groupName = (kit: Kit, field: KinSpaceField | undefined, value: string | null) =>
  kit.text(field, value) ?? kit.m(KIN_SPACE_COPY.none);

interface Drawn {
  readonly block: KinSpaceListBlock;
  readonly kit: Kit;
  readonly list: KinSpaceList;
  readonly fields: ReadonlyArray<KinSpaceField>;
  readonly groups: ReturnType<typeof kinSpaceGroups>;
  readonly sum: (rows: ReadonlyArray<KinSpaceRow>) => string | null;
}

const totalText = (
  kit: Kit,
  field: string | undefined,
  rows: ReadonlyArray<KinSpaceRow>,
): string | null =>
  // Nothing to add up, such as values this reader can't see, shows no total rather than a 0.
  field === undefined || rows.every((row) => kinSpaceValueKey(row.values[field]) === null)
    ? null
    : kinSpaceAggregate({ op: "sum", field }, rows)
        .map((one) => kit.amount(one.amount, one.currency))
        .join(" + ");

/** A block on a list this person can't read: its place, and why it is empty. */
function NotYours(props: { readonly block: KinSpaceBlock; readonly kit: Kit }) {
  return (
    <section className="flex flex-col gap-2" data-kin-block={props.block.id} data-kin-unread>
      <BlockHeader block={props.block} kit={props.kit} />
      <p className="px-1 text-sm text-muted-foreground">{props.kit.m(KIN_SPACE_COPY.notYours)}</p>
    </section>
  );
}

const reads = (kit: Kit, list: KinSpaceList) => kit.view.lists.some((one) => one.list === list);

function ListBlock(props: { readonly block: KinSpaceListBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  if (!reads(kit, block.source.list)) return <NotYours block={block} kit={kit} />;
  const { list, fields, rows, more } = kinSpaceListView(kit.view, block.source.list);
  const context = { me: kit.view.me, now: kit.now, param: kit.param };
  const kept = kinSpaceSourceRows(block.source, fields, rows, context);
  const layout = block.layout;
  const groupBy =
    layout === "board" ? (block.groupBy ?? fields.find(kinSpaceFits.group)?.name) : block.groupBy;
  const groups = kinSpaceGroups(block.source, fields, kept, groupBy, context);
  const drawn: Drawn = {
    block: groupBy === block.groupBy ? block : ({ ...block, groupBy } as KinSpaceListBlock),
    kit,
    list,
    fields,
    groups,
    sum: (some) => totalText(kit, block.total, some),
  };
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      data-kin-block={block.id}
      data-kin-layout={layout}
    >
      <BlockHeader block={block} kit={kit} count={kept.length} total={drawn.sum(kept)} />
      {kept.length === 0 && layout !== "board" ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">{kit.m(KIN_SPACE_COPY.nothing)}</p>
      ) : layout === "board" ? (
        <Board {...drawn} />
      ) : layout === "table" ? (
        <Table {...drawn} />
      ) : layout === "calendar" ? (
        <p className="px-1 text-sm text-muted-foreground">{kit.m(KIN_SPACE_COPY.notHere)}</p>
      ) : (
        <Rows {...drawn} />
      )}
      {more === 0 ? null : (
        <p className="px-1 text-xs text-muted-foreground">{kit.m(KIN_SPACE_COPY.more)}</p>
      )}
    </section>
  );
}

const fieldOf = (props: Drawn, name: string) => props.fields.find((field) => field.name === name);
const cell = (props: Drawn, row: KinSpaceRow, name: string) =>
  props.kit.text(fieldOf(props, name), row.values[name]);
const nameOf = (props: Drawn, row: KinSpaceRow) =>
  cell(props, row, props.block.columns[0] ?? "title") ?? row.key;
const restOf = (props: Drawn, row: KinSpaceRow) =>
  props.block.columns.slice(1).flatMap((name) => {
    const text = cell(props, row, name);
    return text === null ? [] : [{ name, text }];
  });
const openRow = (props: Drawn, row: KinSpaceRow) =>
  props.block.opens === undefined ? undefined : () => props.kit.open(props.block.opens!, row.key);

function Rows(props: Drawn) {
  const { block, kit, groups } = props;
  const groupField = block.groupBy === undefined ? undefined : fieldOf(props, block.groupBy);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-1">
      {groups.map((group) =>
        group.rows.length === 0 ? null : (
          <div key={group.value ?? ""} className="flex flex-col">
            {block.groupBy === undefined ? null : (
              <h3 className="flex items-baseline gap-2 px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                <span className="text-foreground">{groupName(kit, groupField, group.value)}</span>
                <span className="tabular-nums">{group.rows.length}</span>
                <span className="ms-auto tabular-nums">{props.sum(group.rows)}</span>
              </h3>
            )}
            <ul className="flex flex-col">
              {group.rows.map((row) => {
                const open = openRow(props, row);
                const inner = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4">
                      <span className="flex min-w-0 items-center gap-1.5 sm:flex-1 sm:max-w-64">
                        <span className="truncate text-sm text-foreground">
                          {nameOf(props, row)}
                        </span>
                        {row.sensitive === true ? <KinWorkPrivateMark /> : null}
                      </span>
                      <span className="flex min-w-0 shrink-0 gap-4 text-xs text-muted-foreground sm:text-sm">
                        {restOf(props, row).map((one) => (
                          <span key={one.name} className="truncate">
                            {one.text}
                          </span>
                        ))}
                      </span>
                    </span>
                    {block.total === undefined || block.columns.includes(block.total) ? null : (
                      <span className="shrink-0 text-sm tabular-nums text-foreground">
                        {cell(props, row, block.total)}
                      </span>
                    )}
                  </>
                );
                const look =
                  "flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-1.5 text-start";
                return (
                  <li key={row.key}>
                    {open === undefined ? (
                      <div className={look}>{inner}</div>
                    ) : (
                      <button
                        type="button"
                        data-kin-row={row.key}
                        aria-current={kit.openKey === row.key ? true : undefined}
                        onClick={open}
                        className={cn(
                          look,
                          "outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent",
                        )}
                      >
                        {inner}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}
    </div>
  );
}

function Table(props: Drawn) {
  const { block, kit, groups } = props;
  const columns = [
    ...block.columns,
    ...(block.total !== undefined && !block.columns.includes(block.total) ? [block.total] : []),
  ];
  const groupField = block.groupBy === undefined ? undefined : fieldOf(props, block.groupBy);
  const numeric = (name: string) => {
    const kind = fieldOf(props, name)?.kind;
    return kind === "number" || kind === "money";
  };
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full min-w-[34rem] text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            {columns.map((name) => (
              <th
                key={name}
                scope="col"
                className={cn("px-3 py-2 text-start font-medium", numeric(name) && "text-end")}
              >
                {fieldOf(props, name)?.label ?? name}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((group) =>
          group.rows.length === 0 ? null : (
            <tbody key={group.value ?? ""} className="border-t border-border">
              {block.groupBy === undefined ? null : (
                <tr className="bg-muted/40">
                  <th
                    scope="rowgroup"
                    colSpan={columns.length}
                    className="px-3 py-1.5 text-start text-xs font-medium"
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="text-foreground">
                        {groupName(kit, groupField, group.value)}
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {group.rows.length}
                      </span>
                      <span className="ms-auto tabular-nums text-foreground">
                        {props.sum(group.rows)}
                      </span>
                    </span>
                  </th>
                </tr>
              )}
              {group.rows.map((row) => {
                const open = openRow(props, row);
                return (
                  <tr
                    key={row.key}
                    data-kin-row={row.key}
                    aria-current={kit.openKey === row.key ? true : undefined}
                    className={cn(
                      "border-t border-border/60 aria-[current=true]:bg-accent",
                      open !== undefined && "cursor-pointer hover:bg-accent",
                    )}
                    onClick={open}
                  >
                    {columns.map((name, index) => (
                      <td
                        key={name}
                        className={cn(
                          "max-w-64 truncate px-3 py-2",
                          index === 0 ? "text-foreground" : "text-muted-foreground",
                          numeric(name) && "text-end tabular-nums text-foreground",
                        )}
                      >
                        {index === 0 && open !== undefined ? (
                          <button
                            type="button"
                            className="max-w-full truncate text-start outline-none focus-visible:underline"
                            onClick={(event) => {
                              event.stopPropagation();
                              open();
                            }}
                          >
                            {nameOf(props, row)}
                          </button>
                        ) : (
                          cell(props, row, name)
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          ),
        )}
      </table>
    </div>
  );
}

/** Columns are the group's values; a card moves by drag, or Shift and an arrow, where it may. */
function Board(props: Drawn) {
  const { block, kit, groups, list } = props;
  const group = block.groupBy!;
  const groupField = fieldOf(props, group);
  const movable = groupField?.writes === true;
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<KinSpaceRow | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const move = (row: KinSpaceRow, to: string | null) => {
    if (kinSpaceValueKey(row.values[group]) === to) return;
    setMoving(row.key);
    void kit.edit(list, row, { [group]: to ?? "" }).then(() => setMoving(null));
  };
  const zone = (value: string | null) => {
    const id = value ?? "";
    return {
      onDragOver: (event: React.DragEvent) => {
        if (dragging === null) return;
        event.preventDefault();
        if (over !== id) setOver(id);
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        setOver(null);
        if (dragging !== null) move(dragging, value);
        setDragging(null);
      },
      "data-over": over === id ? true : undefined,
    };
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div
        className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1 max-sm:snap-x max-sm:snap-mandatory max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"
        role="list"
        aria-label={kinSpaceBlockTitle(block)}
      >
        {groups.map((column, at) => (
          <section
            key={column.value ?? ""}
            role="listitem"
            aria-label={`${groupName(kit, groupField, column.value)}, ${column.rows.length}`}
            className="flex w-64 shrink-0 snap-start flex-col rounded-lg bg-muted/50 data-over:bg-accent"
            {...zone(column.value)}
          >
            <h3 className="flex items-baseline gap-2 px-3 py-2 text-xs font-medium">
              <span className="truncate text-foreground">
                {groupName(kit, groupField, column.value)}
              </span>
              <span className="text-muted-foreground tabular-nums">{column.rows.length}</span>
              <span className="ms-auto tabular-nums text-foreground">{props.sum(column.rows)}</span>
            </h3>
            <ul className="flex min-h-12 flex-col gap-2 px-2 pb-2">
              {column.rows.map((row) => {
                const canMove = movable && row.can.edit && moving === null;
                const open = openRow(props, row);
                return (
                  <li key={row.key}>
                    <div
                      className="rounded-md border border-border bg-card shadow-xs/5 aria-busy:opacity-60 data-selected:ring-2 data-selected:ring-inset data-selected:ring-ring"
                      aria-busy={moving === row.key || undefined}
                      data-selected={kit.openKey === row.key || undefined}
                      draggable={canMove}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(DRAG_TYPE, row.key);
                        event.dataTransfer.effectAllowed = "move";
                        setDragging(row);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    >
                      <button
                        type="button"
                        data-kin-row={row.key}
                        aria-keyshortcuts={canMove ? "Shift+ArrowLeft Shift+ArrowRight" : undefined}
                        onClick={open}
                        onKeyDown={(event) => {
                          if (!event.shiftKey || !canMove) return;
                          const step =
                            event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
                          const to = groups[at + step];
                          if (step === 0 || to === undefined) return;
                          event.preventDefault();
                          move(row, to.value);
                        }}
                        className="flex w-full flex-col gap-0.5 rounded-md p-2.5 text-start outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {nameOf(props, row)}
                          </span>
                          {row.sensitive === true ? <KinWorkPrivateMark /> : null}
                        </span>
                        {restOf(props, row).map((one) => (
                          <span key={one.name} className="truncate text-xs text-muted-foreground">
                            {one.text}
                          </span>
                        ))}
                        {block.total === undefined || block.columns.includes(block.total) ? null : (
                          <span className="mt-1 text-end text-xs font-medium tabular-nums text-foreground">
                            {cell(props, row, block.total)}
                          </span>
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {movable ? (
        <p className="px-1 text-xs text-muted-foreground">{kit.m(KIN_SPACE_COPY.dragHint)}</p>
      ) : null}
    </div>
  );
}

function FigureBlock(props: { readonly block: KinSpaceFigure; readonly kit: Kit }) {
  const { block, kit } = props;
  if (!reads(kit, block.source.list)) return <NotYours block={block} kit={kit} />;
  const { fields, rows } = kinSpaceListView(kit.view, block.source.list);
  const context = { me: kit.view.me, now: kit.now, param: kit.param };
  const kept = kinSpaceSourceRows(block.source, fields, rows, context);
  const groups = kinSpaceGroups(block.source, fields, kept, block.groupBy, context);
  const currency = kinSpaceCurrencyOf(block.agg, rows);
  const big = (some: ReadonlyArray<KinSpaceRow>) =>
    kinSpaceAggregate(block.agg, some, currency).map((one) => kit.amount(one.amount, one.currency));
  const groupField =
    block.groupBy === undefined ? undefined : fields.find((f) => f.name === block.groupBy);
  const summed =
    block.agg.op === "count"
      ? undefined
      : fields.find((field) => field.name === (block.agg as { field: string }).field);
  const label =
    summed === undefined
      ? kit.m(KIN_SPACE_COPY.count)
      : summed.note === undefined
        ? summed.label
        : `${summed.label} · ${summed.note}`;
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      data-kin-block={block.id}
      data-kin-layout="figure"
    >
      <BlockHeader block={block} kit={kit} />
      <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-card px-4 py-3">
        {big(kept).map((line) => (
          <span key={line} className="text-2xl font-semibold tabular-nums text-foreground">
            {line}
          </span>
        ))}
        <span className="text-xs text-muted-foreground">{label}</span>
        {block.groupBy === undefined ? null : (
          <dl className="mt-2 flex flex-col gap-1 border-t border-border pt-2 text-sm">
            {groups.map((group) => (
              <div key={group.value ?? ""} className="flex items-baseline gap-3">
                <dt className="min-w-0 flex-1 truncate text-muted-foreground">
                  {groupName(kit, groupField, group.value)}
                </dt>
                <dd className="tabular-nums text-foreground">{big(group.rows).join(" + ")}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}

/** Each item asks for its fields in place, then runs through the host's runner. */
function ActionsBlock(props: { readonly block: KinSpaceActions; readonly kit: Kit }) {
  const { block, kit } = props;
  const [asking, setAsking] = useState<string | null>(null);
  const items = block.items.filter((item) => kit.view.can.add.includes(item.list));
  if (items.length === 0) return null;
  const item = items.find((one) => one.id === asking);
  return (
    <section className="flex flex-wrap items-center gap-2" data-kin-block={block.id}>
      {item === undefined ? (
        items.map((one) => (
          <Button key={one.id} size="sm" onClick={() => setAsking(one.id)}>
            <PlusIcon />
            {one.label}
          </Button>
        ))
      ) : (
        <AskForm kit={kit} item={item} onDone={() => setAsking(null)} />
      )}
    </section>
  );
}

function AskForm(props: {
  readonly kit: Kit;
  readonly item: KinSpaceActions["items"][number];
  readonly onDone: () => void;
}) {
  const { kit, item } = props;
  const [busy, setBusy] = useState(false);
  const fields = kinSpaceListView(kit.view, item.list).fields;
  return (
    <form
      className="flex w-full flex-col gap-2 rounded-lg border border-border bg-card p-3 sm:flex-row sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values = Object.fromEntries(
          item.ask.map((name) => [name, String(data.get(name) ?? "").trim() || null]),
        );
        if (values[item.ask[0]!] === null || busy) return;
        setBusy(true);
        void kit.send
          .change({
            _tag: "add",
            list: item.list,
            values: { ...item.set, ...values },
            clientRequestId: randomUUID(),
          })
          .then((out) => {
            setBusy(false);
            if (!out.ok) {
              toastKinDone("", out.problem);
              return;
            }
            props.onDone();
          });
      }}
    >
      {item.ask.map((name, index) => (
        <label
          key={name}
          className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground"
        >
          {fields.find((field) => field.name === name)?.label ?? name}
          <Input name={name} autoFocus={index === 0} required={index === 0} />
        </label>
      ))}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {item.label}
        </Button>
        <Button type="button" variant="ghost-muted" onClick={props.onDone}>
          {kit.m(KIN_SPACE_COPY.cancel)}
        </Button>
      </div>
    </form>
  );
}

/** The page's record: its fields, as editors where the host says this reader may change them. */
function RecordBlock(props: { readonly block: KinSpaceRecordBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  const { m, view } = kit;
  const { fields, rows } = kinSpaceListView(view, block.list);
  const row = rows.find((one) => one.key === kit.param);
  if (row === undefined)
    return <p className="text-sm text-muted-foreground">{m(KIN_SPACE_COPY.notOpen)}</p>;
  const [first, ...rest] = block.fields;
  const titleField = fields.find((field) => field.name === first);
  const remove = async () => {
    const out = await kit.send.change({
      _tag: "remove",
      list: block.list,
      key: row.key,
      rev: row.rev,
    });
    if (!out.ok) {
      toastKinDone("", out.problem);
      return;
    }
    toastKinUndo({
      title: `${m(KIN_SPACE_COPY.removed)}: ${kit.text(titleField, row.values[first ?? ""]) ?? row.key}`,
      timeout: UNDO_FOR,
      undone: m(KIN_SPACE_COPY.restored),
      undo: async () => {
        const back = await kit.send.change({
          _tag: "restore",
          list: block.list,
          key: row.key,
          rev: out.value.rev,
        });
        return back.ok ? null : back.problem;
      },
    });
  };
  return (
    <section className="flex flex-col gap-4" data-kin-block={block.id} data-kin-record={row.key}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {titleField?.writes === true && row.can.edit ? (
            <TextEditor
              id={`${row.key}-${titleField.name}`}
              label={titleField.label}
              value={kit.text(titleField, row.values[titleField.name]) ?? ""}
              onSave={(next) =>
                next.trim() === ""
                  ? Promise.resolve(false)
                  : kit.edit(block.list, row, { [titleField.name]: next.trim() })
              }
            />
          ) : (
            <h2 className="text-base font-medium text-foreground">
              {kit.text(titleField, row.values[first ?? ""]) ?? row.key}
            </h2>
          )}
        </div>
        {row.sensitive === true ? (
          <Badge variant="outline">{m(KIN_SPACE_COPY.privateMark)}</Badge>
        ) : null}
      </div>
      <dl className="flex flex-col gap-3">
        {rest.map((name) => {
          const field = fields.find((one) => one.name === name);
          if (field === undefined) return null;
          const id = `${row.key}-${name}`;
          return (
            <div key={name} className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">
                <label htmlFor={id}>{field.label}</label>
              </dt>
              <dd>
                {field.writes && row.can.edit ? (
                  <FieldEditor kit={kit} list={block.list} row={row} field={field} id={id} />
                ) : (
                  <span className="text-sm text-foreground" id={id}>
                    {kit.text(field, row.values[name]) ?? m(KIN_SPACE_COPY.none)}
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {row.can.remove ? (
        <div>
          <Button size="sm" variant="destructive-outline" onClick={() => void remove()}>
            {m(KIN_SPACE_COPY.remove)}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function FieldEditor(props: {
  readonly kit: Kit;
  readonly list: KinSpaceList;
  readonly row: KinSpaceRow;
  readonly field: KinSpaceField;
  readonly id: string;
}) {
  const { kit, row, field } = props;
  const value = kinSpaceValueKey(row.values[field.name]) ?? "";
  const save = (next: string) => kit.edit(props.list, row, { [field.name]: next });
  if (field.kind === "choice" || field.kind === "person") {
    const items =
      field.kind === "choice"
        ? (field.options ?? []).map((option) => ({ value: option.id, label: option.name }))
        : kit.view.people.map((one) => ({ value: one.id, label: one.name }));
    return (
      <Select value={value} onValueChange={(next) => void save(String(next ?? ""))}>
        <SelectTrigger id={props.id} className="w-full min-w-0">
          <SelectValue>
            {items.find((item) => item.value === value)?.label ?? kit.m(KIN_SPACE_COPY.none)}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  }
  return (
    <TextEditor
      id={props.id}
      label={field.label}
      value={value}
      multiline={field.multiline === true}
      onSave={save}
    />
  );
}

/** Saved when it loses focus, if it changed; Escape puts it back. */
function TextEditor(props: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly multiline?: boolean;
  readonly onSave: (next: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shared = {
    id: props.id,
    "aria-label": props.label,
    value: draft ?? props.value,
    onBlur: () => {
      if (draft === null || draft === props.value) {
        setDraft(null);
        return;
      }
      void props.onSave(draft).then(() => setDraft(null));
    },
  };
  return props.multiline === true ? (
    <Textarea
      {...shared}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setDraft(null);
      }}
    />
  ) : (
    <Input
      {...shared}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setDraft(null);
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
