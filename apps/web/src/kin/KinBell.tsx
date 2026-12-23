import { useAtom, useAtomValue } from "@effect/atom-react";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import { KIN_BELL, kinBellParts } from "@t3tools/client-runtime/kin/kinBell";
import { useKinBell, useKinBellUnread } from "@t3tools/client-runtime/kin/react/useKinBell";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import type { KinBellItem } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { BellIcon } from "lucide-react";

import {
  resolveSidebarStageBackdropVariant,
  useEnvironmentStageLabel,
} from "../components/SidebarStageBackdrop";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { useSidebar } from "../components/ui/sidebar";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { useEnvironmentIdentificationMode } from "../hooks/useSettings";
import { useAtomCommand } from "../state/use-atom-command";
import { kinChatRowWords } from "./kinChatRowTime";
import { kinBell, kinBellOpenAtom, openKinBellTarget } from "./kinBellState";
import { kinHostKeptTarget, useKinHost } from "./useKinHost";

/** What Avalon Flow told this person: one bell, over the sidebar or over Chats on a narrow window. */
export function KinBell(props: { readonly place: "sidebar" | "chats" }) {
  const target = kinHostKeptTarget(useKinHost());
  const allowed = useAtomValue(kinBell.listRead.permissionAtom(target?.environmentId ?? null));
  if (target === null || !allowed) return null;
  return <KinBellButton {...props} target={target} />;
}

function KinBellButton({
  place,
  target,
}: {
  readonly place: "sidebar" | "chats";
  readonly target: KinScreenTarget;
}) {
  const m = useMessages();
  const [open, setOpen] = useAtom(kinBellOpenAtom);
  const count = kinAttentionBadge(useKinBellUnread(kinBell, target));
  const { isMobile, setOpenMobile } = useSidebar();
  const backdrop = resolveSidebarStageBackdropVariant(
    useEnvironmentStageLabel(),
    useEnvironmentIdentificationMode(),
  );
  const onPicture = place === "sidebar" && backdrop !== null;
  const close = () => {
    setOpen(null);
    if (isMobile) setOpenMobile(false);
  };
  return (
    <Popover open={open === place} onOpenChange={(next) => setOpen(next ? place : null)}>
      <PopoverTrigger
        render={
          <Button
            size="icon-xs"
            variant={onPicture ? "media-navigation" : "ghost"}
            className={onPicture ? "relative top-auto translate-y-0" : undefined}
            data-kin-bell={place}
            aria-label={m(count === null ? KIN_BELL.title : KIN_BELL.unread(count))}
          />
        }
      >
        <span className="relative">
          <BellIcon />
          {count === null ? null : (
            <span
              aria-hidden
              className="absolute -end-2 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-3xs leading-none font-semibold text-primary-foreground tabular-nums"
            >
              {count}
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        align={place === "sidebar" ? "start" : "end"}
        width="lg"
        padding="compact"
        touchBackdrop
      >
        <KinBellList target={target} onOpen={close} />
      </PopoverPopup>
    </Popover>
  );
}

function KinBellList(props: { readonly target: KinScreenTarget; readonly onOpen: () => void }) {
  const { target } = props;
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const { history } = useRouter();
  const read = useAtomCommand(kinBell.read, { reportFailure: false });
  const { items, end, isFresh, more } = useKinBell(kinBell, target, (upTo) => {
    void read({ environmentId: target.environmentId, input: { orgId: target.orgId, upTo } });
  });
  const open = (to: NonNullable<KinBellItem["to"]>) => {
    props.onOpen();
    openKinBellTarget({ navigate, history }, target, to);
  };
  return (
    <>
      <div className="px-2 pb-1">
        <PopoverTitle>{m(KIN_BELL.title)}</PopoverTitle>
      </div>
      <div className="flex max-h-[min(28rem,70dvh)] flex-col gap-2 overflow-y-auto">
        {items?.length === 0 && end === "all" ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">{m(KIN_BELL.empty)}</p>
        ) : null}
        {kinBellParts(items ?? []).map((part) => (
          <section key={part.id} aria-label={part.title === null ? undefined : m(part.title)}>
            {part.title === null ? null : (
              <h3 aria-hidden className="px-2 py-1 text-xs font-medium text-muted-foreground">
                {m(part.title)}
              </h3>
            )}
            <ul>
              {part.items.map((item) => (
                <li key={item.seq}>
                  <KinBellRow item={item} fresh={isFresh(item.seq)} onOpen={open} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {end === "loading" ? (
          <p role="status" className="px-2 py-3 text-sm text-muted-foreground">
            {gt`Loading…`}
          </p>
        ) : end === "failed" ? (
          <div role="alert" className="flex items-center gap-2 px-2 py-1 text-sm">
            <span className="flex-1 text-muted-foreground">{m(KIN_BELL.failed)}</span>
            <Button size="xs" variant="outline" onClick={more}>
              {m(KIN_RETRY)}
            </Button>
          </div>
        ) : end === "more" ? (
          <Button size="sm" variant="ghost" onClick={more}>
            {gt`Show more`}
          </Button>
        ) : null}
      </div>
    </>
  );
}

const ROW = "flex w-full flex-col rounded-md px-2 py-1.5 text-start";

function KinBellRow(props: {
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
      <span className="flex w-full items-baseline gap-2">
        <span dir="auto" className="line-clamp-2 min-w-0 flex-1 text-sm font-medium wrap-anywhere">
          {item.title}
        </span>
        <time dateTime={item.at} className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {when.status === "relative" ? kinChatRowWords(when, m) : null}
        </time>
        <span className="w-2 shrink-0 self-center">
          {fresh ? (
            <span
              role="img"
              aria-label={gt`Unread`}
              className="block size-2 rounded-full bg-primary"
            />
          ) : null}
        </span>
      </span>
      <span dir="auto" className="text-xs text-muted-foreground wrap-anywhere">
        {item.space === undefined ? null : <span className="sr-only">{item.space}. </span>}
        {item.line}
      </span>
    </>
  );
  return to === undefined ? (
    <div className={ROW}>{body}</div>
  ) : (
    <button
      type="button"
      onClick={() => onOpen(to)}
      className={`${ROW} outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset`}
    >
      {body}
    </button>
  );
}
