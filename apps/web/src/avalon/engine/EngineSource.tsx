import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import {
  AVALON_ENGINE_SYNC_COPY as COPY,
  avalonSourceLines,
  type AvalonSourceShown,
} from "@t3tools/client-runtime/avalon/engine/syncCopy";
import { useMessages } from "gt-react";
import { ExternalLinkIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { cn } from "../../lib/utils";
import { useNowMinuteMs } from "../useAvalonClock";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonSources } from "./avalonEngineSyncHooks";

export interface EngineSourceProps {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  /** One record: what of it is changed in the app, and the way to it there. */
  readonly record?: string;
  readonly online: boolean;
  /** What its place says where no app fills the Space. */
  readonly otherwise?: string | null;
  readonly className?: string;
}

/** Where a Space's records come from, how new they are, and the way to that app. */
export function EngineSource(props: EngineSourceProps) {
  const { sources, busy, problem, readNow } = useAvalonSources(
    props.target,
    props.space,
    props.record,
  );
  const m = useMessages();
  const now = useNowMinuteMs();
  const otherwise =
    props.otherwise == null ? null : <p className={props.className}>{props.otherwise}</p>;
  if (sources === null) return otherwise;
  const { link, record } = sources;
  if (props.record !== undefined && record === undefined) return null;
  const own = sources.lines.filter((one) => record === undefined || one.syncId === record.syncId);
  const lines = avalonSourceLines(own, now, avalonHostWhen(now), m);
  const away =
    record === undefined
      ? link === undefined
        ? null
        : { url: link.url, text: m(COPY.open(link.name)) }
      : record.url === undefined
        ? null
        : { url: record.url, text: m(COPY.openRecord(link?.name ?? own[0]?.label ?? "")) };
  if (lines.length === 0 && away === null) return otherwise;
  const fixed = record === undefined ? undefined : own.find((one) => one.state !== "ended");
  return (
    <div
      className={cn("flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 text-sm", props.className)}
      data-engine-source={props.record ?? ""}
    >
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        {lines.length > 0 || props.otherwise == null ? null : (
          <p className="py-1">{props.otherwise}</p>
        )}
        {lines.map((line) => (
          <SourceLine
            key={`${line.syncId}:${line.text}`}
            line={line}
            busy={busy}
            online={props.online}
            onRead={props.record === undefined ? () => void readNow(line.syncId) : undefined}
          />
        ))}
        {fixed === undefined || fixed.fields.length === 0 ? null : (
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {m(COPY.changeThere(fixed.fields.map((field) => field.label).join(", "), fixed.label))}
          </p>
        )}
        {problem === null ? null : (
          <p role="alert" className="text-xs text-destructive-foreground">
            {problem}
          </p>
        )}
      </div>
      {away === null ? null : (
        <Button
          size="xs"
          variant="outline"
          className="max-w-full"
          render={<a href={away.url} target="_blank" rel="noreferrer noopener" />}
        >
          <ExternalLinkIcon />
          <span className="truncate">{away.text}</span>
        </Button>
      )}
    </div>
  );
}

function SourceLine(props: {
  readonly line: AvalonSourceShown;
  readonly busy: boolean;
  readonly online: boolean;
  readonly onRead: (() => void) | undefined;
}) {
  const { line, onRead } = props;
  const m = useMessages();
  const isLate = line.tone === "late";
  const isReading = line.reading || props.busy;
  return (
    <div
      className={cn(
        "flex min-h-6 min-w-0 items-start gap-1.5",
        isLate ? "text-warning-foreground" : "text-muted-foreground",
      )}
      data-source-tone={line.tone}
    >
      {isLate ? <TriangleAlertIcon aria-hidden className="mt-1 size-3.5 shrink-0" /> : null}
      <span className="min-w-0 py-0.5 leading-5 wrap-anywhere">{line.text}</span>
      {onRead === undefined || !line.canRead ? null : (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={m(isReading ? COPY.reading : COPY.readNow)}
          title={m(isReading ? COPY.reading : COPY.readNow)}
          disabled={isReading || !props.online}
          onClick={onRead}
        >
          {isReading ? <Spinner /> : <RefreshCwIcon />}
        </Button>
      )}
    </div>
  );
}
