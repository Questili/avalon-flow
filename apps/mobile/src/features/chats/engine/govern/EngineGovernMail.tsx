import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonMailBack,
  avalonMailCan,
  avalonMailIsSame,
  avalonMailSince,
  avalonMailTakesOut,
  avalonPickedRow,
  useAvalonFeedMail,
  type AvalonMailActs,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedDo,
  AvalonEngineFeedItem,
} from "@t3tools/contracts/avalonEngineFeeds";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { RecordRow } from "../../../../components/ui/RecordRow";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { ThemedSwitch } from "../../../../components/ui/ThemedSwitch";
import { AvalonBadge } from "../../components/AvalonMarks";
import { Menu } from "../../components/AvalonMenu";
import { AVALON_ACTION_ICONS } from "../../components/avalonMenus";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { GovernGap, GovernNotice, GovernPage } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import { useAvalonEngineFeeds } from "./useAvalonEngineGovern";
import { EngineReadOlder } from "./EngineReadOlder";

/** Mail that becomes records of this Space: whose, how it is read, and what waits for a look. */
export function EngineGovernMail(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly kinds: AvalonEngineCard["kinds"];
  readonly online: boolean;
  /** What this person paid themselves, from their own mailbox. */
  readonly own?: boolean;
  /** How many lines of a statement they just added, which are then on show. */
  readonly added?: number | undefined;
  /** The Spaces inside this one, which take mail of their own. */
  readonly parts?: ReadonlyArray<{ readonly space: string; readonly name: string }>;
  readonly onPart?: (part: { readonly space: string; readonly name: string }) => void;
  /** Adds one thing they paid by hand; absent where they can't. */
  readonly onAddOne?: (() => void) | undefined;
  /** Opens how one sender's mail is read, or a new sender. */
  readonly onEdit: (feed: string) => void;
}) {
  const { target, kinds, online } = props;
  const gt = useGT();
  const m = useMessages();
  const { feeds, refresh, ...acts } = useAvalonEngineFeeds(target, props.space, props.own);
  const navigation = useNavigation();
  const blocked = governBlocked({ ...acts, online });
  const { added, parts = [] } = props;
  const isWithoutMailbox = feeds._tag === "ready" && feeds.value.mailbox === false;
  const again = useEffectEvent(refresh);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a mailbox is connected on its own screen, and nothing tells this one when they come back from it
  useEffect(
    () => (isWithoutMailbox ? navigation.addListener("focus", () => again()) : undefined),
    [isWithoutMailbox, navigation],
  );
  const statements = (
    {
      statement,
      refused,
    }: { readonly statement?: AvalonEngineFeed | null; readonly refused?: string },
    onProblem: () => void,
  ) =>
    statement === undefined ? null : (
      <>
        {added === undefined ? null : (
          <Notice icon="checkmark.circle" message={m(AVALON_ENGINE_MAIL_COPY.pickedAdded(added))} />
        )}
        <Statements
          statement={statement}
          added={added}
          acts={acts}
          blocked={blocked}
          refused={refused !== undefined}
          onPick={() => {
            acts.clear();
            props.onEdit("statement");
          }}
          onProblem={onProblem}
          onRecord={(record) =>
            navigation.dispatch(
              StackActions.push("AvalonEngineRecord", { ...target, space: props.space, record }),
            )
          }
        />
      </>
    );
  return (
    <GovernPage
      title={
        acts.own
          ? m(AVALON_ENGINE_MAIL_COPY.whatIPaid)
          : gt({ context: "tab, mail that becomes records of a Space" })`From mail`
      }
      spaceName={props.spaceName}
      own={acts.own}
      refresh={refresh}
    >
      {(onProblem) =>
        feeds._tag !== "ready" ? (
          <GovernGap target={target} state={feeds} online={online} onRetry={refresh} />
        ) : (
          <>
            <GovernNotice
              online={online}
              may={acts.may}
              problem={acts.problem}
              onDismiss={acts.clear}
            />
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {m(acts.own ? AVALON_ENGINE_MAIL_COPY.ownIntro : AVALON_ENGINE_MAIL_COPY.intro)}
            </Text>
            {props.onAddOne === undefined ? null : (
              <Button
                fullWidth
                tone="primary"
                label={m(AVALON_ENGINE_MAIL_COPY.addOne)}
                disabled={!online}
                onPress={props.onAddOne}
              />
            )}
            {isWithoutMailbox || added !== undefined ? statements(feeds.value, onProblem) : null}
            {feeds.value.feeds.map((feed) => (
              <Sender
                key={feed.feedId}
                feed={feed}
                kind={kinds.find((one) => one.kind === feed.plan.kind)?.one ?? feed.plan.kind}
                acts={acts}
                blocked={blocked}
                onEdit={() => {
                  acts.clear();
                  props.onEdit(feed.feedId);
                }}
                onProblem={onProblem}
              />
            ))}
            {kinds.length === 0 ? (
              parts.length > 0 ? null : (
                <EmptyState
                  variant="plain"
                  title={gt`No records of its own`}
                  detail={gt`Set this up in a Space that keeps records.`}
                />
              )
            ) : (
              <ListSection
                {...(acts.own ? { title: m(AVALON_ENGINE_MAIL_COPY.fromYourMail) } : {})}
              >
                {feeds.value.refused !== undefined ? (
                  <ListRowLayout icon="lock" label={feeds.value.refused} />
                ) : feeds.value.feeds.length > 0 || acts.own ? null : (
                  <ListRowLayout label={m(AVALON_ENGINE_MAIL_COPY.noSenderYet)} disabled />
                )}
                <ListActionRow
                  icon={isWithoutMailbox ? "envelope" : "plus"}
                  tone="accent"
                  label={m(
                    isWithoutMailbox
                      ? AVALON_ENGINE_MAIL_COPY.connectMailbox
                      : AVALON_ENGINE_MAIL_COPY.addASender,
                  )}
                  disabled={feeds.value.refused !== undefined || blocked}
                  onPress={() => {
                    acts.clear();
                    if (isWithoutMailbox) navigation.navigate("AvalonMyMailbox", { ...target });
                    else props.onEdit("new");
                  }}
                />
              </ListSection>
            )}
            {(feeds.value.follows ?? []).length === 0 ? null : (
              <ListSection
                title={m(AVALON_ENGINE_MAIL_COPY.addedWithoutAsking)}
                footer={m(AVALON_ENGINE_MAIL_COPY.addedWithoutAskingHint)}
              >
                {feeds.value.follows?.map(({ name, shop }) => (
                  <ListRowLayout
                    key={shop}
                    label={name}
                    accessory={
                      <Button
                        tone="text"
                        size="compact"
                        label={m(AVALON_ENGINE_MAIL_COPY.stopShop)}
                        accessibilityLabel={m(AVALON_ENGINE_MAIL_COPY.stopShopName(name))}
                        disabled={blocked}
                        onPress={() => void acts.stopShop(shop).then(saidBy(onProblem))}
                      />
                    }
                  />
                ))}
              </ListSection>
            )}
            {parts.length === 0 ? null : (
              <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.oneSpaceAtATime)}>
                {parts.map((one) => (
                  <ListRow key={one.space} label={one.name} onPress={() => props.onPart?.(one)} />
                ))}
              </ListSection>
            )}
            {isWithoutMailbox || added !== undefined ? null : statements(feeds.value, onProblem)}
          </>
        )
      }
    </GovernPage>
  );
}

/** What they picked from their own statements, and the way to pick more. */
function Statements(props: {
  readonly statement: AvalonEngineFeed | null;
  readonly added: number | undefined;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly refused: boolean;
  readonly onPick: () => void;
  readonly onProblem: () => void;
  readonly onRecord: (record: string) => void;
}) {
  const { statement, blocked } = props;
  const m = useMessages();
  return (
    <ListSection title={m(AVALON_ENGINE_MAIL_COPY.fromStatements)}>
      <ListActionRow
        icon="doc.text"
        tone="accent"
        label={m(AVALON_ENGINE_MAIL_COPY.pickFromStatement)}
        disabled={blocked || props.refused}
        onPress={props.onPick}
      />
      {statement === null ? null : (
        <Picked
          key={props.added}
          {...props}
          statement={statement}
          startsOpen={props.added !== undefined}
        />
      )}
    </ListSection>
  );
}

function Picked(props: {
  readonly statement: AvalonEngineFeed;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly startsOpen: boolean;
  readonly onProblem: () => void;
  readonly onRecord: (record: string) => void;
}) {
  const { acts, blocked, statement } = props;
  const gt = useGT();
  const m = useMessages();
  const mail = useAvalonFeedMail(statement, acts, props.startsOpen);
  const said = saidBy(props.onProblem);
  const [holding, setHolding] = useState<AvalonEngineFeedItem | null>(null);
  const decide = (item: AvalonEngineFeedItem, what: AvalonEngineFeedDo) =>
    void mail.decide(item, what).then(said);
  const askRemove = () =>
    void Dialog.confirm({
      title: m(AVALON_ENGINE_MAIL_COPY.forgetPickedAsk),
      message: m(AVALON_ENGINE_MAIL_COPY.forgetPickedDetail),
      confirmText: m(AVALON_ENGINE_MAIL_COPY.forgetPicked),
      destructive: true,
      onConfirm: () =>
        void acts
          .turn({ feedId: statement.feedId, to: "removed", mark: statement.mark })
          .then(said),
    });
  return (
    <>
      <ListActionRow
        tone="accent"
        label={m(
          mail.items === null
            ? AVALON_ENGINE_MAIL_COPY.showPicked
            : AVALON_ENGINE_MAIL_COPY.hidePicked,
        )}
        // What was just added is said above, and two counts would read as one of them wrong.
        {...(props.startsOpen
          ? {}
          : { description: m(AVALON_ENGINE_MAIL_COPY.pickedAdded(statement.made)) })}
        disabled={mail.items === null && blocked}
        onPress={mail.items === null ? mail.show : mail.hide}
      />
      {mail.items?.map((item) => (
        <PickedRow
          key={item.itemId}
          item={item}
          blocked={blocked}
          onRecord={props.onRecord}
          onHold={() => setHolding(item)}
        />
      ))}
      {mail.older === null ? null : (
        <ListActionRow
          tone="accent"
          label={gt`Show older`}
          disabled={blocked}
          onPress={mail.older}
        />
      )}
      {mail.items === null ? null : (
        <ListActionRow
          icon="trash"
          tone="danger"
          label={m(AVALON_ENGINE_MAIL_COPY.forgetPicked)}
          disabled={blocked}
          onPress={askRemove}
        />
      )}
      {holding === null ? null : (
        <PickedMoves
          item={holding}
          onClose={() => setHolding(null)}
          onDecide={(what) => decide(holding, what)}
        />
      )}
    </>
  );
}

/** One of them as Spending lists it: a tap opens its record, and its own menu takes it out. */
function PickedRow(props: {
  readonly item: AvalonEngineFeedItem;
  readonly blocked: boolean;
  readonly onRecord: (record: string) => void;
  readonly onHold: () => void;
}) {
  const { item, onHold, onRecord } = props;
  const gt = useGT();
  const { name, amount, line } = avalonPickedRow(item, engineLocale(useLocale()));
  const { record } = item;
  const isThere = item.state === "made";
  const canHold = !props.blocked && avalonMailCan(item).length > 0;
  return (
    <RecordRow
      title={name}
      accessibilityLabel={[name, amount, line].filter(Boolean).join(", ")}
      separated
      done={!isThere}
      line={line}
      amount={amount ?? undefined}
      onPress={isThere && record !== null ? () => onRecord(record) : undefined}
      onLongPress={canHold ? onHold : undefined}
      more={
        canHold
          ? { label: gt`What you can do with ${{ title: name }}`, onPress: onHold }
          : undefined
      }
    />
  );
}

/** What can be done to one of them. */
function PickedMoves(props: {
  readonly item: AvalonEngineFeedItem;
  readonly onClose: () => void;
  readonly onDecide: (what: AvalonEngineFeedDo) => void;
}) {
  const { item, onClose } = props;
  const m = useMessages();
  const { name } = avalonPickedRow(item, undefined);
  const labels: Partial<Record<AvalonEngineFeedDo, string>> = {
    undo: m(AVALON_ENGINE_MAIL_COPY.takeOut),
    never: m(AVALON_ENGINE_MAIL_COPY.neverThisShop),
    always: m(AVALON_ENGINE_MAIL_COPY.yesAlways),
  };
  const ask = useTakeOut(item, props.onDecide, true);
  return (
    <Sheet title={name} onClose={onClose}>
      <SheetScrollView contentContainerStyle={{ padding: 16 }}>
        <ListSection>
          {avalonMailCan(item).map((what) => {
            const label = labels[what];
            return label === undefined ? null : (
              <ListActionRow
                key={what}
                tone={avalonMailTakesOut(item, what) ? "danger" : "default"}
                label={label}
                onPress={() => {
                  onClose();
                  ask(what);
                }}
              />
            );
          })}
        </ListSection>
      </SheetScrollView>
    </Sheet>
  );
}

/** Does it, or asks first when it takes a record away. `picked`: of a statement, not a mail. */
function useTakeOut(
  item: AvalonEngineFeedItem,
  onDecide: (what: AvalonEngineFeedDo) => void,
  picked = false,
) {
  const m = useMessages();
  const COPY = AVALON_ENGINE_MAIL_COPY;
  return (what: AvalonEngineFeedDo) => {
    if (!avalonMailTakesOut(item, what)) return onDecide(what);
    const isNever = what === "never";
    Dialog.confirm({
      title: m(isNever ? COPY.neverAsk : COPY.takeOutAsk),
      message: m(isNever ? COPY.takeOutNever : picked ? COPY.takeOutPicked : COPY.takeOutDetail),
      confirmText: m(isNever ? COPY.neverThisShop : COPY.takeOut),
      destructive: true,
      onConfirm: () => onDecide(what),
    });
  };
}

const saidBy =
  (onProblem: () => void) =>
  <A,>(done: A | null | false) => {
    if (done === null || done === false) {
      avalonHaptics.error();
      onProblem();
    } else avalonHaptics.success();
  };

function Sender(props: {
  readonly feed: AvalonEngineFeed;
  readonly kind: string;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly onEdit: () => void;
  readonly onProblem: () => void;
}) {
  const { feed, kind, acts, blocked } = props;
  const gt = useGT();
  const m = useMessages();
  const mail = useAvalonFeedMail(feed, acts);
  const [isReadingOlder, setReadingOlder] = useState(false);
  const back = avalonMailBack(feed, engineLocale(useLocale()));
  const { address, subject } = feed.plan;
  const states = {
    on: gt({ context: "state, mail from this sender becomes records" })`On`,
    paused: gt({ context: "state, mail from this sender waits" })`Paused`,
    proposed: m(AVALON_ENGINE_MAIL_COPY.notOnYet),
    removed: gt({ context: "state, taken away" })`Removed`,
  };
  const said = saidBy(props.onProblem);
  const turn = (to: "on" | "paused" | "removed") =>
    void acts.turn({ feedId: feed.feedId, to, mark: feed.mark }).then(said);
  const askOn = () =>
    void Dialog.confirm({
      title: m(AVALON_ENGINE_MAIL_COPY.turnOnMailFrom(address)),
      message: m(
        acts.own ? AVALON_ENGINE_MAIL_COPY.ownTurnBackOn : AVALON_ENGINE_MAIL_COPY.turnBackOn,
      ),
      confirmText: gt({ context: "button, starts making records from mail" })`Turn on`,
      onConfirm: () => turn("on"),
    });
  const askRemove = () =>
    void Dialog.confirm({
      title: gt`Remove ${{ address }}?`,
      message: acts.own
        ? m(AVALON_ENGINE_MAIL_COPY.ownRemoveDetail)
        : gt`Its mail stops becoming records, and what still waits is let go. Records already made stay.`,
      confirmText: m(AVALON_ENGINE_MAIL_COPY.removeSender),
      destructive: true,
      onConfirm: () => turn("removed"),
    });
  const hasMail = acts.own || feed.made + feed.waiting + feed.held > 0;
  const toggleMail = mail.items === null ? mail.show : mail.hide;
  const mailBadge = {
    expanded: mail.items !== null,
    disabled: mail.items === null && blocked,
    onPress: toggleMail,
  };
  const actions = [
    {
      id: "edit",
      title: gt`Change`,
      image: AVALON_ACTION_ICONS.change,
      attributes: { disabled: blocked },
    },
    ...(hasMail
      ? [
          {
            id: "mail",
            title:
              mail.items === null
                ? m(AVALON_ENGINE_MAIL_COPY.showItsMail)
                : m(AVALON_ENGINE_MAIL_COPY.hideItsMail),
            image: "envelope" as const,
            attributes: { disabled: mail.items === null && blocked },
          },
        ]
      : []),
    ...(acts.own && feed.state === "on"
      ? [
          {
            id: "older",
            title: m(AVALON_ENGINE_MAIL_COPY.readOlder),
            image: AVALON_ACTION_ICONS.history,
            attributes: { disabled: blocked },
          },
        ]
      : []),
    {
      id: "remove",
      title: m(AVALON_ENGINE_MAIL_COPY.removeSender),
      image: AVALON_ACTION_ICONS.remove,
      attributes: { destructive: true, disabled: blocked },
    },
  ];
  return (
    <ListSection>
      <ListRowLayout
        label={address}
        description={[
          acts.own
            ? m(AVALON_ENGINE_MAIL_COPY.asksOnce)
            : subject === undefined
              ? gt`Each mail becomes: ${{ kind }}`
              : gt`Each mail with “${{ subject }}” in its subject becomes: ${{ kind }}`,
          ...(acts.own && subject !== undefined
            ? [m(AVALON_ENGINE_MAIL_COPY.onlyWithSubject(subject))]
            : []),
          ...(feed.onBy === null || feed.state !== "on" || acts.own
            ? []
            : [gt`Made with the rights of ${{ name: feed.onBy.name }}.`]),
          ...(back === null ? [] : [m(back)]),
          ...(feed.why === null ? [] : [feed.why]),
        ].join("\n")}
        accessory={
          <View className="flex-row items-center gap-1 self-start">
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={gt`More for ${{ name: address }}`}
              actions={actions}
              onPressAction={({ nativeEvent: { event } }) =>
                event === "edit"
                  ? props.onEdit()
                  : event === "mail"
                    ? toggleMail()
                    : event === "older"
                      ? setReadingOlder(true)
                      : askRemove()
              }
            >
              <View className="size-11 items-center justify-center android:size-12">
                <SymbolView
                  name="ellipsis"
                  size={18}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </View>
            </Menu>
            {feed.state !== "on" && feed.state !== "paused" ? null : (
              <ThemedSwitch
                accessibilityLabel={address}
                disabled={blocked}
                style={{ alignSelf: "center" }}
                value={feed.state === "on"}
                onValueChange={(on) => (on ? askOn() : turn("paused"))}
              />
            )}
          </View>
        }
        meta={
          <View className="flex-row flex-wrap items-center gap-2 pt-1.5">
            <AvalonBadge tone={feed.state === "on" ? "ok" : "neutral"} label={states[feed.state]} />
            {feed.held === 0 ? null : (
              <AvalonBadge
                tone="warning"
                icon="exclamationmark.circle"
                label={gt`${plural(
                  { held: feed.held },
                  {
                    one: part`${{ held: feed.held }} needs a look`,
                    other: part`${{ held: feed.held }} need a look`,
                  },
                )}`}
                {...mailBadge}
              />
            )}
            {feed.waiting === 0 ? null : (
              <AvalonBadge label={gt`${{ waiting: feed.waiting }} waiting`} {...mailBadge} />
            )}
            {feed.made === 0 ? null : (
              <AvalonBadge label={gt`${{ made: feed.made }} added`} {...mailBadge} />
            )}
          </View>
        }
      />
      {feed.state !== "proposed" ? null : (
        <ListActionRow
          icon="play"
          tone="accent"
          label={gt`Try and turn on`}
          disabled={blocked}
          onPress={props.onEdit}
        />
      )}
      {mail.items?.map((item) => (
        <Mail
          key={item.itemId}
          item={item}
          own={acts.own}
          blocked={blocked}
          onDecide={(what, subscription) => void mail.decide(item, what, subscription).then(said)}
        />
      ))}
      {mail.older === null ? null : (
        <ListActionRow
          tone="accent"
          label={gt`Show older`}
          disabled={blocked}
          onPress={mail.older}
        />
      )}
      {isReadingOlder ? (
        <EngineReadOlder
          address={address}
          onClose={() => setReadingOlder(false)}
          onRead={(day) =>
            void acts
              .turn({ feedId: feed.feedId, to: "on", mark: feed.mark, ...avalonMailSince(day) })
              .then(said)
          }
        />
      ) : null}
    </ListSection>
  );
}

/** What one mail became, and what an owner does with one that waits for them. */
function Mail(props: {
  readonly item: AvalonEngineFeedItem;
  readonly own: boolean;
  readonly blocked: boolean;
  readonly onDecide: (what: AvalonEngineFeedDo, subscription?: string) => void;
}) {
  const { item, own, blocked, onDecide } = props;
  const decide = useTakeOut(item, onDecide);
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const states: Record<AvalonEngineFeedItem["state"], string> = {
    made: gt({ context: "state of a mail, its record was made" })`Added`,
    waiting: gt({ context: "state of a mail, its turn comes" })`Waiting`,
    held: gt({ context: "state of a mail, a person has to decide" })`Needs a look`,
    skipped: gt({ context: "state of a mail, no record is made" })`Passed over`,
  };
  const can = avalonMailCan(item);
  const does: Record<AvalonEngineFeedDo, string> = {
    again: gt`Read it again`,
    add: gt`Add it anyway`,
    skip: gt`Pass over`,
    always: m(AVALON_ENGINE_MAIL_COPY.yesAlways),
    once: m(AVALON_ENGINE_MAIL_COPY.onlyThisOne),
    never: m(AVALON_ENGINE_MAIL_COPY.neverThisShop),
    undo: m(AVALON_ENGINE_MAIL_COPY.takeOut),
  };
  const when = formatAvalonWhen(item.receivedAt, "dateTime", {
    locale,
  });
  return (
    <ListRowLayout
      label={item.subject || (item.state === "waiting" ? gt`Not read yet` : gt`(no subject)`)}
      description={[
        `${states[item.state]}, ${when}`,
        ...(item.why === null ? [] : [item.why]),
        ...(item.shop === undefined ? [] : [m(AVALON_ENGINE_MAIL_COPY.forTheCompany(item.shop))]),
        ...item.same.map((record) => gt`Already there: ${{ title: record.title }}`),
      ].join("\n")}
      meta={
        can.length === 0 ? undefined : (
          <View className="flex-row flex-wrap gap-2 pt-2">
            {item.which?.map(({ id, title }) => (
              <Button
                key={id}
                size="compact"
                tone="outline"
                label={title}
                disabled={blocked}
                onPress={() => onDecide("add", id)}
              />
            ))}
            {can.map((what) => (
              <Button
                key={what}
                size="compact"
                tone="outline"
                label={
                  avalonMailIsSame(item, what, own)
                    ? m(AVALON_ENGINE_MAIL_COPY.samePayment)
                    : what === "add" && item.which !== undefined
                      ? m(AVALON_ENGINE_MAIL_COPY.noneOfThese)
                      : does[what]
                }
                disabled={blocked}
                onPress={() => decide(what)}
              />
            ))}
          </View>
        )
      }
    />
  );
}
