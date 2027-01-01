import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonManagedAgents } from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_MEMORY_FORGOTTEN,
  AVALON_MEMORY_LOAD_FAILED,
  AVALON_MEMORY_NO_EDITS,
  AVALON_MEMORY_SEARCH_PLACEHOLDER,
  AVALON_MEMORY_SECTION_PREVIEW_COUNT,
  AVALON_MEMORY_SETTINGS,
  createAvalonMemoryActions,
  useAvalonMemoryReview,
  avalonMemoryView,
  avalonTeamMemoryView,
  type AvalonMemoryItemView,
  type AvalonMemoryOriginView,
  type AvalonMemoryRow,
  AVALON_MEMORY_COPY,
} from "@t3tools/client-runtime/avalon/avalonMemoryScreen";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GlobeIcon,
  MessageSquareIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { AvalonGateView } from "./AvalonWorkParts";
import { AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsShowAll,
} from "./settings/AvalonSettingsLayout";
import { useAvalonGate } from "./useAvalonHost";

interface AvalonMemoryTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

/** Compact cap per section before "Show all". */
const SHOWN = AVALON_MEMORY_SECTION_PREVIEW_COUNT;

/** What the owner's leads remember, and who may know each thing. */
export function AvalonMemoryView(props: AvalonMemoryTarget & { readonly find?: string }) {
  const gate = useAvalonGate(
    avalonClient.memorySetVisibility.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  return gate === null ? (
    <AvalonMemoryBody key={JSON.stringify([props.environmentId, props.orgId])} {...props} />
  ) : (
    <AvalonGateView
      gate={gate}
      refused={{ title: AVALON_MEMORY_COPY.ownerOnly, detail: AVALON_MEMORY_COPY.ownerOnlyDetail }}
      label="Memory"
    />
  );
}

type Group = {
  readonly row: Extract<AvalonMemoryRow, { readonly type: "section" }>;
  readonly items: Array<AvalonMemoryItemView>;
};

function AvalonMemoryBody({
  environmentId,
  orgId,
  find,
}: AvalonMemoryTarget & { readonly find?: string }) {
  const gt = useGT();
  const m = useMessages();
  const listAtom = avalonClient.memory({ environmentId, input: { orgId } });
  const result = useAtomValue(listAtom);
  const setVisibility = useAtomCommand(avalonClient.memorySetVisibility, { reportFailure: false });
  const forget = useAtomCommand(avalonClient.memoryForget, { reportFailure: false });
  const setTeamMemory = useAtomCommand(avalonClient.memorySetTeamMemory, { reportFailure: false });
  const canSetTeamMemory = useAtomValue(
    avalonClient.memorySetTeamMemory.permissionAtom(environmentId),
  );
  const [opened, setOpened] = useState<AvalonMemoryItemId | null>(null);
  const [edits, setEdits] = useState(AVALON_MEMORY_NO_EDITS);
  const [search, setSearch] = useState(find ?? "");
  // The sections whose every memory is shown, or collapsed, by key.
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  // Which change the shared problem line belongs under.
  const [changed, setChanged] = useState<"team" | "items">("items");
  // Whose words and which agent an item names; until these arrive a row says "a teammate" or "an agent".
  const people = useAtomValue(avalonClient.people({ environmentId, input: { orgId } }));
  const agents = useAtomValue(
    avalonClient.leads({ environmentId, input: { orgId, includeRetired: true } }),
  );
  const [actions] = useState(() =>
    createAvalonMemoryActions({
      orgId,
      setVisibility: (input) => setVisibility({ environmentId, input }),
      forget: (input) => forget({ environmentId, input }),
      setTeamMemory: (input) => setTeamMemory({ environmentId, input }),
      update: setEdits,
      refresh: () => appAtomRegistry.refresh(listAtom),
    }),
  );
  const inspect = useAtomCommand(avalonClient.inspectMemory, { reportFailure: false });
  // What was last read stays up while it is read again.
  const list = Option.getOrNull(AsyncResult.value(result));
  const review = useAvalonMemoryReview(
    orgId,
    list,
    edits,
    (input) => inspect({ environmentId, input }),
    actions,
  );
  if (list === null)
    return (
      <AvalonSettingsPage>
        <AvalonSettingsSection title={AVALON_MEMORY_SETTINGS.remembered}>
          {AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={() => appAtomRegistry.refresh(listAtom)}>
              {AVALON_MEMORY_LOAD_FAILED}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={4} />
          )}
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  const view = avalonMemoryView(list, edits, search, {
    people: Option.getOrNull(AsyncResult.value(people))?.people ?? [],
    agents: avalonManagedAgents(Option.getOrElse(AsyncResult.value(agents), () => ({ leads: [] }))),
  });
  const team = avalonTeamMemoryView(list, edits);
  const groups: Array<Group> = [];
  for (const row of view.rows) {
    if (row.type === "section") groups.push({ row, items: [] });
    else groups.at(-1)?.items.push(row.item);
  }
  const open = groups.flatMap((group) => group.items).find((item) => item.itemId === opened);
  const itemsProblem = changed === "items" ? edits.problem : null;
  return (
    <AvalonSettingsPage>
      {review.count > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={review.sharing}
            onClick={() => {
              setChanged("items");
              void review.share();
            }}
          >
            {m(AVALON_SCREEN_COPY.letTeamKnowCount(review.count))}
          </Button>
          <Button
            variant="ghost"
            disabled={review.sharing}
            onClick={review.clear}
          >{gt`Clear selection`}</Button>
        </div>
      ) : null}
      {team === null ? null : (
        <AvalonSettingsSection problem={changed === "team" ? edits.problem : null}>
          <AvalonSettingsRow
            title={AVALON_MEMORY_SETTINGS.teamRow}
            detail={team.detail}
            wrap
            control={
              <Switch
                aria-label={AVALON_MEMORY_SETTINGS.teamRow}
                checked={team.on}
                disabled={!canSetTeamMemory || team.busy}
                onCheckedChange={(on) => {
                  setChanged("team");
                  void actions.setTeamMemory(list, on);
                }}
              />
            }
          />
        </AvalonSettingsSection>
      )}
      {view.searchable ? (
        <Input
          type="search"
          aria-label={AVALON_MEMORY_SEARCH_PLACEHOLDER}
          placeholder={AVALON_MEMORY_SEARCH_PLACEHOLDER}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      ) : null}
      {groups.length === 0 ? (
        <AvalonSettingsSection title={AVALON_MEMORY_SETTINGS.remembered} problem={itemsProblem}>
          <AvalonSettingsEmpty>{view.noMatch ?? AVALON_MEMORY_SETTINGS.empty}</AvalonSettingsEmpty>
        </AvalonSettingsSection>
      ) : (
        groups.map((group, index) => {
          const searching = search.trim() !== "";
          const isCollapsed = !searching && collapsed.has(group.row.key);
          const visible =
            searching || showAll.has(group.row.key) ? group.items : group.items.slice(0, SHOWN);
          return (
            <AvalonSettingsSection
              key={group.row.key}
              title={`${group.row.title} · ${group.items.length}`}
              problem={index === 0 ? itemsProblem : null}
              action={
                !searching ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsed((current) => {
                        const next = new Set(current);
                        if (!next.delete(group.row.key)) next.add(group.row.key);
                        return next;
                      })
                    }
                  >
                    {isCollapsed ? (
                      <ChevronRightIcon className="size-3.5" />
                    ) : (
                      <ChevronDownIcon className="size-3.5" />
                    )}
                    {isCollapsed ? gt`Show` : gt`Hide`}
                  </Button>
                ) : undefined
              }
            >
              {isCollapsed ? null : (
                <>
                  {visible.map((item) => (
                    <AvalonSettingsRow
                      key={item.itemId}
                      title={item.title}
                      detail={item.preview ?? item.from ?? item.origin?.line}
                      status={
                        item.afterReading === null ? undefined : (
                          <Badge size="sm" variant="warning">
                            {m(AVALON_FILES.fromOutside)}
                          </Badge>
                        )
                      }
                      openLabel={`${AVALON_MEMORY_SETTINGS.open}: ${item.title}`}
                      onOpen={() => {
                        setOpened(item.itemId);
                        void review.item(item.itemId).read();
                      }}
                    />
                  ))}
                  {searching || showAll.has(group.row.key) || group.items.length <= SHOWN ? null : (
                    <AvalonSettingsShowAll
                      label={AVALON_SETTINGS_COPY.showAll(group.items.length)}
                      onShow={() => setShowAll(new Set(showAll).add(group.row.key))}
                    />
                  )}
                </>
              )}
            </AvalonSettingsSection>
          );
        })
      )}
      <AvalonMemoryForgotten
        environmentId={environmentId}
        orgId={orgId}
        onRestored={() => appAtomRegistry.refresh(listAtom)}
      />
      {open === undefined ? null : (
        <AvalonMemoryItemDialog
          environmentId={environmentId}
          orgId={orgId}
          item={open}
          review={review.item(open.itemId)}
          hint={AVALON_MEMORY_SETTINGS.whoKnows(open.state, team?.on === false)}
          onChange={(to) => {
            setChanged("items");
            setOpened(null);
            void actions.change(list, open.itemId, to);
          }}
          onForget={() => {
            setChanged("items");
            setOpened(null);
            void actions.forget(list, open.itemId);
          }}
          onClose={() => setOpened(null)}
        />
      )}
    </AvalonSettingsPage>
  );
}

/**
 * One memory in full: its words, where it came from, and who may know it. The first way it can
 * go is the button; the other sits beside Cancel. Forget goes at once: Forgotten brings it back.
 */
function AvalonMemoryItemDialog(
  props: AvalonMemoryTarget & {
    readonly item: AvalonMemoryItemView;
    readonly review: ReturnType<ReturnType<typeof useAvalonMemoryReview>["item"]>;
    readonly hint: string;
    readonly onChange: (to: "team" | "only_owner") => void;
    readonly onForget: () => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { item } = props;
  const [first, second] = item.actions;
  const gt = useGT();
  const { review } = props;
  return (
    <AvalonSettingsFormDialog
      title={item.title}
      description={props.hint}
      submitLabel={first?.label ?? ""}
      notReady={
        first?.to === "team" && review.text == null
          ? review.loading
            ? gt`Loading full text`
            : gt`Review the full text before sharing.`
          : null
      }
      busy={item.busy}
      typed={false}
      remove={
        <Button
          type="button"
          variant="ghost-destructive"
          disabled={item.busy}
          onClick={props.onForget}
        >
          {item.forget.label}
        </Button>
      }
      secondary={
        second === undefined ? undefined : (
          <Button
            type="button"
            variant="outline"
            disabled={item.busy}
            onClick={() => props.onChange(second.to)}
          >
            {second.label}
          </Button>
        )
      }
      onSubmit={() => {
        if (first !== undefined) props.onChange(first.to);
      }}
      onClose={props.onClose}
    >
      <p className="whitespace-pre-wrap wrap-anywhere text-sm text-foreground">
        {review.text ?? item.preview}
      </p>
      {review.problem === undefined ? null : (
        <p role="alert" className="text-sm text-destructive">
          {review.problem}
        </p>
      )}
      {review.text === null ? (
        <Button type="button" variant="outline" onClick={() => void review.read()}>
          {m(AVALON_SCREEN_COPY.retryFullText)}
        </Button>
      ) : null}
      {item.state === "only_owner" && (review.selected || review.text != null) ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            review.toggle();
            props.onClose();
          }}
        >
          {review.selected
            ? m(AVALON_SCREEN_COPY.removeFromSelection)
            : m(AVALON_SCREEN_COPY.selectForSharing)}
        </Button>
      ) : null}
      {item.afterReading === null ? null : (
        <p className="text-xs text-muted-foreground">
          {m(AVALON_FILES.savedAfterReading(item.afterReading))}
        </p>
      )}
      {item.from === null ? null : <p className="text-xs text-muted-foreground">{item.from}</p>}
      {item.origin === null ? null : (
        <AvalonMemoryOrigin
          environmentId={props.environmentId}
          orgId={props.orgId}
          origin={item.origin}
        />
      )}
    </AvalonSettingsFormDialog>
  );
}

/** What the owner forgot, with a way to bring each back; nothing at all when there is none. */
function AvalonMemoryForgotten(props: AvalonMemoryTarget & { readonly onRestored: () => void }) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const forgottenAtom = avalonClient.memory({ environmentId, input: { orgId, forgotten: true } });
  const result = useAtomValue(forgottenAtom);
  const restore = useAtomCommand(avalonClient.memoryRestore, { reportFailure: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const items = Option.getOrNull(AsyncResult.value(result))?.items ?? null;
  if (items === null || items.length === 0) return null;
  const bringBack = async (itemId: AvalonMemoryItemId) => {
    setBusy(itemId);
    setFailed(null);
    const outcome = await restore({ environmentId, input: { orgId, itemId } });
    setBusy(null);
    if (AsyncResult.isSuccess(outcome)) {
      appAtomRegistry.refresh(forgottenAtom);
      props.onRestored();
    } else
      setFailed(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_MEMORY_FORGOTTEN.failed,
          undefined,
          m,
        ),
      );
  };
  return (
    <AvalonSettingsSection title={AVALON_MEMORY_FORGOTTEN.title} problem={failed}>
      {[...items]
        .reverse()
        .slice(0, all ? undefined : SHOWN)
        .map((item) => (
          <AvalonSettingsRow
            key={item.itemId}
            title={item.title}
            detail={item.preview}
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                aria-label={`${AVALON_MEMORY_FORGOTTEN.restore} ${item.title}`}
                onClick={() => void bringBack(item.itemId)}
              >
                {AVALON_MEMORY_FORGOTTEN.restore}
              </Button>
            }
          />
        ))}
      {all || items.length <= SHOWN ? null : (
        <AvalonSettingsShowAll
          label={AVALON_SETTINGS_COPY.showAll(items.length)}
          onShow={() => setAll(true)}
        />
      )}
    </AvalonSettingsSection>
  );
}

const ORIGIN_ICON = { said: MessageSquareIcon, worked_out: BrainIcon, outside: GlobeIcon };

/** Who said it or which agent worked it out, when, and their words in full. */
function AvalonMemoryOrigin(
  props: AvalonMemoryTarget & { readonly origin: AvalonMemoryOriginView },
) {
  const { origin } = props;
  const Icon = ORIGIN_ICON[origin.kind];
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Icon aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span>
        {origin.opens === null ? (
          origin.line
        ) : (
          <Link
            to="/avalon/$environmentId/$orgId/$chatId"
            params={{
              environmentId: props.environmentId,
              orgId: props.orgId,
              chatId: origin.opens.chatId,
            }}
            search={{ message: origin.opens.messageId }}
            className="rounded-sm underline underline-offset-2 outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
          >
            {origin.line}
          </Link>
        )}
        {origin.quote === null ? null : (
          <>
            {" "}
            <span className="text-foreground/80">“{origin.quote}”</span>
          </>
        )}
      </span>
    </p>
  );
}
