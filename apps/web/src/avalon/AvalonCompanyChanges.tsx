import {
  AVALON_COMPANY_CHANGES,
  avalonCompanyChangeRow,
  avalonCompanyUndoneText,
} from "@t3tools/client-runtime/avalon/avalonCompanyChanges";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { toastManager } from "../components/ui/toast";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
} from "./settings/AvalonSettingsLayout";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonCompanyHistory, useAvalonCompanyUndo } from "./useAvalonCompany";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Settings → Company details → Changes: who changed what, with Undo. */
export function AvalonCompanyChangesRow(props: AvalonWorkTarget) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [open, setOpen] = useState(false);
  return (
    <>
      <AvalonSettingsRow
        title={m(AVALON_COMPANY_CHANGES.title)}
        detail={m(AVALON_COMPANY_CHANGES.detail)}
        wrap
        searchId={searchableSetting("avalon-company-changes").id}
        onOpen={() => setOpen(true)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{m(AVALON_COMPANY_CHANGES.title)}</DialogTitle>
            <DialogDescription>{m(AVALON_COMPANY_CHANGES.detail)}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Changes {...props} />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function Changes(props: AvalonWorkTarget) {
  const m = useMessages();
  const { busy, undo } = useAvalonCompanyUndo(props);
  const [older, setOlder] = useState(0);
  const nowMs = useNowMinuteMs();
  const putBack = async (number: number) => {
    const done = await undo(number);
    if (done === null) return;
    toastManager.add(
      done.ok
        ? { type: "success", title: avalonCompanyUndoneText(done.value, m) }
        : {
            type: "error",
            title: m(AVALON_COMPANY_CHANGES.undoFailed),
            description: done.problem,
          },
    );
  };
  return (
    <ul className="flex flex-col divide-y divide-border">
      <ChangesPage
        {...props}
        before={null}
        older={older}
        nowMs={nowMs}
        busy={busy}
        onUndo={(number) => void putBack(number)}
        onOlder={() => setOlder(older + 1)}
      />
    </ul>
  );
}

function ChangesPage(
  props: AvalonWorkTarget & {
    /** Null for the newest. */
    readonly before: number | null;
    /** How many pages past this one are open. */
    readonly older: number;
    readonly nowMs: number;
    readonly busy: number | null;
    readonly onUndo: (number: number) => void;
    readonly onOlder: () => void;
  },
) {
  const m = useMessages();
  const { state, refresh } = useAvalonCompanyHistory(props, props.before);
  if (state._tag === "loading")
    return (
      <li>
        <AvalonSettingsLoading rows={3} />
      </li>
    );
  if (state._tag !== "ready")
    return (
      <li>
        <AvalonSettingsLoadFailed onRetry={refresh}>
          {avalonFailureText(
            state._tag === "failed" ? state.cause : null,
            m(AVALON_COMPANY_CHANGES.loadFailed),
            undefined,
            m,
          )}
        </AvalonSettingsLoadFailed>
      </li>
    );
  const { entries, before } = state.value;
  if (
    props.before === null &&
    before === undefined &&
    !entries.some(({ kind }) => kind !== "first")
  )
    return (
      <li>
        <AvalonSettingsEmpty>{m(AVALON_COMPANY_CHANGES.none)}</AvalonSettingsEmpty>
      </li>
    );
  return (
    <>
      {entries.map((entry) => {
        const row = avalonCompanyChangeRow(entry, new Date(props.nowMs), m);
        return (
          <li key={row.number} className="flex items-start gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-foreground">
                <span className="min-w-0 break-words">{row.title}</span>
                <time dateTime={entry.at} className="text-xs font-normal text-muted-foreground">
                  {row.time}
                </time>
              </p>
              {row.lines.length === 0 ? null : (
                <dl className="flex flex-col gap-1 text-sm">
                  {row.lines.map((line) => (
                    <div key={line.key} className="flex flex-col gap-x-3 sm:flex-row">
                      <dt className="shrink-0 text-muted-foreground sm:w-44">{line.label}</dt>
                      <dd className="min-w-0 flex-1 break-words whitespace-pre-line text-foreground">
                        {line.text}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
            {row.canUndo ? (
              <Button
                size="xs"
                variant="outline"
                disabled={props.busy !== null}
                aria-busy={props.busy === row.number}
                onClick={() => props.onUndo(row.number)}
              >
                {m(AVALON_COMPANY_CHANGES.undo)}
              </Button>
            ) : null}
          </li>
        );
      })}
      {before === undefined ? null : props.older > 0 ? (
        <ChangesPage {...props} before={before} older={props.older - 1} />
      ) : (
        <li className="py-3">
          <Button size="xs" variant="outline" onClick={props.onOlder}>
            {m(AVALON_COMPANY_CHANGES.older)}
          </Button>
        </li>
      )}
    </>
  );
}
