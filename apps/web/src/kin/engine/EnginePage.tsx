import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  spaceLook,
  type KinBlockLook,
  type KinLookContext,
} from "@t3tools/client-runtime/kin/engine/spaceLook";
import {
  formatKinWhen,
  type KinEngineCard,
  type KinEngineDoable,
  type KinEnginePageView,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/utils";
import { hasDesktopWindowChrome } from "../kinDesktopWindow";
import { KinLoadFailed, KinWorkNotice } from "../KinWorkParts";
import { SpacePageSearch } from "../space/ListTools";
import { AddButton } from "../space/SpaceAdds";
import { SpaceCanvas, SpacePane } from "../space/SpaceCanvas";
import { SpaceSkeleton } from "../space/SpaceSkeleton";
import { SPACE_CANVAS, SPACE_VARS } from "../space/surfaces";
import { EngineBars, EngineFigures, EngineHead, EngineMore } from "./EngineBlocks";
import { ENGINE_LIST, useEngineKit } from "./engineDrawn";
import type { EngineHost } from "./engineHost";
import { EngineList } from "./EngineList";
import { EngineRecordFields, useRecordTitle } from "./EngineRecord";
import { useEngineActs } from "./useEngineActs";
import { useEngineLists } from "./useEngineLists";

export type EnginePageState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly cause: unknown; readonly retry: () => void }
  /** Not there, or not this reader's to see: the same words for both. */
  | { readonly _tag: "gone" }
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
  readonly onRetry: () => void;
  /** Above the page, such as what a draft says about itself. */
  readonly notice?: React.ReactNode;
}) {
  const { state, record, host } = props;
  const home = state._tag === "ready" ? state.page : null;
  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)}
      style={SPACE_VARS}
      data-engine-page
    >
      {home === null ? (
        <>
          <EngineHeader name={null} loading={state._tag === "loading"} />
          {props.notice}
          <PageGap state={state} />
        </>
      ) : (
        <ReadyPage
          key={`${home.space.space}:${home.screen.id}`}
          {...props}
          page={home}
          readAt={state._tag === "ready" ? state.readAt : null}
          host={host}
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
                    host={host}
                    main={props.main}
                  />
                ) : (
                  <div className="flex flex-col gap-4 p-5">
                    <CloseRecord onClose={() => host.open(null)} />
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
        title={m(KIN_SPACE_COPY.noAccessTitle)}
        detail={m(KIN_SPACE_COPY.goneDetail)}
      />
    );
  return props.pane === true ? (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-32 w-full" />
    </div>
  ) : (
    <SpaceCanvas>
      <SpaceSkeleton />
    </SpaceCanvas>
  );
}

function EngineHeader(props: {
  readonly name: string | null;
  readonly loading: boolean;
  readonly children?: React.ReactNode;
}) {
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
      <WorkspaceBreadcrumb ariaLabel={props.name ?? ""}>
        <WorkspaceBreadcrumbItem current>
          {props.loading ? (
            <Skeleton className="h-4 w-24" />
          ) : (
            <h1 className="min-w-0 truncate">{props.name}</h1>
          )}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="ms-auto flex shrink-0 items-center gap-2">{props.children}</div>
    </WorkspacePageHeader>
  );
}

/** What a page and a record share: its look, its lists as narrowed, and everything done on it. */
function useEngineScreen(page: KinEnginePageView, host: EngineHost, openId: string | null) {
  const m = useMessages();
  const locale = useLocale();
  const [typed, setTyped] = useState("");
  const context: KinLookContext = { now: host.now, zone: host.zone, locale, m };
  const look = spaceLook(page, context);
  const lists = useEngineLists(host, page, typed);
  const own = page.blocks.filter((one) => one._tag === "list");
  const kit = useEngineKit(host, openId);
  const acts = useEngineActs({
    host,
    kit: kit([]),
    lists: own,
    columns: (kind) => {
      const record = page.blocks.find((one) => one._tag === "record" && one.row.kind === kind);
      if (record?._tag === "record") return record.columns;
      return own.find((one) => one.kind === kind)?.columns ?? [];
    },
  });
  const buttons = [look.can.main, ...look.can.more].filter((one) => one !== null);
  const draw = (block: KinBlockLook, narrow: boolean) => {
    switch (block._tag) {
      case "figures":
        return <EngineFigures key={block.id} look={block} />;
      case "bars": {
        const raw = page.blocks.find((one) => one._tag === "bars" && one.id === block.id);
        return raw?._tag === "bars" ? <EngineBars key={block.id} block={raw} /> : null;
      }
      case "record":
        return <EngineRecordFields key={block.id} look={block} host={host} kit={kit} acts={acts} />;
      case "list":
        return (
          <EngineList
            key={block.id}
            state={lists.of(block.block)}
            host={host}
            context={context}
            kit={kit}
            acts={acts}
            about={page.about?.row}
            narrow={narrow}
            addShown={buttons.some((one) => one.id === "add" && one.kind === block.block.kind)}
          />
        );
    }
  };
  return { look, own, acts, draw, typed, setTyped };
}

function ReadyPage(props: {
  readonly page: KinEnginePageView;
  readonly readAt: number | null;
  readonly host: EngineHost;
  readonly main: boolean;
  readonly notice?: React.ReactNode;
  readonly pane: React.ReactNode;
}) {
  const { page, host } = props;
  const gt = useGT();
  const [searching, setSearching] = useState(false);
  const openId = null;
  const { look, own, acts, draw, typed, setTyped } = useEngineScreen(page, host, openId);
  const entries = [look.can.main, ...look.can.more].flatMap((one) =>
    one === null
      ? []
      : [
          {
            key: `${one.kind}:${one.id}`,
            label: one.label,
            disabled: !host.online || page.space.paused,
            run: () => void acts.run(one, null),
          },
        ],
  );
  const wide = look.blocks.some((one) => one._tag === "list" && one.view === "board");
  const search = {
    typed: { list: ENGINE_LIST, query: typed },
    search: (_list: unknown, text: string) => setTyped(text),
    toggleSearch: () => {
      setTyped("");
      setSearching((on) => !on);
    },
  };
  const label = gt`Search`;
  return (
    <>
      <EngineHeader name={look.title} loading={false}>
        {own.length === 0 ? null : (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            title={label}
            aria-pressed={searching}
            disabled={!host.online}
            onClick={search.toggleSearch}
          >
            <SearchIcon />
          </Button>
        )}
        {entries.length === 0 ? null : <AddButton entries={entries} primary />}
      </EngineHeader>
      {searching ? <SpacePageSearch focus={search} list={ENGINE_LIST} /> : null}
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
            {look.blocks.map((block) => draw(block, props.pane !== null))}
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
  const time =
    readAt === null ? null : formatKinWhen(readAt, "time", { zone: host.zone });
  return (
    <>
      {host.online ? null : (
        <Alert variant="info">
          <AlertDescription role="status">
            {time === null
              ? gt`You're offline. You can read this page, and change it when you're back.`
              : gt`You're offline. This is how it was at ${time}.`}
          </AlertDescription>
        </Alert>
      )}
      {props.space.paused ? (
        <Alert variant="warning">
          <AlertDescription role="status">
            {gt`This Space is paused. You can read it, but nothing can be changed.`}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

/** One record: where it stands, what to do next, what belongs to it, then its own fields. */
function EngineRecordPage(props: {
  readonly page: KinEnginePageView;
  readonly host: EngineHost;
  readonly main: boolean;
}) {
  const { page, host } = props;
  const row = page.about?.row;
  const { look, acts, draw } = useEngineScreen(page, host, null);
  const title = useRecordTitle(look, row);
  const stages = page.space.kinds.find((one) => one.kind === row?.kind)?.stages ?? [];
  const run = (one: KinEngineDoable) => void acts.run(one, one.id === "add" ? null : (row ?? null));
  const { main, more } = look.can;
  const disabled = !host.online || acts.busy !== null || page.space.paused;
  return (
    <div
      className={cn("flex flex-col gap-8 px-5 pt-5 pb-8 sm:px-6", props.main && "mx-auto w-full max-w-3xl")}
      data-engine-record={row?.id}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-xl font-semibold tracking-tight text-foreground wrap-anywhere">
            {title}
          </h2>
          <CloseRecord onClose={() => host.open(null)} />
        </div>
        {look.head === null ? null : <EngineHead head={look.head} stages={stages} />}
        {main === null && more.length === 0 ? null : (
          <div className="flex flex-wrap items-center gap-2">
            {main === null ? null : (
              <Button size="sm" disabled={disabled} onClick={() => run(main)}>
                {main.label}
              </Button>
            )}
            {main === null && more.length <= 2 ? (
              more.map((one) => (
                <Button
                  key={`${one.kind}:${one.id}`}
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => run(one)}
                >
                  {one.label}
                </Button>
              ))
            ) : (
              <EngineMore
                title={title}
                can={more}
                row={row ?? null}
                disabled={disabled}
                size="icon-sm"
                onRun={run}
              />
            )}
          </div>
        )}
      </div>
      <PageNotes host={host} readAt={null} space={page.space} />
      {look.blocks.map((block) => draw(block, true))}
      {acts.dialog}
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
