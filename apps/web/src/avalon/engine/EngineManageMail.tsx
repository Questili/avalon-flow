import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonItemName,
  avalonMailCan,
  avalonMailIsSame,
  avalonMailTakesOut,
  useAvalonFeedMail,
  type AvalonMailActs,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import {
  formatAvalonWhen,
  type AvalonEngineFeed,
  type AvalonEngineFeedDo,
  type AvalonEngineFeedItem,
} from "@t3tools/contracts";
import { plural, part, useGT, useLocale, useMessages } from "gt-react";
import { FileTextIcon, MailIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import { EngineConnectMailbox } from "./EngineConnectMailbox";
import { EngineMailPlan } from "./EngineMailPlan";
import { EngineOwnStatement } from "./EngineOwnStatement";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { useAvalonEngineFeeds } from "./avalonEngineGovernHooks";

/** Mail that becomes records of this Space: whose, how it is read, and what waits for a look. */
export function EngineManageMail(props: EngineManagePartProps & { readonly own?: boolean }) {
  const { feeds, refresh, ...acts } = useAvalonEngineFeeds(
    props.target,
    props.space.space,
    props.own,
  );
  if (feeds._tag !== "ready")
    return (
      <ManageGap target={props.target} state={feeds} online={props.online} onRetry={refresh} />
    );
  return <EngineMailFeeds {...props} {...feeds.value} acts={acts} refresh={refresh} />;
}

export function EngineMailFeeds(
  props: EngineManagePartProps & {
    readonly feeds: ReadonlyArray<AvalonEngineFeed>;
    readonly senders: ReadonlyArray<string>;
    /** Own mail: whether they have a mailbox to read. */
    readonly mailbox?: boolean | undefined;
    /** Own mail: why they can add none here now. */
    readonly refused?: string | undefined;
    /** Own statements: what they picked, null before the first. A host without them says nothing. */
    readonly statement?: AvalonEngineFeed | null | undefined;
    readonly acts: AvalonMailActs;
    readonly refresh: () => void;
  },
) {
  const { acts, online, space, refused, statement, mailbox = true } = props;
  const m = useMessages();
  const [editing, setEditing] = useState<AvalonEngineFeed | "new" | "statement" | "mailbox" | null>(
    null,
  );
  /** How many lines they just added, which are then on show. */
  const [added, setAdded] = useState<number | null>(null);
  const open = (next: typeof editing) => {
    acts.clear();
    setAdded(null);
    setEditing(next);
  };
  const done = () => open(null);
  if (editing === "statement")
    return (
      <EngineOwnStatement
        online={online}
        acts={acts}
        onDone={(count) => {
          done();
          setAdded(count ?? null);
        }}
      />
    );
  if (editing === "mailbox")
    return (
      <EngineConnectMailbox
        {...props.target}
        onDone={() => {
          props.refresh();
          done();
        }}
      />
    );
  if (editing !== null)
    return (
      <EngineMailPlan
        space={space}
        feed={editing === "new" ? null : editing}
        senders={props.senders}
        online={online}
        acts={acts}
        onDone={done}
      />
    );
  const blocked = acts.busy || !online || !acts.may;
  const statements =
    statement === undefined ? null : (
      <Statements
        {...props}
        statement={statement}
        blocked={blocked}
        added={added}
        onPick={() => open("statement")}
      />
    );
  // Without a mailbox it is what works right away, and what was just added is what they look for.
  const isStatementFirst = !mailbox || added !== null;
  return (
    <>
      <ManageNotice online={online} may={acts.may} problem={acts.problem} />
      <p className="text-sm text-muted-foreground">
        {m(acts.own ? AVALON_ENGINE_MAIL_COPY.ownIntro : AVALON_ENGINE_MAIL_COPY.intro)}
      </p>
      {refused === undefined ? null : <SpaceNote>{refused}</SpaceNote>}
      {isStatementFirst ? statements : null}
      <section className="flex flex-col gap-3">
        {acts.own ? <SpaceHeading title={m(AVALON_ENGINE_MAIL_COPY.fromYourMail)} /> : null}
        {props.feeds.length === 0 && mailbox && refused === undefined && !acts.own ? (
          <SpaceNote>{m(AVALON_ENGINE_MAIL_COPY.noSenderYet)}</SpaceNote>
        ) : (
          props.feeds.map((feed) => (
            <FeedCard key={feed.feedId} {...props} feed={feed} onEdit={() => setEditing(feed)} />
          ))
        )}
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={blocked || refused !== undefined || space.kinds.length === 0}
          onClick={() => open(mailbox ? "new" : "mailbox")}
        >
          {mailbox ? <PlusIcon /> : <MailIcon />}
          {m(mailbox ? AVALON_ENGINE_MAIL_COPY.addASender : AVALON_ENGINE_MAIL_COPY.connectMailbox)}
        </Button>
      </section>
      {isStatementFirst ? null : statements}
    </>
  );
}

/** What they picked from their own statements, and the way to pick more. */
function Statements(props: {
  readonly statement: AvalonEngineFeed | null;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly added: number | null;
  readonly refused?: string | undefined;
  readonly onPick: () => void;
}) {
  const { acts, added, blocked, statement } = props;
  const m = useMessages();
  return (
    <section className="flex flex-col gap-3" data-engine-own-statements>
      <SpaceHeading title={m(AVALON_ENGINE_MAIL_COPY.fromStatements)} />
      {added === null ? null : (
        <Alert variant="success" role="status">
          <AlertDescription>{m(AVALON_ENGINE_MAIL_COPY.pickedAdded(added))}</AlertDescription>
        </Alert>
      )}
      {statement === null ? null : (
        <Picked
          key={added}
          statement={statement}
          acts={acts}
          blocked={blocked}
          startsOpen={added !== null}
        />
      )}
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={blocked || props.refused !== undefined}
        onClick={props.onPick}
      >
        <FileTextIcon />
        {m(AVALON_ENGINE_MAIL_COPY.pickFromStatement)}
      </Button>
    </section>
  );
}

function Picked(props: {
  readonly statement: AvalonEngineFeed;
  readonly acts: AvalonMailActs;
  readonly blocked: boolean;
  readonly startsOpen: boolean;
}) {
  const { acts, blocked, statement } = props;
  const m = useMessages();
  const mail = useAvalonFeedMail(statement, acts, props.startsOpen);
  const [asking, setAsking] = useState(false);
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5">
      {/* What was just added is said above it, and two counts would read as one of them wrong. */}
      {props.startsOpen ? null : (
        <p className="text-sm text-foreground tabular-nums">
          {m(AVALON_ENGINE_MAIL_COPY.pickedAdded(statement.made))}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={mail.items !== null}
          disabled={mail.items === null && blocked}
          onClick={mail.items === null ? mail.show : mail.hide}
        >
          {m(
            mail.items === null
              ? AVALON_ENGINE_MAIL_COPY.showPicked
              : AVALON_ENGINE_MAIL_COPY.hidePicked,
          )}
        </Button>
        <Button size="sm" variant="ghost" disabled={blocked} onClick={() => setAsking(true)}>
          {m(AVALON_ENGINE_MAIL_COPY.forgetPicked)}
        </Button>
      </div>
      {mail.items === null ? null : (
        <FeedMail mail={mail} items={mail.items} own picked blocked={blocked} />
      )}
      <AvalonConfirm
        ask={
          asking
            ? {
                title: m(AVALON_ENGINE_MAIL_COPY.forgetPickedAsk),
                detail: m(AVALON_ENGINE_MAIL_COPY.forgetPickedDetail),
                action: m(AVALON_ENGINE_MAIL_COPY.forgetPicked),
                destructive: true,
              }
            : null
        }
        onConfirm={() =>
          void acts.turn({ feedId: statement.feedId, to: "removed", mark: statement.mark })
        }
        onClose={() => setAsking(false)}
      />
    </SpaceSurface>
  );
}

function FeedCard(
  props: EngineManagePartProps & {
    readonly feed: AvalonEngineFeed;
    readonly acts: AvalonMailActs;
    readonly onEdit: () => void;
  },
) {
  const { feed, acts, space } = props;
  const gt = useGT();
  const m = useMessages();
  const [asking, setAsking] = useState<"on" | "removed" | null>(null);
  const mail = useAvalonFeedMail(feed, acts);
  const { address, subject } = feed.plan;
  const kind = space.kinds.find((one) => one.kind === feed.plan.kind)?.one ?? feed.plan.kind;
  const blocked = acts.busy || !props.online || !acts.may;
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
  const turn = (to: "on" | "paused" | "removed") =>
    void acts.turn({ feedId: feed.feedId, to, mark: feed.mark });
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-mail-feed={feed.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="min-w-0 text-sm font-semibold text-foreground wrap-anywhere">{address}</h3>
        <Badge variant={feed.state === "on" ? "success" : "secondary"}>{states[feed.state]}</Badge>
      </div>
      <div className="flex flex-col gap-1 text-sm text-muted-foreground wrap-anywhere">
        <p>
          {acts.own
            ? subject === undefined
              ? m(AVALON_ENGINE_MAIL_COPY.asksOnce)
              : `${m(AVALON_ENGINE_MAIL_COPY.asksOnce)} ${m(AVALON_ENGINE_MAIL_COPY.onlyWithSubject(subject))}`
            : subject === undefined
              ? gt`Each mail becomes: ${{ kind }}`
              : gt`Each mail with “${{ subject }}” in its subject becomes: ${{ kind }}`}
        </p>
        {feed.onBy === null || feed.state !== "on" || acts.own ? null : (
          <p>{gt`Made with the rights of ${{ name: feed.onBy.name }}.`}</p>
        )}
        {feed.why === null ? null : <p className="text-foreground">{feed.why}</p>}
        <p className="tabular-nums">{counts.join(", ")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {feed.state === "on" ? (
          <Button size="sm" variant="outline" disabled={blocked} onClick={() => turn("paused")}>
            {gt({ context: "button, stops making records from mail for now" })`Pause`}
          </Button>
        ) : feed.state === "paused" ? (
          <Button size="sm" disabled={blocked} onClick={() => setAsking("on")}>
            {gt({ context: "button, starts making records from mail" })`Turn on`}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={feed.state === "proposed" ? "default" : "outline"}
          disabled={blocked}
          onClick={() => {
            acts.clear();
            props.onEdit();
          }}
        >
          {feed.state === "proposed" ? gt`Try and turn on` : gt`Change`}
        </Button>
        <Button size="sm" variant="ghost" disabled={blocked} onClick={() => setAsking("removed")}>
          {m(AVALON_ENGINE_MAIL_COPY.removeSender)}
        </Button>
        {!acts.own && feed.made + feed.waiting + feed.held === 0 ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={mail.items !== null}
            disabled={mail.items === null && blocked}
            onClick={mail.items === null ? mail.show : mail.hide}
          >
            {mail.items === null ? m(AVALON_ENGINE_MAIL_COPY.showItsMail) : gt`Hide its mail`}
          </Button>
        )}
      </div>
      {mail.items === null ? null : (
        <FeedMail mail={mail} items={mail.items} own={acts.own} blocked={blocked} />
      )}
      <AvalonConfirm
        ask={
          asking === "on"
            ? {
                title: m(AVALON_ENGINE_MAIL_COPY.turnOnMailFrom(address)),
                detail: m(
                  acts.own
                    ? AVALON_ENGINE_MAIL_COPY.ownTurnBackOn
                    : AVALON_ENGINE_MAIL_COPY.turnBackOn,
                ),
                action: gt({ context: "button, starts making records from mail" })`Turn on`,
              }
            : asking === "removed"
              ? {
                  title: gt`Remove ${{ address }}?`,
                  detail: acts.own
                    ? m(AVALON_ENGINE_MAIL_COPY.ownRemoveDetail)
                    : gt`Its mail stops becoming records, and what still waits is let go. Records already made stay.`,
                  action: m(AVALON_ENGINE_MAIL_COPY.removeSender),
                  destructive: true,
                }
              : null
        }
        onConfirm={() => {
          if (asking !== null) turn(asking);
        }}
        onClose={() => setAsking(null)}
      />
    </SpaceSurface>
  );
}

/** What each mail became, newest first, and what an owner does with one that waits. */
function FeedMail(props: {
  readonly mail: ReturnType<typeof useAvalonFeedMail>;
  readonly items: ReadonlyArray<AvalonEngineFeedItem>;
  readonly own: boolean;
  /** Lines of a statement, not mails. */
  readonly picked?: boolean;
  readonly blocked: boolean;
}) {
  const { mail, own, picked = false, blocked } = props;
  const gt = useGT();
  const m = useMessages();
  const [taking, setTaking] = useState<{
    readonly item: AvalonEngineFeedItem;
    readonly what: AvalonEngineFeedDo;
  } | null>(null);
  const locale = useLocale();
  const states: Record<AvalonEngineFeedItem["state"], string> = {
    made: gt({ context: "state of a mail, its record was made" })`Added`,
    waiting: gt({ context: "state of a mail, its turn comes" })`Waiting`,
    held: gt({ context: "state of a mail, a person has to decide" })`Needs a look`,
    skipped: gt({ context: "state of a mail, no record is made" })`Passed over`,
  };
  const does: Record<AvalonEngineFeedDo, string> = {
    again: gt`Read it again`,
    add: gt`Add it anyway`,
    skip: gt`Pass over`,
    always: m(AVALON_ENGINE_MAIL_COPY.yesAlways),
    once: m(AVALON_ENGINE_MAIL_COPY.onlyThisOne),
    never: m(AVALON_ENGINE_MAIL_COPY.neverThisShop),
    undo: m(AVALON_ENGINE_MAIL_COPY.takeOut),
  };
  return (
    <section className="flex flex-col gap-2">
      {picked ? null : <SpaceHeading title={gt`Its mail`} />}
      <ol className="flex flex-col divide-y divide-border/60">
        {props.items.map((item) => (
          <li
            key={item.itemId}
            className="flex flex-col gap-1.5 py-2.5"
            data-mail-state={item.state}
          >
            <span className="text-sm text-foreground wrap-anywhere">
              {avalonItemName(item, locale) ||
                (item.state === "waiting" ? gt`Not read yet` : gt`(no subject)`)}
            </span>
            <span className="text-xs text-muted-foreground">
              {states[item.state]}, {formatAvalonWhen(item.receivedAt, "dateTime", { locale })}
            </span>
            {item.why === null ? null : (
              <span className="text-xs text-foreground wrap-anywhere">{item.why}</span>
            )}
            {item.shop === undefined ? null : (
              <span className="text-sm text-foreground wrap-anywhere">
                {m(AVALON_ENGINE_MAIL_COPY.forTheCompany(item.shop))}
              </span>
            )}
            {item.same.map((record) => (
              <span key={record.id} className="text-xs text-foreground wrap-anywhere">
                {gt`Already there: ${{ title: record.title }}`}
              </span>
            ))}
            <span className="flex flex-wrap gap-2 empty:hidden">
              {avalonMailCan(item).map((what) => (
                <Button
                  key={what}
                  size="xs"
                  variant={what === "skip" || what === "undo" ? "ghost" : "outline"}
                  disabled={blocked}
                  onClick={() =>
                    avalonMailTakesOut(item, what)
                      ? setTaking({ item, what })
                      : void mail.decide(item, what)
                  }
                >
                  {avalonMailIsSame(item, what, own)
                    ? m(AVALON_ENGINE_MAIL_COPY.samePayment)
                    : does[what]}
                </Button>
              ))}
            </span>
          </li>
        ))}
      </ol>
      {mail.older === null ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={blocked}
          onClick={mail.older}
        >
          {gt`Show older`}
        </Button>
      )}
      <AvalonConfirm
        ask={
          taking === null
            ? null
            : {
                title: m(
                  taking.what === "never"
                    ? AVALON_ENGINE_MAIL_COPY.neverAsk
                    : AVALON_ENGINE_MAIL_COPY.takeOutAsk,
                ),
                detail: m(
                  taking.what === "never"
                    ? AVALON_ENGINE_MAIL_COPY.takeOutNever
                    : picked
                      ? AVALON_ENGINE_MAIL_COPY.takeOutPicked
                      : AVALON_ENGINE_MAIL_COPY.takeOutDetail,
                ),
                action: does[taking.what],
                destructive: true,
              }
        }
        onConfirm={() => {
          if (taking !== null) void mail.decide(taking.item, taking.what);
        }}
        onClose={() => setTaking(null)}
      />
    </section>
  );
}
