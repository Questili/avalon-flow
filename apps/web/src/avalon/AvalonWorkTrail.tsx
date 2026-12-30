import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { AVALON_WORKING_COPY } from "@t3tools/client-runtime/avalon/avalonChatWorking";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type {
  AvalonWorkTrail as AvalonWorkTrailView,
  AvalonWorkTrailStep,
} from "@t3tools/client-runtime/avalon/react/useAvalonChatWorkTrail";
import type { AvalonPresence } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonWorkingTimer } from "./AvalonPresenceControls";

/**
 * What is working for this chat, over the composer: one line in plain "-ing" words with one timer,
 * opening to every step (its agents, hand-offs and workers), each agent with its own Stop.
 */
export function AvalonWorkTrail(props: {
  readonly environmentId: EnvironmentId;
  readonly trail: AvalonWorkTrailView;
  /** The chat's live presence, which says each agent's wake-up for its Stop. */
  readonly presence: ReadonlyArray<AvalonPresence>;
  /** Stops one run here; null where nothing here can be stopped. */
  readonly onStop: ((wakeupId: string) => void) | null;
  /** Where a step leads (its card, or the chat it was handed to); null for none. */
  readonly openStep: (step: AvalonWorkTrailStep) => (() => void) | null;
}) {
  const { trail } = props;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [lead] = trail.steps;
  if (lead === undefined) return null;
  const more = trail.steps.length - 1;
  const wakeupOf = (agentId: string | null) =>
    agentId === null
      ? null
      : (props.presence.find((presence) => presence.agentId === agentId)?.wakeupId ?? null);
  return (
    <section
      aria-label={AVALON_WORKING_COPY.title}
      // Over the composer shell's glass, which blurs whatever isn't lifted above it.
      className="relative z-10 flex flex-col rounded-2xl border border-border bg-muted/40 text-xs"
    >
      <div className="flex min-h-8 items-center gap-2 pe-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-xl ps-2 text-start outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          <span
            role="status"
            aria-live="polite"
            className={cn(
              "min-w-0 truncate",
              lead.held ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {lead.text}
          </span>
          {more > 0 ? <span className="shrink-0 text-muted-foreground">+{more}</span> : null}
        </button>
        {trail.startedAt === null ? null : (
          // The timer ticks on its own; screen readers hear the line, not every second.
          <span aria-hidden className="shrink-0 text-muted-foreground">
            <AvalonWorkingTimer createdAt={trail.startedAt} environmentId={props.environmentId} />
          </span>
        )}
      </div>
      {open ? (
        <ol id={listId} className="flex flex-col gap-1 border-t border-border px-3 py-2">
          {trail.steps.map((step) => {
            const wakeupId = step.stop === null ? null : wakeupOf(step.agentId);
            const go = props.openStep(step);
            const words = (
              <>
                <span className="shrink-0 font-medium text-foreground">{step.name}</span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {step.text}
                  {step.detail === null ? null : ` · ${step.detail}`}
                </span>
              </>
            );
            return (
              <li key={step.key} className="flex min-h-7 items-center gap-2">
                {step.agentId === null ? null : (
                  <AvalonAvatar avatar={avalonAgentAvatar(step.agentId)} size="xs" />
                )}
                {go === null ? (
                  <p className="flex min-w-0 flex-1 items-center gap-1.5">{words}</p>
                ) : (
                  <button
                    type="button"
                    onClick={go}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-start outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                  >
                    {words}
                  </button>
                )}
                {wakeupId === null || props.onStop === null || step.stop === null ? null : (
                  <AvalonWorkStepStop
                    state={step.stop}
                    name={step.name}
                    onStop={() => props.onStop?.(wakeupId)}
                  />
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

function AvalonWorkStepStop(props: {
  readonly state: NonNullable<AvalonWorkTrailStep["stop"]>;
  readonly name: string;
  readonly onStop: () => void;
}) {
  if (props.state === "stopping")
    return (
      <span role="status" className="shrink-0 text-muted-foreground">
        {AVALON_WORKING_COPY.stopping}
      </span>
    );
  if (props.state === "finished")
    return (
      <span role="status" className="shrink-0 text-muted-foreground">
        {AVALON_WORKING_COPY.alreadyDone}
      </span>
    );
  return (
    <Button
      size="xs"
      variant="ghost-destructive"
      aria-label={`${AVALON_WORKING_COPY.stop} ${props.name}`}
      onClick={props.onStop}
    >
      {props.state === "failed" ? AVALON_CHAT_COPY.stopAgain : AVALON_WORKING_COPY.stop}
    </Button>
  );
}
