import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CACHE_DAILY_COPY,
  avalonCacheDayBreakdown,
  avalonCacheDayLine,
  avalonCacheLabel,
} from "@t3tools/client-runtime/avalon/avalonCacheDaily";
import { useMessages } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { avalonClient, refreshAvalonCacheDays } from "../../avalon/avalonClient";
import { InlineButton } from "../ui/button";

const LINE = "text-xs leading-5 text-muted-foreground tabular-nums";

/** Avalon's cache line for each selected host whose owner reads it here; nothing for anyone else. */
export function UsageAvalonCacheLines(props: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }[];
}) {
  return props.environments.map((environment) => (
    <AvalonCacheGate
      key={environment.environmentId}
      environmentId={environment.environmentId}
      label={props.environments.length > 1 ? environment.label : null}
    />
  ));
}

function AvalonCacheGate(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
}) {
  const allowed = useAtomValue(avalonClient.cacheDaily.permissionAtom(props.environmentId));
  return allowed ? <AvalonCacheLines {...props} /> : null;
}

function AvalonCacheLines(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
}) {
  const messages = useMessages();
  const result = useAtomValue(
    avalonClient.cacheDays({ environmentId: props.environmentId, input: {} }),
  );
  const days = Option.getOrNull(AsyncResult.value(result));
  const lines =
    days === null
      ? null
      : [
          { ...avalonCacheDayLine("today", days.day, messages), figure: days.day },
          { ...avalonCacheDayLine("yesterday", days.before, messages), figure: days.before },
        ].map((line) => ({ ...line, kinds: avalonCacheDayBreakdown(line.figure, messages) }));
  return (
    <section aria-label={props.label ?? undefined} className="flex flex-col">
      {props.label === null ? null : (
        <p className="text-xs leading-5 font-medium text-foreground">{props.label}</p>
      )}
      {lines !== null ? (
        lines.map((line) => (
          <div key={line.label} className="flex flex-col">
            <p className={LINE}>
              <span className="text-foreground">{line.label}:</span> {line.body}
            </p>
            {line.kinds.length === 0 ? null : (
              // Up to a score of kinds a day, so they wait behind one line and keep the page put.
              <details className={LINE}>
                <summary className="w-fit cursor-pointer font-medium select-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  {AVALON_CACHE_DAILY_COPY.byKind}
                </summary>
                <ul className="pl-3">
                  {line.kinds.map((kind) => (
                    <li key={kind.label}>
                      <span className="text-foreground">{kind.label}:</span> {kind.body}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ))
      ) : AsyncResult.isFailure(result) ? (
        <p role="status" className={LINE}>
          {AVALON_CACHE_DAILY_COPY.failed}{" "}
          <InlineButton tone="muted" onClick={() => refreshAvalonCacheDays(props.environmentId)}>
            {AVALON_CACHE_DAILY_COPY.retry}
          </InlineButton>
        </p>
      ) : (
        // The two lines' height, held while the first read is out, so the page doesn't move.
        <div aria-busy className="flex flex-col">
          <p className={LINE}>
            <span className="text-foreground">{avalonCacheLabel("today")}:</span>{" "}
            {AVALON_CACHE_DAILY_COPY.reading}
          </p>
          <p className={LINE}>
            <span className="text-foreground">{avalonCacheLabel("yesterday")}:</span>{" "}
            {AVALON_CACHE_DAILY_COPY.reading}
          </p>
        </div>
      )}
    </section>
  );
}
