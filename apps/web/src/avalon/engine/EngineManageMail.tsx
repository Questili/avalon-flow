import {
  formatAvalonWhen,
  type AvalonEngineFeed,
  type AvalonEngineFeedItem,
  type AvalonEngineFeedItemInput,
} from "@t3tools/contracts";
import { plural, part, useGT, useLocale } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import { EngineMailPlan, type MailActs } from "./EngineMailPlan";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { useAvalonEngineFeeds } from "./avalonEngineGovernHooks";

/** Mail that becomes records of this Space: whose, how it is read, and what waits for a look. */
export function EngineManageMail(props: EngineManagePartProps) {
  const { feeds, refresh, ...acts } = useAvalonEngineFeeds(props.target, props.space.space);
  if (feeds._tag !== "ready")
    return (
      <ManageGap target={props.target} state={feeds} online={props.online} onRetry={refresh} />
    );
  return <EngineMailFeeds {...props} {...feeds.value} acts={acts} />;
}

export function EngineMailFeeds(
  props: EngineManagePartProps & {
    readonly feeds: ReadonlyArray<AvalonEngineFeed>;
    readonly senders: ReadonlyArray<string>;
    readonly acts: MailActs;
  },
) {
  const { acts, online, space } = props;
  const gt = useGT();
  const [editing, setEditing] = useState<AvalonEngineFeed | "new" | null>(null);
  if (editing !== null)
    return (
      <EngineMailPlan
        space={space}
        feed={editing === "new" ? null : editing}
        senders={props.senders}
        online={online}
        acts={acts}
        onDone={() => {
          acts.clear();
          setEditing(null);
        }}
      />
    );
  return (
    <>
      <ManageNotice online={online} may={acts.may} problem={acts.problem} />
      <p className="text-sm text-muted-foreground">
        {gt`Mail from a sender you choose can become records here on its own. You say where each field comes from and see it done on real mail first.`}
      </p>
      {props.feeds.length === 0 ? (
        <SpaceNote>{gt`No sender yet.`}</SpaceNote>
      ) : (
        props.feeds.map((feed) => (
          <FeedCard key={feed.feedId} {...props} feed={feed} onEdit={() => setEditing(feed)} />
        ))
      )}
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={acts.busy || !online || !acts.may || space.kinds.length === 0}
        onClick={() => {
          acts.clear();
          setEditing("new");
        }}
      >
        <PlusIcon />
        {gt`Add a sender`}
      </Button>
    </>
  );
}

function FeedCard(
  props: EngineManagePartProps & {
    readonly feed: AvalonEngineFeed;
    readonly acts: MailActs;
    readonly onEdit: () => void;
  },
) {
  const { feed, acts, space } = props;
  const gt = useGT();
  const [asking, setAsking] = useState<"on" | "removed" | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const { address, subject } = feed.plan;
  const kind = space.kinds.find((one) => one.kind === feed.plan.kind)?.one ?? feed.plan.kind;
  const blocked = acts.busy || !props.online || !acts.may;
  const states = {
    on: gt({ context: "state, mail from this sender becomes records" })`On`,
    paused: gt({ context: "state, mail from this sender waits" })`Paused`,
    proposed: gt({ context: "state, not approved by an owner yet" })`Not on yet`,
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
  const read = async (before?: string) => {
    const next = await acts.items(feed.feedId, before);
    if (next === null) return;
    setPage((was) => ({
      items: before === undefined ? next.items : [...(was?.items ?? []), ...next.items],
      next: next.next,
    }));
  };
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
          {subject === undefined
            ? gt`Each mail becomes: ${{ kind }}`
            : gt`Each mail with “${{ subject }}” in its subject becomes: ${{ kind }}`}
        </p>
        {feed.onBy === null || feed.state !== "on" ? null : (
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
          {gt({ context: "button, takes a sender away" })`Remove`}
        </Button>
        {feed.made + feed.waiting + feed.held === 0 ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={page !== null}
            disabled={page === null && blocked}
            onClick={() => (page === null ? void read() : setPage(null))}
          >
            {page === null ? gt`Show its mail` : gt`Hide its mail`}
          </Button>
        )}
      </div>
      {page === null ? null : (
        <FeedMail {...props} page={page} blocked={blocked} onPage={setPage} onOlder={read} />
      )}
      <AvalonConfirm
        ask={
          asking === "on"
            ? {
                title: gt`Turn on mail from ${{ address }}?`,
                detail: gt`Each new mail becomes a record on its own, with your rights. Mail that came while it was paused is read too.`,
                action: gt({ context: "button, starts making records from mail" })`Turn on`,
              }
            : asking === "removed"
              ? {
                  title: gt`Remove ${{ address }}?`,
                  detail: gt`Its mail stops becoming records, and what still waits is let go. Records already made stay.`,
                  action: gt({ context: "button, takes a sender away" })`Remove`,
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

interface Page {
  readonly items: ReadonlyArray<AvalonEngineFeedItem>;
  readonly next?: string | undefined;
}

/** What each mail became, newest first, and what an owner does with one that waits. */
function FeedMail(
  props: EngineManagePartProps & {
    readonly feed: AvalonEngineFeed;
    readonly acts: MailActs;
    readonly page: Page;
    readonly blocked: boolean;
    readonly onPage: (page: Page) => void;
    readonly onOlder: (before: string) => Promise<void>;
  },
) {
  const { feed, acts, page, blocked } = props;
  const gt = useGT();
  const locale = useLocale();
  const { next } = page;
  const decide = async (item: AvalonEngineFeedItem, what: AvalonEngineFeedItemInput["do"]) => {
    const done = await acts.item({ feedId: feed.feedId, itemId: item.itemId, do: what });
    if (done === null) return;
    props.onPage({
      ...page,
      items: page.items.map((one) => (one.itemId === done.itemId ? done : one)),
    });
  };
  const states: Record<AvalonEngineFeedItem["state"], string> = {
    made: gt({ context: "state of a mail, its record was made" })`Added`,
    waiting: gt({ context: "state of a mail, its turn comes" })`Waiting`,
    held: gt({ context: "state of a mail, a person has to decide" })`Needs a look`,
    skipped: gt({ context: "state of a mail, no record is made" })`Passed over`,
  };
  return (
    <section className="flex flex-col gap-2">
      <SpaceHeading title={gt`Its mail`} />
      <ol className="flex flex-col divide-y divide-border/60">
        {page.items.map((item) => (
          <li
            key={item.itemId}
            className="flex flex-col gap-1.5 py-2.5"
            data-mail-state={item.state}
          >
            <span className="text-sm text-foreground wrap-anywhere">
              {item.subject || (item.state === "waiting" ? gt`Not read yet` : gt`(no subject)`)}
            </span>
            <span className="text-xs text-muted-foreground">
              {states[item.state]},{" "}
              {formatAvalonWhen(item.receivedAt, "dateTime", { zone: props.zone, locale })}
            </span>
            {item.why === null ? null : (
              <span className="text-xs text-foreground wrap-anywhere">{item.why}</span>
            )}
            {item.same.map((record) => (
              <span key={record.id} className="text-xs text-foreground wrap-anywhere">
                {gt`Already there: ${{ title: record.title }}`}
              </span>
            ))}
            {item.state === "held" ? (
              <span className="flex flex-wrap gap-2">
                {item.same.length > 0 ? null : (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={blocked}
                    onClick={() => void decide(item, "again")}
                  >
                    {gt`Read it again`}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => void decide(item, "add")}
                >
                  {gt`Add it anyway`}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={blocked}
                  onClick={() => void decide(item, "skip")}
                >
                  {gt`Pass over`}
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {next === undefined ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={blocked}
          onClick={() => void props.onOlder(next)}
        >
          {gt`Show older`}
        </Button>
      )}
    </section>
  );
}
