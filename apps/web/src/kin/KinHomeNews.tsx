import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_HOME } from "@t3tools/client-runtime/kin/kinHome";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import type { useKinHome } from "@t3tools/client-runtime/kin/react/useKinBell";
import type { KinBellItem } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { cn } from "../lib/utils";
import { openKinBellTarget } from "./kinBellState";
import { kinChatRowWords } from "./kinChatRowTime";
import {
  SPACE_HAIRLINE,
  SPACE_ROW_STATES,
  SpaceHeading,
  SpaceRowSkeletons,
  SpaceSurface,
} from "./space/surfaces";

/** What this person was told, newest first, under what needs them. */
export function KinHomeNews(props: {
  readonly target: KinScreenTarget;
  readonly home: Pick<ReturnType<typeof useKinHome>, "news" | "end" | "isFresh" | "more">;
  readonly titled: boolean;
}) {
  const { news, end, isFresh, more } = props.home;
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const { history } = useRouter();
  const open = (to: NonNullable<KinBellItem["to"]>) =>
    openKinBellTarget({ navigate, history }, props.target, to);
  return (
    <section aria-label={m(KIN_HOME.news)} className="flex flex-col gap-2">
      {props.titled ? <SpaceHeading className="px-1" title={m(KIN_HOME.news)} /> : null}
      {news.length === 0 ? null : (
        <SpaceSurface className="overflow-hidden">
          <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)} data-kin-home-news="">
            {news.map((item) => (
              <li key={item.seq}>
                <KinNewsRow item={item} fresh={isFresh(item.seq)} onOpen={open} />
              </li>
            ))}
          </ul>
        </SpaceSurface>
      )}
      {end === "loading" ? (
        <div role="status" aria-label={gt`Loading`}>
          <SpaceRowSkeletons rows={2} />
        </div>
      ) : end === "failed" ? (
        <div role="alert" className="flex items-center gap-2 px-1 text-sm">
          <span className="flex-1 text-muted-foreground">{m(KIN_HOME.failed)}</span>
          <Button size="xs" variant="outline" onClick={more}>
            {m(KIN_RETRY)}
          </Button>
        </div>
      ) : end === "more" ? (
        <Button size="sm" variant="ghost" onClick={more}>
          {gt`Show more`}
        </Button>
      ) : null}
    </section>
  );
}

const ROW = "flex min-h-12 w-full items-start gap-3 px-4 py-2 text-start";

function KinNewsRow(props: {
  readonly item: KinBellItem;
  readonly fresh: boolean;
  readonly onOpen: (to: NonNullable<KinBellItem["to"]>) => void;
}) {
  const { item, fresh, onOpen } = props;
  const gt = useGT();
  const m = useMessages();
  const when = useRelativeTimeState(item.at);
  const { to } = item;
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className="line-clamp-2 text-sm font-medium text-foreground wrap-anywhere">
          {item.title}
        </span>
        <span dir="auto" className="text-xs text-muted-foreground wrap-anywhere">
          {item.space === undefined ? null : <span className="sr-only">{item.space}. </span>}
          {item.line}
        </span>
      </span>
      <span className="flex h-5 shrink-0 items-center gap-2">
        {fresh ? (
          <span role="img" aria-label={gt`Unread`} className="size-2 rounded-full bg-primary" />
        ) : null}
        <time dateTime={item.at} className="text-xs text-muted-foreground tabular-nums">
          {when.status === "relative" ? kinChatRowWords(when, m) : null}
        </time>
      </span>
    </>
  );
  return to === undefined ? (
    <div className={ROW}>{body}</div>
  ) : (
    <button type="button" onClick={() => onOpen(to)} className={cn(ROW, SPACE_ROW_STATES)}>
      {body}
    </button>
  );
}
