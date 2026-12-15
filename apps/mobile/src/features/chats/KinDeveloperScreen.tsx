import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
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
  kinDeveloperAtoms,
  kinDeveloperChatBlocksInput,
  kinDeveloperChatFocus,
  kinDeveloperChatWhyInput,
  kinDeveloperSection,
  kinDeveloperTurnsInput,
  kinWhySectionRows,
  type KinDeveloperChatFocus,
  type KinDeveloperFocus,
  type KinDeveloperSection,
  type KinDeveloperTarget,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import {
  EnvironmentId,
  KIN_WHY_HEALTH_LATER_KINDS,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinWakeupId,
  type KinBlock,
  type KinBlockGroup,
  type KinBlocksCursor,
  type KinBlocksRecentInput,
  type KinWhyEntry,
  type KinWhyHealthEntry,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, type Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RowPressable } from "../../components/ui/RowPressable";
import { KinSegmentedControl } from "./components/KinSegmentedControl";
import { subscribeAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import {
  KinBlockRow,
  KinDeveloperFeed,
  KinDeveloperQuiet,
  KinWhyHealthRow,
  KinWhyRow,
} from "./components/KinDeveloperRows";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import {
  kinDeveloperServersAtom,
  useKinDeveloperLastSection,
  useKinDeveloperOn,
  useSaveKinDeveloper,
} from "./state/kinDeveloper";
import { kinClient } from "./state/kinClient";
import { useKinHostAt } from "./state/useKinHost";

/** A section to open on, or one reply (`wakeupId`) or message (`messageId`) in a chat. */
export type KinDeveloperParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly section?: string;
  readonly chatId?: string;
  readonly wakeupId?: string;
  readonly messageId?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeChatId = Schema.decodeUnknownOption(KinChatId);
const decodeWakeupId = Schema.decodeUnknownOption(KinWakeupId);
const decodeMessageId = Schema.decodeUnknownOption(KinMessageId);

const pageResult = <A, B>(
  result: AsyncResult.AsyncResult<A, unknown>,
  map: (value: A) => B,
): AsyncResult.AsyncResult<B, unknown> => AsyncResult.map(result, map);

const whyKey = (entry: { readonly kind: string; readonly id: string }) =>
  `${entry.kind}:${entry.id}`;

/**
 * The developer screen: what Avalon Flow's rules stopped and why something didn't happen, for
 * the owner and co-owners. Reads on open, on pull, and when the app comes back to the front.
 */
export function KinDeveloperScreen({ route }: StaticScreenProps<KinDeveloperParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <KinWorkFrame title={KIN_DEVELOPER_COPY.title} onBack={() => navigation.goBack()}>
        {null}
      </KinWorkFrame>
    );
  const chatId = Option.getOrNull(decodeChatId(route.params.chatId));
  const focus: KinDeveloperFocus | null =
    chatId === null
      ? null
      : {
          environmentId,
          chatId,
          wakeupId: Option.getOrNull(decodeWakeupId(route.params.wakeupId)),
          messageId: Option.getOrNull(decodeMessageId(route.params.messageId)),
        };
  return (
    <KinDeveloperPage
      environmentId={environmentId}
      orgId={orgId}
      focus={focus}
      section={kinDeveloperSection(route.params.section ?? null)}
    />
  );
}

export function KinDeveloperPage(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly focus: KinDeveloperFocus | null;
  readonly section: KinDeveloperSection | null;
}) {
  const { environmentId, orgId, focus } = props;
  const navigation = useNavigation();
  const permitted = useAtomValue(kinClient.blocksTopRead.permissionAtom(environmentId));
  const on = useKinDeveloperOn();
  const host = useKinHostAt(environmentId);
  const last = useKinDeveloperLastSection();
  const save = useSaveKinDeveloper();
  const [picked, setPicked] = useState<KinDeveloperSection | null>(null);
  const section = picked ?? props.section ?? (focus === null ? (last ?? "blocks") : "chat");
  const [days, setDays] = useState<KinBlockDays>(1);
  const [generation, setGeneration] = useState(0);
  const target: KinDeveloperTarget = {
    environmentId,
    orgId,
    connected: host._tag === "host" && host.connected,
    chatId: focus?.chatId ?? null,
  };
  const reread = () => {
    if (!permitted) return;
    for (const atom of kinDeveloperAtoms(kinClient, target, { section, focus }, days))
      appAtomRegistry.refresh(atom);
  };
  // The host signals no change for most of these, so coming back to the app reads them again.
  useFocusEffect(() => subscribeAppActive(reread));
  const choose = (next: KinDeveloperSection) => {
    setPicked(next);
    save({ section: next });
  };
  return (
    <KinWorkFrame
      title={KIN_DEVELOPER_COPY.title}
      onBack={() => navigation.goBack()}
      refresh={{
        accessibilityLabel: PANEL.refresh,
        onPress: () => {
          reread();
          setGeneration((at) => at + 1);
        },
      }}
      menus={[
        {
          title: PANEL.section,
          icon: "line.3.horizontal.decrease",
          status: KIN_DEVELOPER_SECTION_COPY[section].label,
          items: KIN_DEVELOPER_SECTIONS.map((one) => ({
            id: one,
            title: KIN_DEVELOPER_SECTION_COPY[one].label,
            selected: one === section,
            onPress: () => choose(one),
          })),
        },
      ]}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {KIN_DEVELOPER_COPY.keeps}
      </Text>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {PANEL.turnOnPhone}
      </Text>
      <KinDeveloperServerLine environmentId={environmentId} />
      {target.connected ? null : <Notice icon="wifi.slash" message={PANEL.reconnecting} />}
      {permitted ? (
        <KinDeveloperSectionView
          key={`${section}:${generation}`}
          section={section}
          focus={focus}
          target={target}
          days={days}
          onDays={setDays}
        />
      ) : (
        <KinDeveloperQuiet>{PANEL.notPermitted}</KinDeveloperQuiet>
      )}
      <View className="flex-row">
        <Button
          tone="outline"
          label={on ? KIN_DEVELOPER_COPY.turnOff : KIN_DEVELOPER_COPY.turnOn}
          onPress={() => {
            save({ on: !on });
            if (on) navigation.goBack();
          }}
        />
      </View>
    </KinWorkFrame>
  );
}

/** Settings › Developer: the switch and the way in, for the owner and co-owners alone. */
export function KinDeveloperSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const permitted = useAtomValue(kinClient.blocksTopRead.permissionAtom(props.environmentId));
  const on = useKinDeveloperOn();
  const save = useSaveKinDeveloper();
  if (!permitted) return null;
  return (
    <SettingsSection title={KIN_DEVELOPER_COPY.title}>
      <SettingsSwitchRow
        icon="wrench.and.screwdriver"
        label={KIN_DEVELOPER_COPY.setting}
        subtitle={gt`Show diagnostics on this phone only.`}
        value={on}
        onValueChange={(next) => save({ on: next })}
      />
      {on ? (
        <SettingsRow
          labelWholeWords
          icon="exclamationmark.shield"
          label={PANEL.open}
          onPress={() =>
            navigation.navigate("KinDeveloper", {
              environmentId: props.environmentId,
              orgId: props.orgId,
            })
          }
        />
      ) : null}
    </SettingsSection>
  );
}

/** Which server this is, said only when the phone is paired with more than one. */
function KinDeveloperServerLine(props: { readonly environmentId: EnvironmentId }) {
  const servers = useAtomValue(kinDeveloperServersAtom);
  if (servers.length < 2) return null;
  const label = servers.find((server) => server.id === props.environmentId)?.label;
  return label === undefined ? null : (
    <Text textRole="footnote" className="px-2 font-t3-medium text-foreground">
      {PANEL.showing(label)}
    </Text>
  );
}

function KinDeveloperSectionView(props: {
  readonly section: KinDeveloperSection;
  readonly focus: KinDeveloperFocus | null;
  readonly target: KinDeveloperTarget;
  readonly days: KinBlockDays;
  readonly onDays: (days: KinBlockDays) => void;
}) {
  const { section, target } = props;
  const body = (() => {
    switch (section) {
      case "chat": {
        const focus = kinDeveloperChatFocus(target, props.focus);
        return focus === null ? (
          <KinDeveloperQuiet>{PANEL.noChatPhone}</KinDeveloperQuiet>
        ) : (
          <ChatSection target={target} focus={focus} />
        );
      }
      case "blocks":
        return <TopBlocks target={target} days={props.days} onDays={props.onDays} />;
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
    <View className="gap-3" accessibilityLabel={KIN_DEVELOPER_SECTION_COPY[section].label}>
      <Text textRole="headline" accessibilityRole="header" className="px-2 text-foreground">
        {KIN_DEVELOPER_SECTION_COPY[section].heading}
      </Text>
      {body}
    </View>
  );
}

type WhyPage<Cursor> = {
  readonly entries: ReadonlyArray<KinWhyEntry>;
  readonly next: Cursor | null;
};
const asWhyPage = <Cursor,>(page: WhyPage<Cursor>) => ({ rows: page.entries, next: page.next });

function WhyFeed<Input extends object, Cursor>(props: {
  readonly target: KinDeveloperTarget;
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<WhyPage<Cursor>, unknown>>;
  readonly input: Input;
  readonly read: (request: {
    readonly environmentId: EnvironmentId;
    readonly input: Input & { readonly before: Cursor };
  }) => Promise<AsyncResult.AsyncResult<WhyPage<Cursor>, unknown>>;
  readonly select?: (rows: ReadonlyArray<KinWhyEntry>) => ReadonlyArray<KinWhyEntry>;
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
  const input = kinDeveloperTurnsInput(orgId, props.section);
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
        pageResult(
          await read({
            environmentId,
            input: { orgId, after, acceptKinds: KIN_WHY_HEALTH_LATER_KINDS },
          }),
          asPage,
        )
      }
      rowKey={whyKey}
      renderRow={(entry) => <KinWhyHealthRow entry={entry} />}
      empty={KIN_DEVELOPER_SECTION_COPY.allowances.empty}
    />
  );
}

function ChatSection(props: {
  readonly target: KinDeveloperTarget;
  readonly focus: KinDeveloperChatFocus;
}) {
  const { environmentId, orgId } = props.target;
  const narrowed = props.focus.wakeupId !== null || props.focus.messageId !== null;
  const [scope, setScope] = useState<"one" | "chat">(narrowed ? "one" : "chat");
  const focus: KinDeveloperChatFocus =
    scope === "one" ? props.focus : { chatId: props.focus.chatId, wakeupId: null, messageId: null };
  const read = useAtomCommand(kinClient.whyChatRead, { reportFailure: false });
  const input = kinDeveloperChatWhyInput(orgId, focus);
  return (
    <View className="gap-4">
      {narrowed ? (
        <KinSegmentedControl
          options={[
            {
              value: "one",
              label: props.focus.wakeupId === null ? PANEL.thisMessage : PANEL.thisTurn,
            },
            { value: "chat", label: PANEL.wholeChat },
          ]}
          selected={scope}
          onSelect={setScope}
        />
      ) : null}
      <View className="gap-2">
        <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
          {PANEL.happened}
        </Text>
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
      </View>
      <View className="gap-2">
        <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
          {PANEL.blocked}
        </Text>
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {focus.wakeupId === null ? KIN_DEVELOPER_COPY.chatMatch : PANEL.turnMatch}
        </Text>
        <BlockList
          key={`${scope}:blocks`}
          target={props.target}
          input={kinDeveloperChatBlocksInput(orgId, focus)}
          showRule
          empty={
            focus.wakeupId === null
              ? KIN_DEVELOPER_COPY.noChatBlocks
              : KIN_DEVELOPER_COPY.noTurnBlocks
          }
        />
      </View>
    </View>
  );
}

function TopBlocks(props: {
  readonly target: KinDeveloperTarget;
  readonly days: KinBlockDays;
  readonly onDays: (days: KinBlockDays) => void;
}) {
  const { environmentId, orgId } = props.target;
  const atom = kinClient.blocksTop({ environmentId, input: { orgId, days: props.days } });
  const result = useAtomValue(atom);
  return (
    <View className="gap-3">
      <KinSegmentedControl
        options={KIN_BLOCK_DAYS.map((days) => ({
          value: days,
          label: KIN_DEVELOPER_COPY.days(days),
        }))}
        selected={props.days}
        onSelect={props.onDays}
      />
      {!AsyncResult.isSuccess(result) ? (
        AsyncResult.isFailure(result) ? (
          <KinLoadFailed
            variant="card"
            title={KIN_DEVELOPER_COPY.failed}
            cause={result}
            onRetry={() => appAtomRegistry.refresh(atom)}
          />
        ) : (
          <KinWorkLoading label={PANEL.loading} />
        )
      ) : result.value.groups.length === 0 ? (
        <KinDeveloperQuiet>{KIN_DEVELOPER_COPY.noBlocks}</KinDeveloperQuiet>
      ) : (
        <ListSection>
          {result.value.groups.map((group, index) => (
            <View
              key={`${group.rule}|${group.detail ?? ""}|${group.attempted}|${group.place}`}
              className={cn(index > 0 && "border-t border-border-subtle")}
            >
              <TopRow target={props.target} days={props.days} group={group} />
            </View>
          ))}
        </ListSection>
      )}
    </View>
  );
}

function TopRow(props: {
  readonly target: KinDeveloperTarget;
  readonly days: KinBlockDays;
  readonly group: KinBlockGroup;
}) {
  const { group } = props;
  const [open, setOpen] = useState(false);
  const rule = kinBlockRule(group.rule, group.detail);
  return (
    <View>
      <RowPressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="flex-row items-start gap-3 px-4 py-3"
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={14}
          tintColorClassName="accent-icon-muted"
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground">
            {rule.name}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {kinBlockGroupLine(group)}
          </Text>
        </View>
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {String(group.count)}
        </Text>
      </RowPressable>
      {open ? (
        <View className="gap-3 px-4 pb-3">
          <View className="gap-1">
            <Text textRole="footnote" className="text-foreground">
              {rule.stops}
            </Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {rule.shown === null
                ? KIN_DEVELOPER_COPY.silent
                : `${KIN_DEVELOPER_COPY.shown}: “${rule.shown}”`}
            </Text>
          </View>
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
        </View>
      ) : null}
    </View>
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
  }) => ({ rows: page.blocks, next: page.next });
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
