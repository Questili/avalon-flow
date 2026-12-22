import { SpaceWorkTools, useSpaceWorkQuery, type WorkTools } from "./space/SpaceWorkTools";
import { useGT, useMessages } from "gt-react";
import { AVALON_PROMISES } from "@t3tools/client-runtime/avalon/avalonPromises";
import {
  useAvalonClientsStart,
  useAvalonOwnerLevel,
  useAvalonPlaceReach,
  useAvalonSeesClients,
  useAvalonViewerScope,
} from "./useAvalonOwnerLevel";
import { AVALON_MORE_FAILED, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonWorkDraftFor,
  avalonWorkOffline,
  avalonWorkPrincipalKey,
  type AvalonWorkDraft,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonListShown } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_WORK_COPY,
  avalonWorkApplied,
  type AvalonWorkAction,
} from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_CLIENTS as AVALON_CLIENTS_WORDS,
  AVALON_CLIENT_FAILED,
  AVALON_CLIENT_REFUSED,
  AVALON_CLIENT_GONE,
  AVALON_PROJECTS,
  AVALON_PROJECT_SHOWN,
  AVALON_PROJECTS_DEFAULT_FILTER,
  avalonProjectsChip,
  AVALON_PROJECT_VIEWS,
  AVALON_CLIENTS_DEFAULT_FILTER,
  AVALON_CLIENTS_SHOW,
  avalonClientsShowChoices,
  avalonClientsChosenAtom,
  avalonClientsChosenKey,
  type AvalonClientsFilter,
  avalonClientPageView,
  avalonClientRow,
  avalonClientsLookedAfterChoices,
  avalonClientsLookedAfterLabel,
  avalonClientsNothing,
  avalonProjectsByClient,
  avalonProjectsEnd,
  avalonProjectsGroupCount,
  avalonProjectsNothing,
  avalonWorkTimeline,
  AVALON_CLIENT_PAGE,
  AVALON_CLIENT_PROJECTS_SHOWN,
  avalonClientsSearchLabel,
  avalonClientHasDetails,
  avalonClientMainContact,
  avalonClientNextList,
  avalonClientOwes,
  type AvalonClientRowView,
  type AvalonContactView,
  type AvalonOwedView,
  type AvalonProjectRowView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_FORM_COPY,
  avalonWorkSend,
  type AvalonClientDraftKind,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  AVALON_WORK_CRM_LISTS,
  avalonWorkListsMark,
  type AvalonWorkLive,
} from "@t3tools/client-runtime/avalon/avalonWorkStream";
import type {
  AvalonContact,
  AvalonPartyPage,
  AvalonPartyRow,
  AvalonRecord,
  AvalonRecordKey,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  CalendarIcon,
  ChevronRightIcon,
  EllipsisIcon,
  MailIcon,
  PencilIcon,
  PhoneIcon,
  PlusIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Switch } from "../components/ui/switch";
import { cn } from "../lib/utils";
import { AVALON_TOUCH_HIT } from "./avalonTouchHit";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonClientContact } from "./AvalonClientTouches";
import { AvalonAsideNote } from "./AvalonAttention";
import { AvalonRecordFields, useRecordPanelFields } from "./space/RecordFields";
import { AvalonFileList } from "./AvalonFileList";
import { AvalonClientDialog, AvalonContactDialog, AvalonProjectDialog } from "./AvalonWorkForms";
import { AvalonNewInvoiceDialog } from "./AvalonMoneyForms";
import { AvalonPlaceOwedRow, AvalonWorkPlaceLists } from "./AvalonWorkPlaceLists";
import {
  AvalonFilter,
  AvalonWorkHealthBadge,
  AvalonWorkNotice,
  AvalonLoadFailed,
  AvalonWorkPrivateMark,
  AvalonWorkProblem,
  AvalonWorkRowSkeletons,
  AvalonWorkSection,
  AvalonWorkTimeline,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import { SpaceCount, SpaceRowSkeletons, spaceSegment } from "./space/surfaces";
import { AvalonPromiseFrom } from "./AvalonPromises";
import { useAvalonOpenTaskChat } from "./AvalonTaskDiscuss";
import { AvalonWorkRow } from "./AvalonWorkTasks";
import { AvalonPagedList } from "./AvalonPagedList";
import { avalonClient } from "./avalonClient";
import { AvalonClientDeals } from "./AvalonDeals";
import {
  avalonSectionNamedWords,
  avalonSectionOn,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { useAvalonSectionNamed, useAvalonSectionWords, useAvalonShell } from "./useAvalonShell";
import { toastManager } from "../components/ui/toast";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonCompanyCountry } from "./useAvalonMoney";
import { avalonHostConnected, useAvalonHostAt } from "./useAvalonHost";
import {
  useAvalonClientPage,
  useAvalonClientsList,
  useAvalonProjectsList,
  useAvalonWorkHistory,
  type AvalonWorkChangesHandle,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonProspectsHome, useAvalonProspectsShown } from "./useAvalonSpace";

const ANYONE = "anyone";
const ME = "me";

type ClientsListProps = AvalonWorkTarget & {
  readonly live: AvalonWorkLive;
  readonly stale: boolean;
  readonly directory: AvalonWorkDirectory;
  readonly onOpen: (key: AvalonRecordKey) => void;
  /** Adds a client, or (from an empty list) a prospect. */
  readonly onAdd: ((start: AvalonClientDraftKind) => void) | null;
  /** The client showing beside the list, marked in it. */
  readonly selected?: AvalonRecordKey | null;
  /** Where it starts instead of the viewer's own start, such as a campaign's prospects. */
  readonly start?: AvalonClientsFilter;
  readonly header?: React.ReactNode;
  readonly inline?: boolean;
  readonly spaceTools?: WorkTools;
};

/**
 * Everyone the company sells to, works for or buys from. The Filter picks which, and whose. With
 * Prospects in the viewer's dock, Open leaves prospects to it, so the first read waits for that
 * answer rather than show prospects and read again; the list mounts again when it changes.
 */
export function AvalonWorkClientsList(props: ClientsListProps) {
  const prospectsElsewhere = useAvalonProspectsHome(props);
  const named = useAvalonSectionNamed(props.environmentId);
  if (prospectsElsewhere === null)
    return (
      <div className="mx-auto w-full max-w-5xl px-4">
        <div role="status" aria-label={named("Loading clients")} className="pt-2">
          <SpaceRowSkeletons />
        </div>
      </div>
    );
  return (
    <ClientsList
      key={prospectsElsewhere ? "prospects-elsewhere" : "prospects-here"}
      {...props}
      prospectsElsewhere={prospectsElsewhere}
    />
  );
}

function ClientsList(props: ClientsListProps & { readonly prospectsElsewhere: boolean }) {
  const AVALON_CLIENTS = useAvalonSectionWords(props.environmentId, AVALON_CLIENTS_WORDS);
  const named = useAvalonSectionNamed(props.environmentId);
  const shell = useAvalonShell(props.environmentId);
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const scope = useAvalonViewerScope(props.environmentId);
  const seesClients = useAvalonSeesClients(props.environmentId);
  const viewerStart = useAvalonClientsStart(props.environmentId);
  // A list opened on its own start, such as a campaign's prospects, neither reads nor keeps it.
  const chosen =
    props.start === undefined
      ? avalonClientsChosenAtom(avalonClientsChosenKey(props.environmentId, names.me))
      : null;
  const remembered = chosen === null ? null : appAtomRegistry.get(chosen);
  const { state, list } = useAvalonClientsList(
    props,
    props.stale ? null : avalonWorkListsMark(props.live, AVALON_WORK_CRM_LISTS),
    props.start ?? (remembered === null ? viewerStart : { ...remembered, text: "" }),
    { prospectsElsewhere: props.prospectsElsewhere },
  );
  const setFilter = (next: AvalonClientsFilter) => {
    if (chosen !== null) {
      const { text: _text, ...kept } = next;
      appAtomRegistry.set(chosen, kept);
    }
    list.setFilter(next);
  };
  const reset = (text: string) => setFilter({ ...AVALON_CLIENTS_DEFAULT_FILTER, text });
  const { filter } = state;
  useSpaceWorkQuery(props.spaceTools, list, filter.text);
  const gt = useGT();
  const showEveryone = gt`Show everyone`;
  const listShown = avalonListShown(state, avalonHostLink(useAvalonHostAt(props.environmentId)));
  const prospects = useAvalonProspectsShown(props);
  const m = useMessages();
  const nothing = avalonClientsNothing(filter, scope, names.me, undefined, prospects, m);
  // A company without prospects is offered a client; a teammate only ever adds a prospect.
  const firstKind = scope.all && !prospects ? "client" : "prospect";
  const mine =
    filter.lookedAfter !== "anyone" &&
    filter.lookedAfter._tag === "person" &&
    filter.lookedAfter.personId === names.me;
  const someone = avalonClientsLookedAfterChoices(names);
  const shown = AVALON_CLIENTS_SHOW.find((one) => one.id === filter.show);
  const chip = [
    filter.show === "open" || shown === undefined ? null : named(shown.label),
    filter.lookedAfter === "anyone"
      ? null
      : mine
        ? AVALON_CLIENTS.lookedAfterMe
        : `${AVALON_CLIENTS.lookedAfterBy} ${avalonClientsLookedAfterLabel(filter.lookedAfter, names)}`,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const lookedAfterValue =
    filter.lookedAfter === "anyone"
      ? ANYONE
      : mine
        ? ME
        : avalonWorkPrincipalKey(filter.lookedAfter);
  const pickLookedAfter = (value: string) =>
    setFilter({
      ...filter,
      lookedAfter:
        value === ANYONE || (value === ME && names.me === null)
          ? "anyone"
          : value === ME
            ? { _tag: "person", personId: names.me! }
            : (someone.find((one) => one.key === value)?.who ?? "anyone"),
    });
  return (
    <AvalonPagedList<AvalonPartyRow>
      inline={props.inline === true}
      data={state.records}
      keyExtractor={(row) => row.recordId}
      extraData={state}
      onEndReached={() => {
        if (state.more) void list.loadMore();
      }}
      ListHeaderComponent={
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pt-2 pb-1">
          {props.header}
          {listShown === "rows" && (props.stale || state.stale) ? (
            <AvalonWorkStaleLine
              environmentId={props.environmentId}
              onRetry={list.refresh}
              readAt={state.readAt}
            />
          ) : null}
          <SpaceWorkTools
            tools={props.spaceTools}
            title={AVALON_CLIENTS.title}
            narrowed={chip === "" ? null : chip}
            onReset={reset}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {props.spaceTools ? null : (
                <div className="min-w-0 flex-1">
                  <Input
                    type="search"
                    aria-label={AVALON_CLIENTS.search}
                    placeholder={avalonClientsSearchLabel(
                      AVALON_CLIENTS.search,
                      filter.text,
                      state.total,
                    )}
                    value={filter.text}
                    onChange={(event) => setFilter({ ...filter, text: event.currentTarget.value })}
                  />
                </div>
              )}
              <AvalonFilter
                chip={chip === "" ? null : chip}
                onClear={() => reset(filter.text)}
                groups={[
                  {
                    label: AVALON_CLIENTS.show,
                    value: filter.show,
                    options: avalonClientsShowChoices(seesClients, prospects).map((one) => ({
                      value: one.id,
                      label: named(one.label),
                    })),
                    onChange: (value) =>
                      setFilter({
                        ...filter,
                        show:
                          avalonClientsShowChoices(seesClients, prospects).find(
                            (one) => one.id === value,
                          )?.id ?? "open",
                      }),
                    note: AVALON_CLIENTS.order,
                  },
                  ...(seesClients
                    ? [
                        {
                          label: AVALON_CLIENTS.lookedAfterBy,
                          value: lookedAfterValue,
                          options: [
                            { value: ANYONE, label: AVALON_CLIENTS.anyone },
                            ...(names.me === null ? [] : [{ value: ME, label: AVALON_CLIENTS.me }]),
                          ],
                          onChange: pickLookedAfter,
                        },
                        {
                          label: AVALON_CLIENTS.someone,
                          value: lookedAfterValue,
                          options: [
                            { value: ANYONE, label: AVALON_CLIENTS.anyone },
                            ...someone.map((one) => ({ value: one.key, label: one.name })),
                          ],
                          onChange: pickLookedAfter,
                          long: true,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </SpaceWorkTools>
        </div>
      }
      ListEmptyComponent={
        <div className="mx-auto w-full max-w-5xl px-4">
          {listShown === "offline" ? (
            <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOffline("clients"))} />
          ) : listShown === "loading" ? (
            <div role="status" aria-label={named("Loading clients")} className="pt-2">
              <SpaceRowSkeletons />
            </div>
          ) : listShown === "failed" ? (
            <AvalonLoadFailed
              what={AVALON_CLIENTS.loadFailed}
              cause={state.failed}
              onRetry={list.refresh}
              className="py-4"
            />
          ) : props.spaceTools && props.inline && filter.text.trim() ? (
            <p role="status" className="text-sm text-muted-foreground">
              {nothing.title}
            </p>
          ) : (
            <AvalonWorkNotice
              title={nothing.title}
              detail={nothing.detail}
              {...((nothing.offerNew && props.onAdd !== null) || filter.lookedAfter !== "anyone"
                ? {
                    action: (
                      <div className="flex flex-wrap justify-center gap-2">
                        {nothing.offerNew && props.onAdd !== null ? (
                          <Button onClick={() => props.onAdd?.(firstKind)}>
                            <PlusIcon />
                            {firstKind === "client"
                              ? AVALON_CLIENTS.add
                              : AVALON_CLIENTS.addProspect}
                          </Button>
                        ) : null}
                        {/* The empty line says to show everyone's; this does it, so no one hunts for the chip. */}
                        {filter.lookedAfter === "anyone" ? null : (
                          <Button
                            variant="outline"
                            onClick={() => setFilter({ ...filter, lookedAfter: "anyone" })}
                          >
                            {showEveryone}
                          </Button>
                        )}
                      </div>
                    ),
                  }
                : {})}
            />
          )}
        </div>
      }
      ListFooterComponent={
        <>
          {!state.more ? null : (
            <AvalonListMore
              failed={state.moreFailed}
              loading={state.loadingMore}
              shown={named(
                `Showing ${state.records.length} of ${state.total ?? state.records.length} clients`,
              )}
              onMore={() => void list.loadMore()}
            />
          )}
        </>
      }
      renderItem={({ item, index, data }) => {
        const row = avalonClientRow(item, names, now, m);
        return (
          <div className={cn("mx-auto w-full max-w-5xl px-4", index === 0 && "pt-2")}>
            <div className={cn("p-1", spaceSegment(index === 0, index === data.length - 1))}>
              <button
                type="button"
                aria-label={row.accessibilityLabel}
                aria-current={props.selected === row.key ? true : undefined}
                onClick={() => props.onOpen(row.key)}
                className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm text-foreground">{row.name}</span>
                    {row.private ? <AvalonWorkPrivateMark /> : null}
                  </span>
                  <AvalonClientRowLine row={row} />
                  {row.next === null ? null : (
                    <span
                      className={cn(
                        "truncate text-xs",
                        row.nextLate
                          ? "text-destructive-foreground"
                          : row.noNext
                            ? "text-warning-foreground"
                            : "text-muted-foreground",
                      )}
                    >
                      {row.next}
                    </span>
                  )}
                </span>
                {row.late ? (
                  <Badge size="sm" variant="error">
                    Late
                  </Badge>
                ) : null}
              </button>
            </div>
          </div>
        );
      }}
      className={cn("min-h-0 flex-1 overscroll-contain pb-6", state.refreshing && "opacity-70")}
    />
  );
}

/** "Prospect · Zoya": the mark in the accent colour, then the rest of the line. */
function AvalonClientRowLine(props: { readonly row: AvalonClientRowView }) {
  const { mark, line, tone } = props.row;
  if (mark === null && line === "") return null;
  return (
    <span
      className={cn(
        "truncate text-xs",
        tone === "bad"
          ? "text-destructive-foreground"
          : tone === "warn"
            ? "text-warning-foreground"
            : "text-muted-foreground",
      )}
    >
      {mark === null ? null : (
        <span className="font-medium text-primary dark:text-info-foreground">{mark}</span>
      )}
      {mark !== null && line !== "" ? " · " : null}
      {line}
    </span>
  );
}

type ProjectsItem =
  | { readonly type: "project"; readonly id: string; readonly row: AvalonProjectRowView }
  | {
      readonly type: "group";
      readonly id: string;
      readonly title: string;
      /** The client the heading opens; null for projects not for a client. */
      readonly party: AvalonRecordKey | null;
      readonly count: number | null;
    };

/** The Clients place's Projects tab: projects under their client, then those not for a client. */
export function AvalonWorkProjectsTab(
  props: AvalonWorkTarget & {
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
    readonly onOpenTask: (key: AvalonRecordKey) => void;
    readonly onAdd: (() => void) | null;
    /** The project showing beside the list, marked in it. */
    readonly selected?: AvalonRecordKey | null;
    /** Where it starts: one client's projects, when its page opened it. */
    readonly party?: AvalonWorkRef | null;
    readonly header?: React.ReactNode;
    readonly inline?: boolean;
    readonly spaceTools?: WorkTools;
    /**
     * A member without Clients, reading the projects they lead, are on or hold a task in: nothing
     * opens a client or tells of its last contact.
     */
    readonly projectOnly?: boolean;
  },
) {
  const shell = useAvalonShell(props.environmentId);
  const now = new Date(useNowMinuteMs());
  const scope = useAvalonViewerScope(props.environmentId);
  const opensClients = props.projectOnly !== true;
  const { state, list } = useAvalonProjectsList(
    props,
    props.stale ? null : avalonWorkListsMark(props.live, AVALON_WORK_CRM_LISTS),
    "open",
    true,
    opensClients ? (props.party ?? null) : null,
    !opensClients,
  );
  const { filter } = state;
  useSpaceWorkQuery(props.spaceTools, list, filter.text);
  const listShown = avalonListShown(state, avalonHostLink(useAvalonHostAt(props.environmentId)));
  const m = useMessages();
  const items = avalonProjectsByClient(state.records, props.directory.names, now, m).flatMap(
    (group): ReadonlyArray<ProjectsItem> => [
      {
        type: "group",
        id: `group:${group.id}`,
        title: group.title,
        party: opensClients ? group.party : null,
        count: avalonProjectsGroupCount(group, state.more),
      },
      ...group.rows.map((row): ProjectsItem => ({
        type: "project",
        id: row.key,
        row: !opensClients && row.risk?.opensClient ? { ...row, risk: null } : row,
      })),
    ],
  );
  const nothing = avalonProjectsNothing(filter, scope);
  const end =
    listShown === "rows" ? avalonProjectsEnd(filter, state.records.length, state.more) : null;
  return (
    <AvalonPagedList<ProjectsItem>
      inline={props.inline === true}
      data={items}
      keyExtractor={(item) => item.id}
      extraData={state}
      onEndReached={() => {
        if (state.more) void list.loadMore();
      }}
      ListHeaderComponent={
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pt-2 pb-1">
          {props.header}
          {listShown === "rows" && (props.stale || state.stale) ? (
            <AvalonWorkStaleLine environmentId={props.environmentId} onRetry={list.refresh} />
          ) : null}
          <SpaceWorkTools
            tools={props.spaceTools}
            title={AVALON_PROJECTS.title}
            narrowed={
              filter.view === AVALON_PROJECTS_DEFAULT_FILTER.view
                ? null
                : avalonProjectsChip(filter)
            }
            // The client the page opened the projects for stays.
            onReset={(text) =>
              list.setFilter({ ...filter, view: AVALON_PROJECTS_DEFAULT_FILTER.view, text })
            }
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {props.spaceTools ? null : (
                <div className="min-w-0 flex-1">
                  <Input
                    type="search"
                    aria-label={AVALON_PROJECTS.search}
                    placeholder={AVALON_PROJECTS.search}
                    value={filter.text}
                    onChange={(event) =>
                      list.setFilter({ ...filter, text: event.currentTarget.value })
                    }
                  />
                </div>
              )}
              <AvalonFilter
                chip={avalonProjectsChip(filter)}
                onClear={() =>
                  list.setFilter({ ...AVALON_PROJECTS_DEFAULT_FILTER, text: filter.text })
                }
                groups={[
                  {
                    label: AVALON_PROJECTS.title,
                    value: filter.view,
                    options: AVALON_PROJECT_VIEWS.map((held) => ({
                      value: held.id,
                      label: held.label,
                    })),
                    onChange: (value) => {
                      const next = AVALON_PROJECT_VIEWS.find((held) => held.id === value);
                      if (next !== undefined) list.setFilter({ ...filter, view: next.id });
                    },
                  },
                ]}
              />
            </div>
          </SpaceWorkTools>
        </div>
      }
      ListEmptyComponent={
        <div className="mx-auto w-full max-w-5xl px-4">
          {listShown === "offline" ? (
            <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOffline("clients"))} />
          ) : listShown === "loading" ? (
            <div role="status" aria-label="Loading projects" className="pt-2">
              <SpaceRowSkeletons />
            </div>
          ) : listShown === "failed" ? (
            <AvalonLoadFailed
              what={AVALON_PROJECTS.loadFailed}
              cause={state.failed}
              onRetry={list.refresh}
              className="py-4"
            />
          ) : props.spaceTools && props.inline && filter.text.trim() ? (
            <p role="status" className="text-sm text-muted-foreground">
              {nothing.title}
            </p>
          ) : (
            <AvalonWorkNotice
              title={nothing.title}
              detail={nothing.detail}
              {...(nothing.offerNew && props.onAdd !== null
                ? {
                    action: (
                      <Button onClick={props.onAdd}>
                        <PlusIcon />
                        {AVALON_PROJECTS.add}
                      </Button>
                    ),
                  }
                : {})}
            />
          )}
        </div>
      }
      ListFooterComponent={
        !state.more ? (
          end === null ? null : (
            <p className="mx-auto w-full max-w-5xl px-6 py-3 text-xs text-muted-foreground">
              {end}
            </p>
          )
        ) : (
          <AvalonListMore
            failed={state.moreFailed}
            loading={state.loadingMore}
            shown={`Showing ${state.records.length} of ${state.total ?? state.records.length} projects`}
            onMore={() => void list.loadMore()}
          />
        )
      }
      renderItem={({ item, index, data }) =>
        item.type === "group" ? (
          <AvalonClientsGroup
            title={item.title}
            party={item.party}
            count={item.count}
            onOpen={props.onOpenClient}
          />
        ) : (
          // Projects between two client headings are one raised group.
          <div className="mx-auto w-full max-w-5xl px-4">
            <div
              className={cn(
                "p-1",
                spaceSegment(
                  data[index - 1]?.type !== "project",
                  data[index + 1]?.type !== "project",
                ),
              )}
            >
              <AvalonWorkProjectRow
                row={item.row}
                onOpenClient={props.onOpenClient}
                onOpenTask={props.onOpenTask}
                selected={props.selected === item.row.key}
                onOpen={() => props.onOpenProject(item.row.key)}
              />
            </div>
          </div>
        )
      }
      estimatedItemSize={56}
      className={cn("min-h-0 flex-1 overscroll-contain pb-6", state.refreshing && "opacity-70")}
    />
  );
}

function AvalonListMore(props: {
  readonly failed: boolean;
  readonly loading: boolean;
  readonly shown: string;
  readonly onMore: () => void;
}) {
  const m = useMessages();
  return (
    <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-6 py-3">
      <p className="text-xs text-muted-foreground" role="status">
        {props.failed ? m(AVALON_MORE_FAILED) : props.shown}
      </p>
      <Button
        size="xs"
        variant="outline"
        disabled={props.loading}
        aria-busy={props.loading}
        onClick={props.onMore}
      >
        {props.failed ? m(AVALON_RETRY) : "Show more"}
      </Button>
    </div>
  );
}

function AvalonClientsGroup(props: {
  readonly title: string;
  readonly party: AvalonRecordKey | null;
  /** How many projects it holds, once there are two or more. */
  readonly count?: number | null;
  readonly onOpen: (key: AvalonRecordKey) => void;
}) {
  const { party } = props;
  const count =
    props.count === undefined || props.count === null ? null : <SpaceCount count={props.count} />;
  return (
    <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-5 pt-6 pb-2">
      {party === null ? (
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{props.title}</h2>
      ) : (
        <h2 className="-ms-2 flex min-w-0">
          <Button
            size="xs"
            variant="ghost"
            className="min-w-0 shrink"
            onClick={() => props.onOpen(party)}
          >
            <span className="truncate text-sm font-semibold text-foreground">{props.title}</span>
          </Button>
        </h2>
      )}
      {count}
    </div>
  );
}

/** A project as a row that opens it, on a client's page and under its client. */
function AvalonWorkProjectRow(props: {
  readonly row: AvalonProjectRowView;
  readonly onOpenClient: (key: AvalonRecordKey) => void;
  readonly onOpenTask: (key: AvalonRecordKey) => void;
  readonly selected?: boolean;
  readonly onOpen: () => void;
}) {
  const { row } = props;
  const { risk } = row;
  return (
    <>
      <button
        type="button"
        aria-label={row.accessibilityLabel}
        aria-current={props.selected === true ? true : undefined}
        onClick={props.onOpen}
        className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm text-foreground">{row.name}</span>
            {row.private ? <AvalonWorkPrivateMark /> : null}
          </span>
          {row.line === "" ? null : (
            <span className="truncate text-xs text-muted-foreground">{row.line}</span>
          )}
        </span>
        {row.health === null ? null : <AvalonWorkHealthBadge health={row.health} />}
      </button>
      {risk === null ? null : (
        <button
          type="button"
          className={`${AVALON_TOUCH_HIT} max-w-full rounded-md px-2 py-1 text-start text-xs text-primary underline-offset-4 outline-none hover:underline dark:text-info-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
          onClick={() => (risk.opensClient ? props.onOpenClient : props.onOpenTask)(risk.key)}
        >
          {risk.label}
        </button>
      )}
    </>
  );
}

type ClientDialog =
  | { readonly type: "edit" }
  | { readonly type: "contact"; readonly key: AvalonRecordKey | null }
  | { readonly type: "project" }
  | { readonly type: "invoice" }
  | null;

/** One client: what is owed each way, who to reach, its projects, terms, notes and history. */
export function AvalonWorkClientPage(
  props: AvalonWorkTarget & {
    readonly clientKey: AvalonRecordKey;
    readonly removeAction?: React.ReactNode;
    readonly directory: AvalonWorkDirectory;
    readonly changes: AvalonWorkChangesHandle;
    readonly choices: AvalonWorkChoices;
    readonly canChangeTasks: boolean;
    readonly onOpenTask: (key: AvalonRecordKey) => void;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
    readonly onOpenDoc: (key: AvalonRecordKey) => void;
    /** Opens Projects narrowed to this client. */
    readonly onSeeAllProjects: (party: AvalonWorkRef) => void;
    /** Opens the task list narrowed to this client. */
    readonly onSeeAll: (party: AvalonWorkRef) => void;
    /** Opens the new-task form already about this client; null where tasks can't be added. */
    readonly onAddTask: ((draft: AvalonWorkDraft) => void) | null;
    /** Opens one of the lists agents set up, narrowed to this client. */
    readonly onOpenList: (open: AvalonListOpen) => void;
    /** Opens New deal already for this client; null where deals can't be added. */
    readonly onNewDeal?: ((party: AvalonWorkRef) => void) | null;
  },
) {
  const named = useAvalonSectionNamed(props.environmentId);
  const shell = useAvalonShell(props.environmentId);
  const { state, refresh } = useAvalonClientPage(props, props.clientKey);
  if (state._tag === "loading")
    return (
      <div
        className="mx-auto w-full max-w-4xl p-4"
        role="status"
        aria-label={named("Loading client")}
      >
        <AvalonWorkRowSkeletons />
      </div>
    );
  if (state._tag === "gone")
    return <AvalonWorkNotice {...avalonSectionNamedWords(shell, AVALON_CLIENT_GONE)} />;
  if (state._tag === "refused")
    return <AvalonWorkNotice {...avalonSectionNamedWords(shell, AVALON_CLIENT_REFUSED)} />;
  if (state._tag === "failed")
    return (
      <AvalonLoadFailed
        what={named(AVALON_CLIENT_FAILED.title)}
        cause={state.cause}
        onRetry={refresh}
        className="mx-auto w-full max-w-4xl p-4"
      />
    );
  return <ClientPage {...props} page={state.value} stale={state.stale} onRefresh={refresh} />;
}

function ClientPage(
  props: Parameters<typeof AvalonWorkClientPage>[0] & {
    readonly page: AvalonPartyPage;
    readonly stale: boolean;
    readonly onRefresh: () => void;
  },
) {
  const m = useMessages();
  const taskChat = { environmentId: props.environmentId, onOpen: useAvalonOpenTaskChat(props) };
  const AVALON_CLIENTS = useAvalonSectionWords(props.environmentId, AVALON_CLIENTS_WORDS);
  const { environmentId, orgId, page } = props;
  const { names } = props.directory;
  const { state: changed, changes } = props.changes;
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const country = useAvalonCompanyCountry(props);
  const update = useAtomCommand(avalonClient.workClientUpdate, { reportFailure: false });
  const canInvoice = useAtomValue(avalonClient.workNewInvoice.permissionAtom(environmentId));
  const shell = useAvalonShell(environmentId);
  const dealsOn = avalonSectionOn(shell, "deals");
  const invoicesOn = avalonSectionOn(shell, "invoices");
  const prospects = useAvalonProspectsShown(props);
  const now = new Date(useNowMinuteMs());
  const [dialog, setDialog] = useState<ClientDialog>(null);
  const [allContacts, setAllContacts] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const reach = useAvalonPlaceReach(environmentId);
  const seesMoney = ownerLevel || reach?.money === true;
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const history = useAvalonWorkHistory(props, props.clientKey, page.seq);
  const privateId = useId();

  const applied = (records: ReadonlyArray<AvalonRecord>) =>
    records.map((record) => avalonWorkApplied(record, changed));
  const view = avalonClientPageView(
    {
      ...page,
      weOwe: { ...page.weOwe, records: applied(page.weOwe.records) },
      theyOwe: { ...page.theyOwe, records: applied(page.theyOwe.records) },
    },
    names,
    now,
    ownerLevel,
    shell,
    country,
    AVALON_CLIENT_PROJECTS_SHOWN.web,
    m,
  );
  const { can } = view;
  const panel = useRecordPanelFields({ target: props, record: view.key, list: "clients" });
  // Clients on, or the owner level: what's owed, the contact log, notes and history show.
  const full = can.log;
  const keepsContacts = can.contacts ?? can.edit;
  const appliedPage = {
    ...page,
    weOwe: { ...page.weOwe, records: applied(page.weOwe.records) },
    theyOwe: { ...page.theyOwe, records: applied(page.theyOwe.records) },
  };
  const next = avalonClientNextList(appliedPage, names, now);
  const main = avalonClientMainContact(view.contacts);
  const owes = full && invoicesOn ? avalonClientOwes(page.party, seesMoney) : null;
  const balance = owes?.open;
  const canAddProject = can.owner && view.adds && !view.closed;
  const hasDetails = avalonClientHasDetails(view);
  const hasHistory =
    history.state.loading || history.state.failed !== null || history.state.records.length > 0;
  const contactsTotal = page.contactsTotal ?? page.contacts.length;
  const projectsTotal = page.projectsTotal ?? page.projects.length;
  const act = (key: AvalonRecordKey, action: AvalonWorkAction) => {
    const record = [...page.weOwe.records, ...page.theyOwe.records].find(
      (held) => held.key === key,
    );
    if (record !== undefined) void changes.run(avalonWorkApplied(record, changed), action, names);
  };
  const change = async (input: {
    readonly active?: boolean;
    readonly sensitive?: boolean;
    readonly prospect?: boolean;
  }) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        update({ environmentId, input: { orgId, key: view.key, rev: view.rev, ...input } }),
      noun: "client",
      name: view.name,
      own: view.key,
    });
    setBusy(false);
    if (outcome.ok) {
      props.onRefresh();
      if (input.active === false) {
        const nextRev = outcome.value.rev;
        const toast = toastManager.add({
          type: "success",
          title: `${AVALON_CLIENTS.close}: ${view.name}`,
          actionProps: {
            children: AVALON_WORK_COPY.undo,
            onClick: () => {
              toastManager.close(toast);
              void (async () => {
                setBusy(true);
                setProblem(null);
                const reopened = await avalonWorkSend({
                  online: () => avalonHostConnected(environmentId),
                  send: () =>
                    update({
                      environmentId,
                      input: { orgId, key: view.key, rev: nextRev, active: true },
                    }),
                  noun: "client",
                  name: view.name,
                  own: view.key,
                });
                setBusy(false);
                if (reopened.ok) props.onRefresh();
                else {
                  setProblem(reopened.problem);
                  if (reopened.problem.kind === "conflict") props.onRefresh();
                }
              })();
            },
          },
        });
      }
    } else {
      setProblem(outcome.problem);
      if (outcome.problem.kind === "conflict") props.onRefresh();
    }
  };
  const editingContact: AvalonContact | null =
    dialog?.type === "contact" && dialog.key !== null
      ? (page.contacts.find((contact) => contact.key === dialog.key) ?? null)
      : null;
  const owed = (title: string, side: AvalonOwedView, empty: string, add: React.ReactNode) => (
    <AvalonWorkSection title={side.total === 0 ? title : `${title} · ${side.total}`} action={add}>
      {side.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {side.rows.map((row) => (
            <li key={row.key} className="border-b border-border/60 last:border-b-0">
              <AvalonWorkRow
                chat={taskChat}
                row={row}
                saving={changed.pending[row.key] !== undefined}
                onOpen={() => props.onOpenTask(row.key)}
                onAct={props.canChangeTasks ? (action) => act(row.key, action) : null}
                promised={row.promise !== null}
              />
              <AvalonPromiseFrom
                environmentId={environmentId}
                orgId={orgId}
                promise={row.promise}
              />
            </li>
          ))}
        </ul>
      )}
      {side.more === null ? null : (
        <div>
          <Button size="xs" variant="ghost" onClick={() => props.onSeeAll(view.ref)}>
            {side.more}
          </Button>
        </div>
      )}
    </AvalonWorkSection>
  );
  const canAdd = props.onAddTask !== null && view.adds && !view.closed;
  const addTask = (side: "ours" | "theirs", label: string) =>
    !canAdd ? undefined : (
      <Button
        size="xs"
        variant="ghost"
        onClick={() => props.onAddTask?.(avalonWorkDraftFor({ party: view.ref, side }))}
      >
        <PlusIcon />
        {label}
      </Button>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 pt-3 pb-8">
        <div className="flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-lg font-medium text-foreground">{view.name}</h2>
                {view.privacy.private ? <AvalonWorkPrivateMark /> : null}
              </div>
              <p className="text-sm text-muted-foreground">
                <span
                  className={cn(
                    view.prospect && "font-medium text-primary dark:text-info-foreground",
                  )}
                >
                  {view.line}
                </span>
              </p>
              {panel?.fields.some((field) => field.name === "owner") ? null : (
                <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                  {AVALON_CLIENTS.lookedAfterBy}
                  <AvalonAvatar avatar={view.lookedAfter.avatar} size="xs" />
                  <span className="truncate text-foreground">{view.lookedAfter.name}</span>
                </p>
              )}
              {view.contract === null ? null : (
                <div>
                  <Badge
                    size="lg"
                    variant={view.contract.soon ? "warning" : "secondary"}
                    aria-label={`${AVALON_PROMISES.contract}: ${view.contract.text}`}
                  >
                    <CalendarIcon />
                    {view.contract.text}
                  </Badge>
                </div>
              )}
            </div>
            {can.edit || can.owner || (canInvoice && invoicesOn) ? (
              <div className="flex shrink-0 items-center gap-1">
                {can.edit ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setDialog({ type: "edit" })}
                  >
                    <PencilIcon />
                    {AVALON_CLIENTS.edit}
                  </Button>
                ) : null}
                <Menu>
                  <MenuTrigger
                    render={
                      <Button size="icon-sm" variant="ghost" aria-label="More" disabled={busy} />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {canInvoice && invoicesOn && !view.vendor && !view.closed ? (
                      <MenuItem onClick={() => setDialog({ type: "invoice" })}>
                        {AVALON_MONEY_FORMS.invoice.title}
                      </MenuItem>
                    ) : null}
                    {can.edit && !view.vendor && (view.prospect || prospects) ? (
                      <MenuItem onClick={() => void change({ prospect: !view.prospect })}>
                        {view.prospect ? AVALON_CLIENTS.makeClient : AVALON_CLIENTS.makeProspect}
                      </MenuItem>
                    ) : null}
                    {can.owner ? (
                      <MenuItem onClick={() => void change({ active: view.closed })}>
                        {view.closed ? AVALON_CLIENTS.reopen : AVALON_CLIENTS.close}
                      </MenuItem>
                    ) : null}
                    {can.owner ? props.removeAction : null}
                  </MenuPopup>
                </Menu>
              </div>
            ) : null}
          </div>
          {props.stale ? (
            <AvalonWorkStaleLine environmentId={environmentId} onRetry={props.onRefresh} />
          ) : null}
          {problem === null ? null : (
            <AvalonWorkProblem problem={problem} onOpenExisting={props.onOpenClient} />
          )}
          <AvalonAsideNote
            environmentId={environmentId}
            orgId={orgId}
            record={view.key}
            names={names}
          />
        </div>
        <AvalonRecordFields target={props} record={view.key} list="clients" />
        {main === null && balance === undefined ? null : (
          <div className="flex flex-col divide-y divide-border/60 rounded-lg border border-border/60">
            {main === null ? null : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-foreground">{main.name}</span>
                  {main.role === null ? null : (
                    <span className="truncate text-xs text-muted-foreground">{main.role}</span>
                  )}
                </div>
                {main.phone?.href == null ? null : (
                  <Button
                    size="xs"
                    variant="ghost"
                    render={<a href={main.phone.href} />}
                    aria-label={`${AVALON_CLIENT_PAGE.call} ${main.name}`}
                  >
                    <PhoneIcon />
                    {AVALON_CLIENT_PAGE.call}
                  </Button>
                )}
                {main.email?.href == null ? null : (
                  <Button
                    size="xs"
                    variant="ghost"
                    render={<a href={main.email.href} />}
                    aria-label={`${AVALON_CLIENT_PAGE.email} ${main.name}`}
                  >
                    <MailIcon />
                    {AVALON_CLIENT_PAGE.email}
                  </Button>
                )}
              </div>
            )}
            {owes === null || balance === undefined ? null : (
              <button
                type="button"
                onClick={() =>
                  typeof balance === "string"
                    ? props.onOpenTask(balance)
                    : props.onOpenList(balance)
                }
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm break-words text-foreground tabular-nums">
                  {owes.line}
                  {owes.overdue === null ? null : (
                    <span className="text-xs text-destructive-foreground">{owes.overdue}</span>
                  )}
                </span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            )}
          </div>
        )}
        {!full || view.vendor || (next.rows.length === 0 && !canAdd) ? null : (
          <AvalonWorkSection
            title={AVALON_CLIENT_PAGE.next}
            action={addTask("ours", AVALON_PROJECTS.addTask)}
          >
            {next.rows.length === 0 ? (
              <p className="text-sm text-warning-foreground">{AVALON_CLIENTS.noNextStep}</p>
            ) : (
              <ul className="flex flex-col">
                {next.rows.map((row) => (
                  <li key={row.key} className="border-b border-border/60 last:border-b-0">
                    <AvalonWorkRow
                      chat={taskChat}
                      row={row}
                      saving={changed.pending[row.key] !== undefined}
                      onOpen={() => props.onOpenTask(row.key)}
                      onAct={props.canChangeTasks ? (action) => act(row.key, action) : null}
                      promised={row.promise !== null}
                    />
                    <AvalonPromiseFrom
                      environmentId={environmentId}
                      orgId={orgId}
                      promise={row.promise}
                    />
                  </li>
                ))}
              </ul>
            )}
            {next.more === null ? null : (
              <div>
                <Button size="xs" variant="ghost" onClick={() => props.onSeeAll(view.ref)}>
                  {next.more}
                </Button>
              </div>
            )}
          </AvalonWorkSection>
        )}
        {/* A vendor has what we owe them only, as before. */}
        {full && view.vendor && (view.weOwe.total > 0 || canAdd)
          ? owed(
              AVALON_CLIENTS.weOwe,
              view.weOwe,
              AVALON_CLIENTS.nothingOwed,
              addTask("ours", AVALON_CLIENTS.addWeOwe),
            )
          : null}
        {!canAddProject && view.projects.length === 0 ? null : (
          <AvalonWorkSection
            title={
              projectsTotal === 0
                ? AVALON_CLIENTS.projects
                : `${AVALON_CLIENTS.projects} · ${projectsTotal}`
            }
            action={
              canAddProject ? (
                <Button size="xs" variant="ghost" onClick={() => setDialog({ type: "project" })}>
                  <PlusIcon />
                  {AVALON_PROJECTS.add}
                </Button>
              ) : undefined
            }
          >
            {view.projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{AVALON_CLIENTS.noProjects}</p>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {view.projects.map((row) => (
                  <li key={row.key}>
                    <AvalonWorkProjectRow
                      row={row}
                      onOpen={() => props.onOpenProject(row.key)}
                      onOpenTask={props.onOpenTask}
                      onOpenClient={props.onOpenClient}
                    />
                  </li>
                ))}
              </ul>
            )}
            {view.projectsMore === null ? null : (
              <div>
                <Button size="xs" variant="ghost" onClick={() => props.onSeeAllProjects(view.ref)}>
                  {view.projectsMore}
                </Button>
              </div>
            )}
          </AvalonWorkSection>
        )}
        <div className="flex flex-col gap-1">
          {contactsTotal > 0 || (keepsContacts && view.adds) ? (
            <AvalonWorkSection
              title={AVALON_CLIENTS.contacts}
              fold={{
                summary:
                  contactsTotal === 0
                    ? AVALON_CLIENTS.addContact
                    : AVALON_CLIENT_PAGE.contactsSummary(
                        view.contacts.map((contact) => contact.name),
                        contactsTotal,
                      ),
                onOpen: () =>
                  contactsTotal === 0
                    ? setDialog({ type: "contact", key: null })
                    : setContactsOpen(true),
              }}
            >
              {null}
            </AvalonWorkSection>
          ) : null}
          {view.vendor || !dealsOn ? null : (
            <AvalonClientDeals
              {...props}
              fold
              party={{ key: view.key, title: view.name }}
              closed={view.closed}
              onOpen={props.onOpenTask}
              onNew={
                props.onNewDeal == null
                  ? null
                  : () => props.onNewDeal?.({ key: view.key, title: view.name })
              }
            />
          )}
          {view.vendor || !invoicesOn || !full || !seesMoney ? null : (
            <AvalonPlaceOwedRow
              environmentId={environmentId}
              orgId={orgId}
              place={{ party: view.ref }}
              party={view.ref}
              seq={props.stale ? null : page.seq}
              directory={props.directory}
              onOpenList={props.onOpenList}
              onOpenKey={props.onOpenTask}
            />
          )}
          <AvalonFileList
            environmentId={props.environmentId}
            orgId={props.orgId}
            directory={props.directory}
            filedUnder={view.ref.key}
            shown={AVALON_PROJECT_SHOWN.web.docs}
            fold
          />
          {view.activity.length === 0 || !full ? null : (
            <AvalonWorkSection
              title={m(AVALON_CLIENTS.activity)}
              fold={{ summary: view.activity[0]!.title }}
            >
              {view.activity.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => props.onOpenTask(item.key)}
                  className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-start text-sm text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="min-w-0 truncate">{item.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{item.when}</span>
                </button>
              ))}
            </AvalonWorkSection>
          )}
          {view.touches === null || !full || (view.closed && view.touches.length === 0) ? null : (
            <AvalonClientContact
              environmentId={environmentId}
              orgId={orgId}
              clientKey={view.key}
              zone={names.zone}
              touches={view.touches}
              lastContact={view.lastContact}
              {...(page.touchesTotal === undefined ? {} : { total: page.touchesTotal })}
              canChange={!view.closed}
              onChanged={props.onRefresh}
            />
          )}
        </div>
        {view.credit.length === 0 ? null : (
          <AvalonWorkSection title={AVALON_CLIENTS_WORDS.credit}>
            <ul className="-mx-2 flex flex-col">
              {view.credit.map((one) => (
                <li key={one.key}>
                  <button
                    type="button"
                    onClick={() => props.onOpenTask(one.key)}
                    className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-start text-sm text-foreground tabular-nums outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                  >
                    <span>{one.line}</span>
                  </button>
                </li>
              ))}
            </ul>
          </AvalonWorkSection>
        )}
        <AvalonWorkPlaceLists
          environmentId={environmentId}
          orgId={orgId}
          place={{ party: { key: view.key, title: view.name } }}
          seq={props.stale ? null : page.seq}
          directory={props.directory}
          onOpenList={props.onOpenList}
          onOpenKey={props.onOpenTask}
          owed={false}
        />
        {!can.owner && !hasDetails ? null : (
          <AvalonWorkSection
            title={AVALON_CLIENTS.details}
            fold={{ summary: can.owner && hasDetails ? AVALON_CLIENTS.detailsSummary : null }}
          >
            <div className="flex flex-col gap-4">
              {!full || view.source === null ? null : (
                <AvalonWorkSection title={AVALON_CLIENTS.cameFrom}>
                  <p className="text-sm text-foreground">{view.source}</p>
                </AvalonWorkSection>
              )}
              {!full || view.tags.length === 0 ? null : (
                <AvalonWorkSection title={AVALON_CLIENTS.tags}>
                  <p className="flex flex-wrap gap-1.5">
                    {view.tags.map((tag) => (
                      <Badge key={tag} size="sm" variant="outline">
                        {tag}
                      </Badge>
                    ))}
                  </p>
                </AvalonWorkSection>
              )}
              {view.address === null ? null : (
                <AvalonWorkSection title={AVALON_WORK_FORM_COPY.party.address}>
                  <p className="whitespace-pre-wrap text-sm text-foreground">{view.address}</p>
                </AvalonWorkSection>
              )}
              {!can.owner || (view.tax === null && view.accountsForTax === null) ? null : (
                <AvalonWorkSection title={AVALON_CLIENTS.tax}>
                  {view.tax === null ? null : <p className="text-sm text-foreground">{view.tax}</p>}
                  {view.accountsForTax === null ? null : (
                    <p className="text-sm text-foreground">{view.accountsForTax}</p>
                  )}
                </AvalonWorkSection>
              )}
              {can.owner && view.terms !== null ? (
                <AvalonWorkSection title={AVALON_CLIENTS.terms} action={<AvalonWorkPrivateMark />}>
                  <p className="whitespace-pre-wrap text-sm text-foreground">{view.terms}</p>
                  <p className="text-xs text-muted-foreground">{AVALON_CLIENTS.termsPrivate}</p>
                </AvalonWorkSection>
              ) : null}
              {full && view.notes !== null ? (
                <AvalonWorkSection title={AVALON_CLIENTS.notes}>
                  <p className="whitespace-pre-wrap text-sm text-foreground">{view.notes}</p>
                </AvalonWorkSection>
              ) : null}
              {can.owner ? (
                <>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <Label htmlFor={privateId}>{AVALON_CLIENTS.visibleLabel}</Label>
                      <p className="text-xs text-muted-foreground">{view.privacy.note}</p>
                    </div>
                    <Switch
                      id={privateId}
                      checked={!view.privacy.private}
                      disabled={busy}
                      onCheckedChange={(visible) => void change({ sensitive: !visible })}
                    />
                  </div>
                </>
              ) : null}
            </div>
          </AvalonWorkSection>
        )}
        {full && hasHistory ? (
          <AvalonWorkSection title={AVALON_CLIENTS.history} fold={{ summary: null }}>
            {history.state.loading ? (
              <div role="status" aria-label="Loading history">
                <AvalonWorkRowSkeletons />
              </div>
            ) : history.state.failed !== null ? (
              <div>
                <Button size="xs" variant="outline" onClick={history.list.refresh}>
                  {m(AVALON_RETRY)}
                </Button>
              </div>
            ) : (
              <AvalonWorkTimeline
                lines={avalonWorkTimeline(history.state.records, names, now, view.key)}
                onOpenTask={props.onOpenTask}
              />
            )}
            {history.state.more ? (
              <div>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={history.state.loadingMore}
                  aria-busy={history.state.loadingMore}
                  onClick={() => void history.list.loadMore()}
                >
                  {history.state.moreFailed ? m(AVALON_RETRY) : AVALON_CLIENTS.earlier}
                </Button>
              </div>
            ) : null}
          </AvalonWorkSection>
        ) : null}
      </div>
      <Sheet open={contactsOpen} onOpenChange={setContactsOpen}>
        <SheetPopup side="right">
          <SheetHeader>
            <SheetTitle>{AVALON_CLIENTS.contacts}</SheetTitle>
            <SheetDescription>{view.name}</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
            {view.contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {keepsContacts && view.adds
                  ? AVALON_CLIENTS.noContacts
                  : AVALON_CLIENTS.noContactsYet}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {(view.contactsMore === null || allContacts
                  ? view.contacts
                  : view.contacts.slice(0, view.contactsMore.shown)
                ).map((contact) => (
                  <li key={contact.key}>
                    <ContactRow
                      contact={contact}
                      onEdit={
                        keepsContacts
                          ? () => setDialog({ type: "contact", key: contact.key })
                          : null
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            {view.contactsMore === null || allContacts ? null : (
              <div>
                <Button size="xs" variant="ghost" onClick={() => setAllContacts(true)}>
                  {view.contactsMore.label}
                </Button>
              </div>
            )}
            {keepsContacts && view.adds ? (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDialog({ type: "contact", key: null })}
                >
                  <PlusIcon />
                  {AVALON_CLIENTS.addContact}
                </Button>
              </div>
            ) : null}
            {view.contacts.length === 0 || !full ? null : (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <AvalonWorkPrivateMark />
                {AVALON_WORK_FORM_COPY.contact.detailsHint}
              </p>
            )}
            {view.contactsWho === null ? null : (
              <p className="text-xs text-muted-foreground">{view.contactsWho}</p>
            )}
          </div>
        </SheetPopup>
      </Sheet>
      {dialog?.type === "edit" ? (
        <AvalonClientDialog
          environmentId={environmentId}
          orgId={orgId}
          editing={page.party}
          member={!can.owner}
          privateHides={page.privateHides}
          onSaved={() => {
            setDialog(null);
            props.onRefresh();
          }}
          onOpenExisting={(key) => {
            setDialog(null);
            props.onOpenClient(key);
          }}
          onClose={() => setDialog(null)}
        />
      ) : dialog?.type === "contact" ? (
        <AvalonContactDialog
          environmentId={environmentId}
          orgId={orgId}
          party={view.ref}
          editing={editingContact}
          owner={can.owner}
          onSaved={() => {
            setDialog(null);
            props.onRefresh();
          }}
          onClose={() => setDialog(null)}
        />
      ) : dialog?.type === "invoice" ? (
        <AvalonNewInvoiceDialog
          environmentId={environmentId}
          orgId={orgId}
          party={view.ref}
          onOpenKey={props.onOpenTask}
          onClose={() => setDialog(null)}
        />
      ) : dialog?.type === "project" ? (
        <AvalonProjectDialog
          environmentId={environmentId}
          orgId={orgId}
          editing={null}
          party={view.ref}
          choices={props.choices}
          directory={props.directory}
          onSaved={(key) => {
            setDialog(null);
            props.onOpenProject(key);
          }}
          onOpenExisting={(key) => {
            setDialog(null);
            props.onOpenProject(key);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

const DETAIL_LINK =
  "inline-flex min-w-0 items-center gap-1.5 rounded-sm text-sm text-foreground underline-offset-2 outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset";

/** Someone to reach: a tap on the email or the number hands it to the device's own app. */
function ContactRow(props: {
  readonly contact: AvalonContactView;
  readonly onEdit: (() => void) | null;
}) {
  const { contact } = props;
  const m = useMessages();
  const detail = (
    Icon: typeof MailIcon,
    value: AvalonContactView["emails"][number],
    label: string,
    at: number,
  ): React.ReactNode =>
    value.href === null ? (
      <span
        key={`${label}-${at}`}
        className="inline-flex min-w-0 items-center gap-1.5 text-sm text-foreground"
      >
        <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{value.text}</span>
      </span>
    ) : (
      <a
        key={`${label}-${at}`}
        href={value.href}
        // The main one reads as it always has; the others say which one they are.
        aria-label={`${label} ${contact.name}${at === 0 ? "" : ` at ${value.text}`}`}
        className={DETAIL_LINK}
      >
        <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{value.text}</span>
      </a>
    );
  return (
    <div className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm text-foreground">
          {contact.name}
          {contact.role === null ? null : (
            <span className="text-muted-foreground"> · {contact.role}</span>
          )}
          {contact.billing ? (
            <span className="text-muted-foreground"> · {m(AVALON_CLIENTS_WORDS.billingMark)}</span>
          ) : null}
          {contact.closed ? (
            <span className="text-muted-foreground"> · No longer a contact</span>
          ) : null}
        </p>
        {contact.emails.length === 0 && contact.phones.length === 0 ? null : (
          <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {contact.emails.map((one, at) => detail(MailIcon, one, "Email", at))}
            {contact.phones.map((one, at) => detail(PhoneIcon, one, "Call", at))}
          </div>
        )}
        {contact.tags.length === 0 ? null : (
          <div className="flex flex-wrap gap-1.5" aria-label={AVALON_WORK_FORM_COPY.party.tags}>
            {contact.tags.map((tag) => (
              <Badge key={tag} size="sm" variant="outline">
                {tag}
              </Badge>
            ))}
          </div>
        )}
        {contact.notes === null ? null : (
          <p className="whitespace-pre-wrap text-xs text-muted-foreground">{contact.notes}</p>
        )}
      </div>
      {props.onEdit === null ? null : (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={`${AVALON_WORK_FORM_COPY.contact.editTitle}: ${contact.name}`}
          onClick={props.onEdit}
        >
          <PencilIcon />
        </Button>
      )}
    </div>
  );
}
