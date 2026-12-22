import { useMessages } from "gt-react";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useAvalonPendingGuard } from "@t3tools/client-runtime/avalon/react/avalonPendingGuard";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CLIENTS,
  AVALON_CLIENT_PAGE,
  AVALON_TOUCH_KINDS,
  avalonLocalDay,
  avalonTouchAt,
  avalonTouchNext,
  type AvalonTouchView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonRecordKey, AvalonTouchKind } from "@t3tools/contracts";
import { NotebookPenIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonWorkSection } from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * A client's Last contact as one row that opens its last few contacts in a sheet, beside the way
 * to log one by hand; a logged one can be taken back from the sheet.
 */
export function AvalonClientContact(
  props: AvalonWorkTarget & {
    readonly clientKey: AvalonRecordKey;
    readonly zone?: string | null;
    readonly touches: ReadonlyArray<AvalonTouchView>;
    readonly lastContact: string | null;
    /** How many the log holds, when that is more than `touches`. */
    readonly total?: number;
    readonly canChange: boolean;
    readonly onChanged: () => void;
  },
) {
  const m = useMessages();
  const [adding, setAdding] = useState(false);
  const [showing, setShowing] = useState(false);
  const remove = useAtomCommand(avalonClient.workTouchRemove, { reportFailure: false });
  const pending = useAvalonPendingGuard();
  const [confirming, setConfirming] = useState<AvalonTouchView | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const take = (id: string) =>
    pending.runKey(id, async () => {
      setRefused(null);
      const result = await remove({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, touchId: id },
      });
      // A teammate removes only what they logged; the host says so for anyone else's.
      if (result._tag !== "Success")
        setRefused(
          avalonFailureText(
            squashAtomCommandFailure(result),
            AVALON_CLIENTS.touchFailed,
            undefined,
            m,
          ),
        );
      props.onChanged();
    });
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        {props.touches.length === 0 ? (
          <span className="px-2 text-sm text-foreground">{AVALON_CLIENT_PAGE.lastContact}</span>
        ) : (
          <AvalonWorkSection
            title={AVALON_CLIENT_PAGE.lastContact}
            fold={{
              summary: AVALON_CLIENT_PAGE.lastContactSummary(props.lastContact, props.total),
              onOpen: () => setShowing(true),
            }}
          >
            {null}
          </AvalonWorkSection>
        )}
      </div>
      {props.canChange ? (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <NotebookPenIcon />
          {AVALON_CLIENTS.logContact}
        </Button>
      ) : null}
      <Sheet open={showing} onOpenChange={setShowing}>
        <SheetPopup side="right">
          <SheetHeader>
            <SheetTitle>{AVALON_CLIENT_PAGE.lastContact}</SheetTitle>
            {props.lastContact === null ? null : (
              <SheetDescription>{props.lastContact}</SheetDescription>
            )}
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pb-6">
            {refused === null ? null : (
              <Alert variant="error">
                <AlertDescription>{refused}</AlertDescription>
              </Alert>
            )}
            {props.touches.length === 0 ? (
              <p className="text-sm text-muted-foreground">{AVALON_CLIENTS.noTouches}</p>
            ) : (
              <ul className="flex flex-col">
                {props.touches.map((touch) => (
                  <li
                    key={touch.id}
                    className="flex items-start gap-3 border-b border-border/60 py-1.5 last:border-b-0"
                  >
                    <span className="w-16 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
                      {touch.when}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-sm text-foreground">{touch.title}</span>
                      {touch.note === null ? null : (
                        <span className="whitespace-pre-wrap text-xs text-muted-foreground">
                          {touch.note}
                        </span>
                      )}
                    </span>
                    {props.canChange && touch.removable ? (
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={`${AVALON_CLIENTS.touchRemove}: ${touch.title}, ${touch.when}`}
                        disabled={pending.isBusy(touch.id)}
                        onClick={() => setConfirming(touch)}
                      >
                        <XIcon />
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {props.total === undefined ? null : (
              <p className="text-xs text-muted-foreground">
                {AVALON_CLIENT_PAGE.newestOf(props.touches.length, props.total)}
              </p>
            )}
            {props.canChange ? (
              <div>
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <NotebookPenIcon />
                  {AVALON_CLIENTS.logContact}
                </Button>
              </div>
            ) : null}
          </div>
        </SheetPopup>
      </Sheet>
      <AvalonConfirm
        ask={
          confirming === null
            ? null
            : {
                title: AVALON_CLIENTS.touchRemoveTitle,
                detail: `${confirming.title}, ${confirming.when}`,
                action: AVALON_CLIENTS.touchRemove,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (confirming !== null) void take(confirming.id);
        }}
        onClose={() => setConfirming(null)}
      />
      {adding ? (
        <TouchDialog
          {...props}
          onSaved={() => {
            setAdding(false);
            props.onChanged();
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}

function TouchDialog(
  props: AvalonWorkTarget & {
    readonly clientKey: AvalonRecordKey;
    readonly zone?: string | null;
    readonly onSaved: () => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const log = useAtomCommand(avalonClient.workTouchLog, { reportFailure: false });
  const [requestId] = useState(randomUUID);
  const [kind, setKind] = useState<AvalonTouchKind>("call");
  const [today] = useState(() => avalonLocalDay(avalonNow(), props.zone));
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");
  const [nextTitle, setNextTitle] = useState("");
  const [nextDay, setNextDay] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const discard = useAvalonFormDiscard(
    avalonFormTyped(
      { kind: "call" as AvalonTouchKind, day: today, note: "", nextTitle: "", nextDay: "" },
      { kind, day, note, nextTitle, nextDay },
    ),
    props.onClose,
  );
  const ids = { note: useId(), day: useId(), next: useId(), nextDay: useId() };
  const save = async () => {
    if (saving || !day || day > today) return;
    const next = avalonTouchNext(nextTitle, nextDay);
    if (next !== undefined && "problem" in next) {
      setFailed(next.problem);
      return;
    }
    setSaving(true);
    setFailed(null);
    const at = avalonTouchAt(day, avalonNow(), props.zone);
    const result = await log({
      environmentId: props.environmentId,
      input: {
        orgId: props.orgId,
        party: props.clientKey,
        kind,
        ...(note.trim() === "" ? {} : { note: note.trim() }),
        ...(at === undefined ? {} : { at }),
        ...(next === undefined ? {} : { next }),
        clientRequestId: requestId,
      },
    });
    setSaving(false);
    if (result._tag === "Success") props.onSaved();
    else
      setFailed(
        avalonFailureText(
          squashAtomCommandFailure(result),
          AVALON_CLIENTS.touchFailed,
          undefined,
          m,
        ),
      );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) discard.close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{AVALON_CLIENTS.logContact}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <ToggleGroup
                className="max-w-full flex-wrap"
                aria-label={AVALON_CLIENTS.touchKind}
                value={[kind]}
                onValueChange={(value) => {
                  const next = AVALON_TOUCH_KINDS.find((option) => option.id === value[0]);
                  if (next !== undefined) setKind(next.id);
                }}
              >
                {AVALON_TOUCH_KINDS.map((option) => (
                  <Toggle key={option.id} value={option.id}>
                    {option.label}
                  </Toggle>
                ))}
              </ToggleGroup>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.day}>{AVALON_CLIENTS.touchWhen}</Label>
                <Input
                  id={ids.day}
                  type="date"
                  required
                  value={day}
                  max={today}
                  onChange={(event) => setDay(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.note}>{m(AVALON_CLIENTS.touchNote)}</Label>
                <Textarea
                  id={ids.note}
                  rows={3}
                  autoFocus
                  maxLength={4_000}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Label htmlFor={ids.next}>{AVALON_CLIENTS.nextStepTitle}</Label>
                  <Input
                    id={ids.next}
                    maxLength={280}
                    value={nextTitle}
                    placeholder={AVALON_CLIENTS.nextStepPlaceholder}
                    onChange={(event) => setNextTitle(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.nextDay}>{AVALON_CLIENTS.nextStepWhen}</Label>
                  <Input
                    id={ids.nextDay}
                    type="date"
                    value={nextDay}
                    min={today}
                    disabled={nextTitle.trim() === ""}
                    onChange={(event) => setNextDay(event.target.value)}
                  />
                </div>
              </div>
              {failed ? (
                <Alert variant="error">
                  <AlertDescription>{failed}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={discard.close}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !day || day > today} aria-busy={saving}>
              {AVALON_CLIENTS.touchSave}
            </Button>
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
