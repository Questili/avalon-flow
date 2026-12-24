import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonMailCan,
  avalonMailIsSame,
  avalonMailTakesOut,
  useAvalonFeedMail,
  type AvalonMailActs,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import {
  formatAvalonWhen,
  type AvalonEngineCard,
  type AvalonEngineFeed,
  type AvalonEngineFeedDo,
  type AvalonEngineFeedItem,
} from "@t3tools/contracts";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { GovernGap, GovernNotice, GovernPage } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import { useAvalonEngineFeeds } from "./useAvalonEngineGovern";

/** Mail that becomes records of this Space: whose, how it is read, and what waits for a look. */
export function EngineGovernMail(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly kinds: AvalonEngineCard["kinds"];
  readonly online: boolean;
  /** What this person paid themselves, from their own mailbox. */
  readonly own?: boolean;
  /** Opens how one sender's mail is read, or a new sender. */
  readonly onEdit: (feed: string) => void;
}) {
  const { target, kinds, online } = props;
  const gt = useGT();
  const m = useMessages();
  const { feeds, refresh, ...acts } = useAvalonEngineFeeds(target, props.space, props.own);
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
            {feeds.value.feeds.map((feed) => (
              <Sender
                key={feed.feedId}
                feed={feed}
                kind={kinds.find((one) => one.kind === feed.plan.kind)?.one ?? feed.plan.kind}
                acts={acts}
                blocked={governBlocked({ ...acts, online })}
                onEdit={() => {
                  acts.clear();
                  props.onEdit(feed.feedId);
                }}
                onProblem={onProblem}
              />
            ))}
            {kinds.length === 0 ? (
              <EmptyState
                variant="plain"
                title={gt`No records of its own`}
                detail={gt`Set this up in a Space that keeps records.`}
              />
            ) : (
              <ListSection>
                {feeds.value.refused !== undefined ? (
                  <ListRowLayout icon="lock" label={feeds.value.refused} />
                ) : feeds.value.feeds.length > 0 ? null : (
                  <ListRowLayout
                    label={m(
                      feeds.value.mailbox === false
                        ? AVALON_ENGINE_MAIL_COPY.ownMailboxFirst
                        : AVALON_ENGINE_MAIL_COPY.noSenderYet,
                    )}
                    disabled
                  />
                )}
                <ListActionRow
                  icon="plus"
                  tone="accent"
                  label={m(AVALON_ENGINE_MAIL_COPY.addASender)}
                  disabled={
                    feeds.value.mailbox === false ||
                    feeds.value.refused !== undefined ||
                    governBlocked({ ...acts, online })
                  }
                  onPress={() => {
                    acts.clear();
                    props.onEdit("new");
                  }}
                />
              </ListSection>
            )}
            {feeds.value.statement === undefined ? null : (
              <Statements
                statement={feeds.value.statement}
                acts={acts}
                blocked={governBlocked({ ...acts, online })}
                refused={feeds.value.refused !== undefined}
                onPick={() => {
                  acts.clear();
                  props.onEdit("statement");
                }}
                onProblem={onProblem}
              />
            )}
          </>
        )
      }
    </GovernPage>
  );
}

/** What they picked from their own statements, and the way to pick more. */
function Statements(props: {
  readonly statement: AvalonEngineFeed | null;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly refused: boolean;
  readonly onPick: () => void;
  readonly onProblem: () => void;
}) {
  const { statement, blocked } = props;
  const m = useMessages();
  return (
    <ListSection title={m(AVALON_ENGINE_MAIL_COPY.fromStatements)}>
      {statement === null || statement.made === 0 ? null : (
        <Picked {...props} statement={statement} />
      )}
      <ListActionRow
        icon="doc.text"
        tone="accent"
        label={m(AVALON_ENGINE_MAIL_COPY.pickFromStatement)}
        disabled={blocked || props.refused}
        onPress={props.onPick}
      />
    </ListSection>
  );
}

function Picked(props: {
  readonly statement: AvalonEngineFeed;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly onProblem: () => void;
}) {
  const { acts, blocked, statement } = props;
  const gt = useGT();
  const m = useMessages();
  const mail = useAvalonFeedMail(statement, acts);
  const said = saidBy(props.onProblem);
  const askRemove = () =>
    void Dialog.confirm({
      title: m(AVALON_ENGINE_MAIL_COPY.forgetPickedAsk),
      message: m(AVALON_ENGINE_MAIL_COPY.forgetPickedDetail),
      confirmText: gt({ context: "button, takes a sender away" })`Remove`,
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
        description={m(AVALON_ENGINE_MAIL_COPY.pickedAdded(statement.made))}
        disabled={mail.items === null && blocked}
        onPress={mail.items === null ? mail.show : mail.hide}
      />
      {mail.items?.map((item) => (
        <Mail
          key={item.itemId}
          item={item}
          own
          picked
          blocked={blocked}
          onDecide={(what) => void mail.decide(item, what).then(said)}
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
          label={gt({ context: "button, takes a sender away" })`Remove`}
          disabled={blocked}
          onPress={askRemove}
        />
      )}
    </>
  );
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
  const { address, subject } = feed.plan;
  const states = {
    on: gt({ context: "state, mail from this sender becomes records" })`On`,
    paused: gt({ context: "state, mail from this sender waits" })`Paused`,
    proposed: m(AVALON_ENGINE_MAIL_COPY.notOnYet),
    removed: gt({ context: "state, taken away" })`Removed`,
  };
  const counts = [
    gt`${{ made: feed.made }} added`,
    ...(feed.waiting === 0 ? [] : [gt`${{ waiting: feed.waiting }} waiting`]),
    ...(feed.held === 0
      ? []
      : [
          gt`${plural(
            { held: feed.held },
            {
              one: part`${{ held: feed.held }} needs a look`,
              other: part`${{ held: feed.held }} need a look`,
            },
          )}`,
        ]),
  ];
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
      confirmText: gt({ context: "button, takes a sender away" })`Remove`,
      destructive: true,
      onConfirm: () => turn("removed"),
    });
  return (
    <ListSection title={address}>
      <ListRowLayout
        label={
          acts.own
            ? m(AVALON_ENGINE_MAIL_COPY.asksOnce)
            : subject === undefined
              ? gt`Each mail becomes: ${{ kind }}`
              : gt`Each mail with “${{ subject }}” in its subject becomes: ${{ kind }}`
        }
        description={[
          ...(acts.own && subject !== undefined
            ? [m(AVALON_ENGINE_MAIL_COPY.onlyWithSubject(subject))]
            : []),
          `${states[feed.state]}. ${counts.join(", ")}.`,
          ...(feed.onBy === null || feed.state !== "on" || acts.own
            ? []
            : [gt`Made with the rights of ${{ name: feed.onBy.name }}.`]),
          ...(feed.why === null ? [] : [feed.why]),
        ].join("\n")}
      />
      {feed.state === "on" ? (
        <ListActionRow
          icon="pause"
          tone="accent"
          label={gt({ context: "button, stops making records from mail for now" })`Pause`}
          disabled={blocked}
          onPress={() => turn("paused")}
        />
      ) : feed.state === "paused" ? (
        <ListActionRow
          icon="play"
          tone="accent"
          label={gt({ context: "button, starts making records from mail" })`Turn on`}
          disabled={blocked}
          onPress={askOn}
        />
      ) : null}
      <ListActionRow
        icon="slider.horizontal.3"
        tone="accent"
        label={feed.state === "proposed" ? gt`Try and turn on` : gt`Change`}
        disabled={blocked}
        onPress={props.onEdit}
      />
      {!acts.own && feed.made + feed.waiting + feed.held === 0 ? null : (
        <ListActionRow
          icon="envelope"
          tone="accent"
          label={mail.items === null ? m(AVALON_ENGINE_MAIL_COPY.showItsMail) : gt`Hide its mail`}
          disabled={mail.items === null && blocked}
          onPress={mail.items === null ? mail.show : mail.hide}
        />
      )}
      {mail.items?.map((item) => (
        <Mail
          key={item.itemId}
          item={item}
          own={acts.own}
          blocked={blocked}
          onDecide={(what) => void mail.decide(item, what).then(said)}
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
      <ListActionRow
        icon="trash"
        tone="danger"
        label={gt({ context: "button, takes a sender away" })`Remove`}
        disabled={blocked}
        onPress={askRemove}
      />
    </ListSection>
  );
}

/** What one mail became, and what an owner does with one that waits for them. */
function Mail(props: {
  readonly item: AvalonEngineFeedItem;
  readonly own: boolean;
  /** A line of a statement, not a mail. */
  readonly picked?: boolean;
  readonly blocked: boolean;
  readonly onDecide: (what: AvalonEngineFeedDo) => void;
}) {
  const { item, own, picked = false, blocked, onDecide } = props;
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
    never: m(AVALON_ENGINE_MAIL_COPY.noNever),
    undo: m(AVALON_ENGINE_MAIL_COPY.takeItOut),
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
            {can.map((what) => (
              <Button
                key={what}
                size="compact"
                tone="outline"
                label={
                  avalonMailIsSame(item, what, own)
                    ? m(AVALON_ENGINE_MAIL_COPY.samePayment)
                    : does[what]
                }
                disabled={blocked}
                onPress={() =>
                  avalonMailTakesOut(item, what)
                    ? void Dialog.confirm({
                        title: m(AVALON_ENGINE_MAIL_COPY.takeOutAsk),
                        message: m(
                          what === "never"
                            ? AVALON_ENGINE_MAIL_COPY.takeOutNever
                            : picked
                              ? AVALON_ENGINE_MAIL_COPY.takeOutPicked
                              : AVALON_ENGINE_MAIL_COPY.takeOutDetail,
                        ),
                        confirmText: does[what],
                        destructive: true,
                        onConfirm: () => onDecide(what),
                      })
                    : onDecide(what)
                }
              />
            ))}
          </View>
        )
      }
    />
  );
}
