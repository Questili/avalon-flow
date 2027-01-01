import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_HOME, avalonNewsKind } from "@t3tools/client-runtime/avalon/avalonHome";
import { avalonNewsLine } from "@t3tools/client-runtime/avalon/engine/waits";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import type { useAvalonHome } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import type { AvalonBellItem } from "@t3tools/contracts/avalonBell";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { cn } from "../lib/utils";
import { openAvalonBellTarget } from "./avalonBellState";
import { avalonChatRowWords } from "./avalonChatRowTime";
import { AvalonNoticeMark } from "./AvalonNoticeMark";
import { AVALON_TASK_LEAD_TONE, AvalonNumberedLine } from "./AvalonTaskRowParts";
import {
  SPACE_HAIRLINE,
  SPACE_ROW_STATES,
  SpaceHeading,
  SpaceRowSkeletons,
  SpaceSurface,
} from "./space/surfaces";

/** What this person was told, newest first, under what needs them. */
export function AvalonHomeNews(props: {
  readonly target: AvalonScreenTarget;
  readonly home: Pick<ReturnType<typeof useAvalonHome>, "news" | "end" | "isFresh" | "more">;
  /** What a due day is read by: now, and the company's zone. */
  readonly look: Parameters<typeof avalonNewsLine>[1];
  readonly titled: boolean;
}) {
  const { news, end, isFresh, more } = props.home;
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const { history } = useRouter();
  const open = (to: NonNullable<AvalonBellItem["to"]>) =>
    openAvalonBellTarget({ navigate, history }, props.target, to);
  return (
    <section aria-label={m(AVALON_HOME.news)} className="flex flex-col gap-2">
      {props.titled ? <SpaceHeading className="px-1" title={m(AVALON_HOME.news)} /> : null}
      {news.length === 0 ? null : (
        <SpaceSurface className="overflow-hidden">
          <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)} data-avalon-home-news="">
            {news.map((item) => (
              <li key={item.seq}>
                <AvalonNewsRow
                  item={item}
                  look={props.look}
                  fresh={isFresh(item.seq)}
                  onOpen={open}
                />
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
          <span className="flex-1 text-muted-foreground">{m(AVALON_HOME.failed)}</span>
          <Button size="xs" variant="outline" onClick={more}>
            {m(AVALON_RETRY)}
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

function AvalonNewsRow(props: {
  readonly item: AvalonBellItem;
  readonly look: Parameters<typeof avalonNewsLine>[1];
  readonly fresh: boolean;
  readonly onOpen: (to: NonNullable<AvalonBellItem["to"]>) => void;
}) {
  const { item, fresh, onOpen } = props;
  const gt = useGT();
  const m = useMessages();
  const when = useRelativeTimeState(item.at);
  const { to } = item;
  const { title, late, rest } = avalonNewsLine(item, props.look);
  const body = (
    <>
      <AvalonNoticeMark kind={avalonNewsKind(item)} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className="line-clamp-2 text-sm font-medium text-foreground wrap-anywhere">
          {title}
        </span>
        <span dir="auto" className="text-xs text-muted-foreground wrap-anywhere">
          {item.space === undefined ? null : <span className="sr-only">{item.space}. </span>}
          {late === null ? null : (
            <span className={cn("font-medium", AVALON_TASK_LEAD_TONE.late)}>{late}</span>
          )}
          {late === null || rest === "" ? null : " · "}
          <AvalonNumberedLine line={rest} number={title === item.title ? undefined : item.title} />
        </span>
      </span>
      <span className="flex h-5 shrink-0 items-center gap-2">
        {fresh ? (
          <span role="img" aria-label={gt`Unread`} className="size-2 rounded-full bg-primary" />
        ) : null}
        <time dateTime={item.at} className="text-xs text-muted-foreground tabular-nums">
          {when.status === "relative" ? avalonChatRowWords(when, m) : null}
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
