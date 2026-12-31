import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonMailBack,
  avalonMailCan,
  avalonMailIsSame,
  avalonMailTakesOut,
  useAvalonFeedMail,
  type AvalonMailActs,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedDo,
  AvalonEngineFeedItem,
  AvalonEngineOwnFollow,
} from "@t3tools/contracts/avalonEngineFeeds";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { plural, part, useGT, useLocale, useMessages } from "gt-react";
import { CircleAlertIcon, EllipsisIcon, HistoryIcon, MailIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { ACTION_ICONS } from "../avalonActionIcons";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import { EngineConnectMailbox } from "./EngineConnectMailbox";
import { EngineMailPlan } from "./EngineMailPlan";
import { EngineOwnStatement } from "./EngineOwnStatement";
import type { EngineManagePartProps } from "./engineHost";
import { EngineReadOlder } from "./EngineReadOlder";
import { EnginePicked, EngineTakeOut, type EngineTaking } from "./EnginePicked";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { useAvalonEngineFeeds } from "./avalonEngineGovernHooks";

/** Mail that becomes records of this Space: whose, how it is read, and what waits for a look. */
export function EngineManageMail(
  props: EngineManagePartProps & {
    readonly own?: boolean;
    /** Opens a record this person added themselves. */
    readonly onRecord?: (record: string) => void;
    /** Adds one thing they paid by hand. */
    readonly onAddOne?: (() => void) | undefined;
    readonly onTyped?: ((typed: boolean) => void) | undefined;
  },
) {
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
    /** Own mail: shops whose subscription receipts are added without asking. */
    readonly follows?: ReadonlyArray<AvalonEngineOwnFollow> | undefined;
    readonly acts: AvalonMailActs;
    readonly refresh: () => void;
    readonly onRecord?: ((record: string) => void) | undefined;
    readonly onAddOne?: (() => void) | undefined;
    readonly onTyped?: ((typed: boolean) => void) | undefined;
  },
) {
  const { acts, online, space, refused, statement, follows = [], mailbox = true } = props;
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
        onTyped={props.onTyped}
      />
    );
  const blocked = acts.busy || !online || !acts.may;
  const statements =
    statement === undefined ? null : (
      <EnginePicked
        acts={acts}
        statement={statement}
        blocked={blocked}
        added={added}
        refused={refused}
        onRecord={props.onRecord}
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
      {props.onAddOne === undefined ? null : (
        <Button size="sm" className="self-start" disabled={!online} onClick={props.onAddOne}>
          <PlusIcon />
          {m(AVALON_ENGINE_MAIL_COPY.addOne)}
        </Button>
      )}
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
      {follows.length === 0 ? null : (
        <section className="flex flex-col gap-3">
          <SpaceHeading title={m(AVALON_ENGINE_MAIL_COPY.addedWithoutAsking)} />
          <p className="text-sm text-muted-foreground">
            {m(AVALON_ENGINE_MAIL_COPY.addedWithoutAskingHint)}
          </p>
          <SpaceSurface>
            <ul className="flex flex-col divide-y divide-border/70" data-engine-mail-follows>
              {follows.map(({ name, shop }) => (
                <li key={shop} className="flex items-center gap-2 px-4 py-2">
                  <span className="min-w-0 flex-1 text-sm text-foreground wrap-anywhere">
                    {name}
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={blocked}
                    aria-label={m(AVALON_ENGINE_MAIL_COPY.stopShopName(name))}
                    onClick={() => void acts.stopShop(shop)}
                  >
                    {m(AVALON_ENGINE_MAIL_COPY.stopShop)}
                  </Button>
                </li>
              ))}
            </ul>
          </SpaceSurface>
        </section>
      )}
      {isStatementFirst ? null : statements}
    </>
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
  const [isReadingOlder, setReadingOlder] = useState(false);
  const back = avalonMailBack(feed, useLocale());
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
  const hasMail = acts.own || feed.made + feed.waiting + feed.held > 0;
  const toggleMail = mail.items === null ? mail.show : mail.hide;
  const opensMail = (
    <button
      type="button"
      aria-expanded={mail.items !== null}
      disabled={mail.items === null && blocked}
      onClick={toggleMail}
    />
  );
  const edit = () => {
    acts.clear();
    props.onEdit();
  };
  const turn = (to: "on" | "paused" | "removed") =>
    void acts.turn({ feedId: feed.feedId, to, mark: feed.mark });
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-mail-feed={feed.state}>
      <div className="flex min-w-0 items-center gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-foreground wrap-anywhere">
          {address}
        </h3>
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`More for ${{ name: address }}`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem disabled={blocked} onClick={edit}>
              <ACTION_ICONS.edit aria-hidden />
              {gt`Change`}
            </MenuItem>
            {hasMail ? (
              <MenuItem disabled={mail.items === null && blocked} onClick={toggleMail}>
                <MailIcon aria-hidden />
                {mail.items === null
                  ? m(AVALON_ENGINE_MAIL_COPY.showItsMail)
                  : m(AVALON_ENGINE_MAIL_COPY.hideItsMail)}
              </MenuItem>
            ) : null}
            {acts.own && feed.state === "on" ? (
              <MenuItem disabled={blocked} onClick={() => setReadingOlder(true)}>
                <HistoryIcon aria-hidden />
                {m(AVALON_ENGINE_MAIL_COPY.readOlder)}
              </MenuItem>
            ) : null}
            <MenuItem variant="destructive" disabled={blocked} onClick={() => setAsking("removed")}>
              <ACTION_ICONS.remove aria-hidden />
              {m(AVALON_ENGINE_MAIL_COPY.removeSender)}
            </MenuItem>
          </MenuPopup>
        </Menu>
        {feed.state !== "on" && feed.state !== "paused" ? null : (
          <Switch
            size="sm"
            checked={feed.state === "on"}
            disabled={blocked}
            aria-label={address}
            onCheckedChange={(on) => (on ? setAsking("on") : turn("paused"))}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge size="lg" variant={feed.state === "on" ? "success" : "secondary"}>
          {states[feed.state]}
        </Badge>
        {feed.held === 0 ? null : (
          <Badge size="lg" variant="warning" render={opensMail}>
            <CircleAlertIcon aria-hidden />
            {gt`${plural(
              { held: feed.held },
              {
                one: part`${{ held: feed.held }} needs a look`,
                other: part`${{ held: feed.held }} need a look`,
              },
            )}`}
          </Badge>
        )}
        {feed.waiting === 0 ? null : (
          <Badge size="lg" variant="secondary" render={opensMail}>
            {gt`${{ waiting: feed.waiting }} waiting`}
          </Badge>
        )}
        {feed.made === 0 ? null : (
          <Badge size="lg" variant="secondary" render={opensMail}>
            {gt`${{ made: feed.made }} added`}
          </Badge>
        )}
      </div>
      <div className="flex flex-col gap-0.5 text-xs text-muted-foreground wrap-anywhere">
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
        {back === null ? null : <p className="tabular-nums">{m(back)}</p>}
        {feed.why === null ? null : <p className="text-foreground">{feed.why}</p>}
      </div>
      {feed.state !== "proposed" ? null : (
        <Button size="sm" className="self-start" disabled={blocked} onClick={edit}>
          {gt`Try and turn on`}
        </Button>
      )}
      {mail.items === null ? null : (
        <FeedMail mail={mail} items={mail.items} own={acts.own} blocked={blocked} />
      )}
      {isReadingOlder ? (
        <EngineReadOlder feed={feed} acts={acts} onClose={() => setReadingOlder(false)} />
      ) : null}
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
  readonly blocked: boolean;
}) {
  const { mail, own, blocked } = props;
  const gt = useGT();
  const m = useMessages();
  const [taking, setTaking] = useState<EngineTaking | null>(null);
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
      <SpaceHeading title={gt`Its mail`} />
      <ol className="flex flex-col divide-y divide-border/60">
        {props.items.map((item) => (
          <li
            key={item.itemId}
            className="flex flex-col gap-1.5 py-2.5"
            data-mail-state={item.state}
          >
            <span className="text-sm text-foreground wrap-anywhere">
              {item.subject || (item.state === "waiting" ? gt`Not read yet` : gt`(no subject)`)}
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
              {item.which?.map(({ id, title }) => (
                <Button
                  key={id}
                  size="xs"
                  variant="outline"
                  className="max-w-full"
                  disabled={blocked}
                  onClick={() => void mail.decide(item, "add", id)}
                >
                  <span className="truncate">{title}</span>
                </Button>
              ))}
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
                    : what === "add" && item.which !== undefined
                      ? m(AVALON_ENGINE_MAIL_COPY.noneOfThese)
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
      <EngineTakeOut
        taking={taking}
        onConfirm={({ item, what }) => void mail.decide(item, what)}
        onClose={() => setTaking(null)}
      />
    </section>
  );
}
