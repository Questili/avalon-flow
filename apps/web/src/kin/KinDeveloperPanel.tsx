import { useAtomValue } from "@effect/atom-react";
import {
  KIN_BLOCK_DAYS,
  KIN_DEVELOPER_COPY,
  kinBlockGroupLine,
  kinBlockRule,
  type KinBlockDays,
} from "@t3tools/client-runtime/kin/kinBlocks";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  KIN_DEVELOPER_SECTION_COPY,
  KIN_DEVELOPER_SECTIONS,
  kinDeveloperSection,
  kinWhySectionRows,
  type KinDeveloperSection,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import type {
  EnvironmentId,
  KinBlock,
  KinBlockGroup,
  KinBlocksCursor,
  KinBlocksRecentInput,
  KinChatId,
  KinOrgId,
  KinWhyEntry,
  KinWhyHealthEntry,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";
import "./kinDeveloper.css";
import {
  closeKinDeveloperPanel,
  kinDeveloperDaysAtom,
  kinDeveloperEnvironmentAtom,
  openKinDeveloperPanel,
  setKinDeveloperOn,
  type KinDeveloperFocus,
  type KinDeveloperPanel,
} from "./kinDeveloperState";
import {
  KinBlockRow,
  KinDeveloperFailed,
  KinDeveloperFeed,
  KinDeveloperLoading,
  KinDeveloperQuiet,
  KinWhyHealthRow,
  KinWhyRow,
} from "./KinDeveloperRows";
import { kinRouteHostAtom } from "./useKinHost";

/** The server and company the panel reads, and whether its connection is live right now. */
export interface KinDeveloperTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly connected: boolean;
  /** The chat open on this server, for "This chat". */
  readonly chatId: KinChatId | null;
}

const whyKey = (entry: { readonly kind: string; readonly id: string }) =>
  `${entry.kind}:${entry.id}`;

/** Everything a section shows, so Refresh and coming back to the window read the same atoms. */
export function kinDeveloperAtoms(
  target: KinDeveloperTarget,
  panel: KinDeveloperPanel,
  days: KinBlockDays,
): ReadonlyArray<Atom.Atom<unknown>> {
  const { environmentId, orgId } = target;
  const focus = chatFocus(target, panel.focus);
  switch (panel.section) {
    case "chat":
      return focus === null
        ? []
        : [
            kinClient.whyChat({ environmentId, input: chatWhyInput(orgId, focus) }),
            kinClient.blocksRecent({ environmentId, input: chatBlocksInput(orgId, focus) }),
          ];
    case "blocks":
      return [kinClient.blocksTop({ environmentId, input: { orgId, days } })];
    case "turns":
    case "messages":
      return [kinClient.whyTurns({ environmentId, input: turnsInput(orgId, panel.section) })];
    case "notifications":
      return [kinClient.whyPush({ environmentId, input: { orgId } })];
    case "scheduled":
      return [kinClient.whyTriggers({ environmentId, input: { orgId } })];
    case "held":
      return [kinClient.whyHeld({ environmentId, input: { orgId } })];
    case "allowances":
      return [kinClient.whyHealth({ environmentId, input: { orgId } })];
  }
}

type ChatFocus = Pick<KinDeveloperFocus, "chatId" | "wakeupId" | "messageId">;

/** A hint's reply or message on this server, else the chat open here; null with neither. */
function chatFocus(target: KinDeveloperTarget, focus: KinDeveloperFocus | null): ChatFocus | null {
  if (focus !== null && focus.environmentId === target.environmentId) return focus;
  return target.chatId === null ? null : { chatId: target.chatId, wakeupId: null, messageId: null };
}

/** No turn reads only its own rows, so a busy page of turns can't hide a refused message. */
const turnsInput = (orgId: KinOrgId, section: "turns" | "messages") =>
  section === "messages" ? { orgId, noTurn: true } : { orgId };

const chatWhyInput = (orgId: KinOrgId, focus: ChatFocus) => ({
  orgId,
  chatId: focus.chatId,
  ...(focus.wakeupId === null ? {} : { wakeupId: focus.wakeupId }),
  ...(focus.messageId === null ? {} : { messageId: focus.messageId }),
});

/** One reply's blocks wherever its turn reached (a held relay lands in another chat); else the chat's. */
const chatBlocksInput = (orgId: KinOrgId, focus: ChatFocus): KinBlocksRecentInput =>
  focus.wakeupId === null
    ? { orgId, days: 7, chatId: focus.chatId }
    : { orgId, days: 7, wakeupId: focus.wakeupId };

export function KinDeveloperSheet(props: {
  readonly panel: KinDeveloperPanel | null;
  readonly target: KinDeveloperTarget;
  readonly permitted: boolean;
  readonly generation: number;
  readonly onRefresh: () => void;
}) {
  const { panel, target } = props;
  return (
    <Sheet
      open={panel !== null}
      onOpenChange={(open) => (open ? undefined : closeKinDeveloperPanel())}
    >
      <SheetPopup side="right" data-kin-developer-panel="">
        <SheetHeader>
          <SheetTitle>{KIN_DEVELOPER_COPY.title}</SheetTitle>
          <SheetDescription>{KIN_DEVELOPER_COPY.keeps}</SheetDescription>
        </SheetHeader>
        {panel === null ? null : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4">
            <ServerChoice current={target.environmentId} />
            <div className="flex items-start gap-2">
              <ToggleGroup
                aria-label={PANEL.section}
                variant="default"
                className="min-w-0 flex-1 flex-wrap max-sm:hidden"
                value={[panel.section]}
                onValueChange={(values) => {
                  const section = kinDeveloperSection(values[0] ?? null);
                  if (section !== null) openKinDeveloperPanel({ section });
                }}
              >
                {KIN_DEVELOPER_SECTIONS.map((section) => (
                  <Toggle key={section} value={section} size="sm">
                    {KIN_DEVELOPER_SECTION_COPY[section].label}
                  </Toggle>
                ))}
              </ToggleGroup>
              <Select
                value={panel.section}
                onValueChange={(value) => {
                  const section = kinDeveloperSection(value);
                  if (section !== null) openKinDeveloperPanel({ section });
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={PANEL.section}
                  className="min-w-0 flex-1 sm:hidden"
                >
                  <SelectValue>{KIN_DEVELOPER_SECTION_COPY[panel.section].label}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {KIN_DEVELOPER_SECTIONS.map((section) => (
                    <SelectItem key={section} value={section}>
                      {KIN_DEVELOPER_SECTION_COPY[section].label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <Button size="xs" variant="outline" onClick={props.onRefresh}>
                <RefreshCwIcon />
                {PANEL.refresh}
              </Button>
            </div>
            {target.connected ? null : (
              <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">
                {PANEL.reconnecting}
              </p>
            )}
            {props.permitted ? (
              <Section key={props.generation} panel={panel} target={target} />
            ) : (
              <KinDeveloperQuiet>{PANEL.notPermitted}</KinDeveloperQuiet>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t px-6 py-3">
          <Button size="sm" variant="outline" onClick={() => setKinDeveloperOn(false)}>
            {KIN_DEVELOPER_COPY.turnOff}
          </Button>
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/** Every paired server that answered as Avalon Flow; read only while the panel is open. */
const kinDeveloperServersAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([id, presentation]) => {
    const host = get(kinRouteHostAtom(id));
    return host._tag === "host" && host.probe._tag === "ready" && host.probe.orgs.me.length > 0
      ? [{ id, label: presentation.entry.target.label }]
      : [];
  }),
).pipe(Atom.withLabel("kin:developer:servers"));

/** Which server the panel reads, named and switchable only when there is more than one. */
function ServerChoice(props: { readonly current: EnvironmentId }) {
  const servers = useAtomValue(kinDeveloperServersAtom);
  if (servers.length < 2) return null;
  return (
    <div className="min-w-0">
      <Select
        value={props.current}
        onValueChange={(value) => {
          const picked = servers.find((server) => server.id === value);
          if (picked !== undefined) appAtomRegistry.set(kinDeveloperEnvironmentAtom, picked.id);
        }}
      >
        <SelectTrigger size="sm" aria-label={PANEL.server} className="w-full min-w-0">
          <SelectValue>
            {servers.find((server) => server.id === props.current)?.label ?? PANEL.server}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {servers.map((server) => (
            <SelectItem key={server.id} value={server.id}>
              {server.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

function Heading(props: { readonly section: KinDeveloperSection }) {
  return (
    <h3 className="text-sm font-medium text-foreground">
      {KIN_DEVELOPER_SECTION_COPY[props.section].heading}
    </h3>
  );
}

function Section(props: {
  readonly panel: KinDeveloperPanel;
  readonly target: KinDeveloperTarget;
}) {
  const { panel, target } = props;
  const section = panel.section;
  const body = (() => {
    switch (section) {
      case "chat": {
        const focus = chatFocus(target, panel.focus);
        return focus === null ? (
          <KinDeveloperQuiet>{KIN_DEVELOPER_COPY.noChatOpen}</KinDeveloperQuiet>
        ) : (
          <ChatSection target={target} focus={focus} />
        );
      }
      case "blocks":
        return <TopBlocks target={target} />;
      case "turns":
      case "messages":
        return <TurnsFeed target={target} section={section} />;
      case "notifications":
        return <PushFeed target={target} />;
      case "scheduled":
        return <TriggersFeed target={target} />;
      case "held":
        return <HeldFeed target={target} />;
      case "allowances":
        return <HealthFeed target={target} />;
    }
  })();
  return (
    <section aria-label={KIN_DEVELOPER_SECTION_COPY[section].label} className="flex flex-col gap-3">
      <Heading section={section} />
      {body}
    </section>
  );
}

const asWhyPage = <C,>(page: {
  readonly entries: ReadonlyArray<KinWhyEntry>;
  readonly next: C | null;
}) => ({
  rows: page.entries,
  next: page.next,
});
const pageResult = <A, B>(
  result: AsyncResult.AsyncResult<A, unknown>,
  map: (value: A) => B,
): AsyncResult.AsyncResult<B, unknown> => AsyncResult.map(result, map);

function WhyFeed<Input extends object, Cursor>(props: {
  readonly target: KinDeveloperTarget;
  readonly atom: Atom.Atom<
    AsyncResult.AsyncResult<
      { readonly entries: ReadonlyArray<KinWhyEntry>; readonly next: Cursor | null },
      unknown
    >
  >;
  readonly input: Input;
  readonly read: (request: {
    readonly environmentId: EnvironmentId;
    readonly input: Input & { readonly before: Cursor };
  }) => Promise<
    AsyncResult.AsyncResult<
      { readonly entries: ReadonlyArray<KinWhyEntry>; readonly next: Cursor | null },
      unknown
    >
  >;
  readonly select?: (rows: ReadonlyArray<KinWhyEntry>) => ReadonlyArray<KinWhyEntry>;
  /** Every row is the same kind, so a kind badge on each would say nothing. */
  readonly oneKind?: boolean;
  readonly empty: string;
}) {
  const result = useAtomValue(props.atom);
  const { environmentId, orgId } = props.target;
  return (
    <KinDeveloperFeed<KinWhyEntry, Cursor>
      result={pageResult(result, asWhyPage)}
      onRetry={() => appAtomRegistry.refresh(props.atom)}
      readMore={async (before) =>
        pageResult(
          await props.read({ environmentId, input: { ...props.input, before } }),
          asWhyPage,
        )
      }
      {...(props.select === undefined ? {} : { select: props.select })}
      rowKey={whyKey}
      renderRow={(entry) => (
        <KinWhyRow
          entry={entry}
          environmentId={environmentId}
          orgId={orgId}
          showKind={props.oneKind !== true}
        />
      )}
      empty={props.empty}
    />
  );
}

function TurnsFeed(props: {
  readonly target: KinDeveloperTarget;
  readonly section: "turns" | "messages";
}) {
  const { environmentId, orgId } = props.target;
  const read = useAtomCommand(kinClient.whyTurnsRead, { reportFailure: false });
  const input = turnsInput(orgId, props.section);
  return (
    <WhyFeed
      target={props.target}
      atom={kinClient.whyTurns({ environmentId, input })}
      input={input}
      read={read}
      select={(rows) => kinWhySectionRows(props.section, rows)}
      oneKind={props.section === "messages"}
      empty={KIN_DEVELOPER_SECTION_COPY[props.section].empty}
    />
  );
}

function PushFeed(props: { readonly target: KinDeveloperTarget }) {
  const { environmentId, orgId } = props.target;
  const read = useAtomCommand(kinClient.whyPushRead, { reportFailure: false });
  const input = { orgId };
  return (
    <WhyFeed
      target={props.target}
      atom={kinClient.whyPush({ environmentId, input })}
      input={input}
      read={read}
      oneKind
      empty={KIN_DEVELOPER_SECTION_COPY.notifications.empty}
    />
  );
}

function TriggersFeed(props: { readonly target: KinDeveloperTarget }) {
  const { environmentId, orgId } = props.target;
  const read = useAtomCommand(kinClient.whyTriggersRead, { reportFailure: false });
  const input = { orgId };
  return (
    <WhyFeed
      target={props.target}
      atom={kinClient.whyTriggers({ environmentId, input })}
      input={input}
      read={read}
      oneKind
      empty={KIN_DEVELOPER_SECTION_COPY.scheduled.empty}
    />
  );
}

function HeldFeed(props: { readonly target: KinDeveloperTarget }) {
  const { environmentId, orgId } = props.target;
  const read = useAtomCommand(kinClient.whyHeldRead, { reportFailure: false });
  const input = { orgId };
  return (
    <WhyFeed
      target={props.target}
      atom={kinClient.whyHeld({ environmentId, input })}
      input={input}
      read={read}
      empty={KIN_DEVELOPER_SECTION_COPY.held.empty}
    />
  );
}

function HealthFeed(props: { readonly target: KinDeveloperTarget }) {
  const { environmentId, orgId } = props.target;
  const atom = kinClient.whyHealth({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const read = useAtomCommand(kinClient.whyHealthRead, { reportFailure: false });
  const asPage = (page: {
    readonly entries: ReadonlyArray<KinWhyHealthEntry>;
    readonly next: {
      readonly kind: KinWhyHealthEntry["kind"];
      readonly id: KinWhyHealthEntry["id"];
    } | null;
  }) => ({ rows: page.entries, next: page.next });
  return (
    <KinDeveloperFeed
      result={pageResult(result, asPage)}
      onRetry={() => appAtomRegistry.refresh(atom)}
      readMore={async (after) =>
        pageResult(await read({ environmentId, input: { orgId, after } }), asPage)
      }
      rowKey={whyKey}
      renderRow={(entry) => <KinWhyHealthRow entry={entry} />}
      empty={KIN_DEVELOPER_SECTION_COPY.allowances.empty}
    />
  );
}

function ChatSection(props: { readonly target: KinDeveloperTarget; readonly focus: ChatFocus }) {
  const { environmentId, orgId } = props.target;
  const narrowed = props.focus.wakeupId !== null || props.focus.messageId !== null;
  const [scope, setScope] = useState<"one" | "chat">(narrowed ? "one" : "chat");
  const focus: ChatFocus =
    scope === "one" ? props.focus : { chatId: props.focus.chatId, wakeupId: null, messageId: null };
  const read = useAtomCommand(kinClient.whyChatRead, { reportFailure: false });
  const input = chatWhyInput(orgId, focus);
  return (
    <div className="flex flex-col gap-4">
      {narrowed ? (
        <ToggleGroup
          aria-label={KIN_DEVELOPER_SECTION_COPY.chat.label}
          value={[scope]}
          onValueChange={(values) => {
            if (values[0] === "one" || values[0] === "chat") setScope(values[0]);
          }}
        >
          <Toggle value="one">
            {props.focus.wakeupId === null ? PANEL.thisMessage : PANEL.thisTurn}
          </Toggle>
          <Toggle value="chat">{PANEL.wholeChat}</Toggle>
        </ToggleGroup>
      ) : null}
      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-medium text-muted-foreground">{PANEL.happened}</h4>
        <WhyFeed
          key={`${scope}:why`}
          target={props.target}
          atom={kinClient.whyChat({ environmentId, input })}
          input={input}
          read={read}
          empty={
            focus.wakeupId !== null
              ? PANEL.nothingForReply
              : focus.messageId !== null
                ? PANEL.nothingForMessage
                : KIN_DEVELOPER_SECTION_COPY.chat.empty
          }
        />
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-medium text-muted-foreground">{PANEL.blocked}</h4>
        <p className="text-xs text-muted-foreground">
          {focus.wakeupId === null ? KIN_DEVELOPER_COPY.chatMatch : PANEL.turnMatch}
        </p>
        <BlockList
          key={`${scope}:blocks`}
          target={props.target}
          input={chatBlocksInput(orgId, focus)}
          showRule
          empty={
            focus.wakeupId === null
              ? KIN_DEVELOPER_COPY.noChatBlocks
              : KIN_DEVELOPER_COPY.noTurnBlocks
          }
        />
      </div>
    </div>
  );
}

function DaysChoice(props: { readonly days: KinBlockDays }) {
  return (
    <ToggleGroup
      aria-label={KIN_DEVELOPER_COPY.daysLabel}
      value={[String(props.days)]}
      onValueChange={(values) => {
        const picked = KIN_BLOCK_DAYS.find((days) => String(days) === values[0]);
        if (picked !== undefined) appAtomRegistry.set(kinDeveloperDaysAtom, picked);
      }}
    >
      {KIN_BLOCK_DAYS.map((days) => (
        <Toggle key={days} value={String(days)}>
          {KIN_DEVELOPER_COPY.days(days)}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function TopBlocks(props: { readonly target: KinDeveloperTarget }) {
  const { environmentId, orgId } = props.target;
  const days = useAtomValue(kinDeveloperDaysAtom);
  const atom = kinClient.blocksTop({ environmentId, input: { orgId, days } });
  const result = useAtomValue(atom);
  return (
    <div className="flex flex-col gap-3">
      <DaysChoice days={days} />
      {!AsyncResult.isSuccess(result) ? (
        AsyncResult.isFailure(result) ? (
          <KinDeveloperFailed onRetry={() => appAtomRegistry.refresh(atom)} />
        ) : (
          <KinDeveloperLoading />
        )
      ) : result.value.groups.length === 0 ? (
        <KinDeveloperQuiet>{KIN_DEVELOPER_COPY.noBlocks}</KinDeveloperQuiet>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {result.value.groups.map((group) => (
            <li key={`${group.rule}|${group.detail ?? ""}|${group.attempted}|${group.place}`}>
              <TopRow target={props.target} days={days} group={group} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TopRow(props: {
  readonly target: KinDeveloperTarget;
  readonly days: KinBlockDays;
  readonly group: KinBlockGroup;
}) {
  const { group } = props;
  const rule = kinBlockRule(group.rule, group.detail);
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-start gap-2 px-3 py-2.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium text-foreground">{rule.name}</span>
          <span className="text-xs text-muted-foreground">{kinBlockGroupLine(group)}</span>
        </span>
        <Badge variant="outline">{group.count}</Badge>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-3 px-3 pb-3 ps-9">
          <div className="flex flex-col gap-1 text-xs">
            <p className="text-foreground">{rule.stops}</p>
            <p className="text-muted-foreground">
              {rule.shown === null
                ? KIN_DEVELOPER_COPY.silent
                : `${KIN_DEVELOPER_COPY.shown}: “${rule.shown}”`}
            </p>
          </div>
          <BlockList
            target={props.target}
            input={{
              orgId: props.target.orgId,
              days: props.days,
              rule: group.rule,
              ...(group.detail === undefined ? {} : { detail: group.detail }),
              attempted: group.attempted,
              place: group.place,
            }}
            showRule={false}
            empty={KIN_DEVELOPER_COPY.noBlocks}
          />
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function BlockList(props: {
  readonly target: KinDeveloperTarget;
  readonly input: KinBlocksRecentInput;
  readonly showRule: boolean;
  readonly empty: string;
}) {
  const { environmentId, orgId } = props.target;
  const atom = kinClient.blocksRecent({ environmentId, input: props.input });
  const result = useAtomValue(atom);
  const read = useAtomCommand(kinClient.blocksRecentRead, { reportFailure: false });
  const asPage = (page: {
    readonly blocks: ReadonlyArray<KinBlock>;
    readonly next: KinBlocksCursor | null;
  }) => ({
    rows: page.blocks,
    next: page.next,
  });
  return (
    <KinDeveloperFeed
      result={pageResult(result, asPage)}
      onRetry={() => appAtomRegistry.refresh(atom)}
      readMore={async (before) =>
        pageResult(await read({ environmentId, input: { ...props.input, before } }), asPage)
      }
      rowKey={(block) => String(block.seq)}
      renderRow={(block) => (
        <KinBlockRow
          block={block}
          showRule={props.showRule}
          environmentId={environmentId}
          orgId={orgId}
        />
      )}
      empty={props.empty}
    />
  );
}
