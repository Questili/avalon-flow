import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CURRENCY,
  avalonCurrencyName,
  avalonInvoiceCurrency,
  avalonRateInput,
  avalonRateLine,
  avalonSettled,
  avalonSettledPayment,
  type AvalonRateDraft,
  type AvalonRates,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  avalonNoOwnRatesLine,
  avalonRatesLine,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonCompanyProfile, AvalonRecordDetail } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/utils";
import { msg, useMessages } from "gt-react";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { avalonHostConnected } from "./useAvalonHost";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonCompanyProfile } from "./useAvalonMoney";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { AvalonLoadFailed } from "./AvalonWorkParts";

/** "about ₹x" in a quieter style; a click says what rate and day it is from. */
export function AvalonEstimateText(props: {
  readonly text: string;
  readonly basis: string | ReadonlyArray<string>;
  readonly className?: string;
}) {
  const basis = typeof props.basis === "string" ? [props.basis] : props.basis;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`${props.text}${props.text.includes(AVALON_CURRENCY.estimate.toLowerCase()) ? "" : `, ${AVALON_CURRENCY.estimate.toLowerCase()}`}. Show the rate`}
            className={cn(
              "rounded-sm text-xs text-muted-foreground tabular-nums underline decoration-dotted underline-offset-2 outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset",
              props.className,
            )}
          />
        }
      >
        {props.text}
      </PopoverTrigger>
      <PopoverPopup width="sm" padding="compact" touchBackdrop>
        <div className="flex flex-col gap-1.5 text-xs">
          <p className="font-medium text-foreground">{AVALON_CURRENCY.estimate}</p>
          {basis.map((line) => (
            <p key={line} className="text-muted-foreground">
              {line}
            </p>
          ))}
          <p className="text-muted-foreground">{AVALON_CURRENCY.exactStays}</p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** "Set a rate for USD": no estimate shows without one, so this is the way to get it. */
export function AvalonSetRateButton(
  props: AvalonWorkTarget & {
    readonly currencies: ReadonlyArray<string>;
    readonly label?: string;
    /** A rate to start from, such as the one a bank row implied. */
    readonly start?: AvalonRateDraft;
  },
) {
  const allowed = useAtomValue(avalonClient.companyProfileSet.permissionAtom(props.environmentId));
  const [open, setOpen] = useState(false);
  const first = props.currencies[0];
  if (!allowed || first === undefined) return null;
  return (
    <>
      <Button size="xs" variant="link" onClick={() => setOpen(true)}>
        {props.label ?? `${AVALON_CURRENCY.setRate} for ${props.currencies.join(" and ")}`}
      </Button>
      {open ? (
        <AvalonRatesDialog
          {...props}
          start={props.start ?? { currency: first, rate: "", asOf: avalonWorkDayOf(avalonNow()) }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The owner's exchange rates: each currency's rate and the day it is from, one set or removed at a time. */
export function AvalonRatesDialog(
  props: AvalonWorkTarget & { readonly start?: AvalonRateDraft; readonly onClose: () => void },
) {
  const profile = useAvalonCompanyProfile(props, true);
  const { state } = profile;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{AVALON_CURRENCY.rates}</DialogTitle>
          <DialogDescription>{AVALON_CURRENCY.ratesDetail}</DialogDescription>
        </DialogHeader>
        {state._tag === "ready" ? (
          <AvalonRatesForm
            {...props}
            profile={state.value}
            start={props.start ?? { currency: "USD", rate: "", asOf: avalonWorkDayOf(avalonNow()) }}
          />
        ) : (
          <DialogPanel>
            {state._tag === "loading" ? (
              <div role="status" aria-label="Loading rates" className="flex flex-col gap-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            ) : (
              <AvalonLoadFailed
                what={AVALON_CURRENCY.ratesFailed}
                cause={state._tag === "failed" ? state.cause : null}
                onRetry={profile.refresh}
              />
            )}
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function AvalonRatesForm(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly start: AvalonRateDraft;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, profile } = props;
  const m = useMessages();
  const now = new Date(useNowMinuteMs());
  const ids = { currency: useId(), rate: useId(), asOf: useId() };
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const [draft, setDraft] = useState<AvalonRateDraft>(() => {
    const held = profile.rates.find((one) => one.currency === props.start.currency);
    return props.start.rate === "" && held !== undefined ? { ...held } : props.start;
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const edit = (next: AvalonRateDraft) => {
    setDraft(next);
    setProblem(null);
  };
  const send = async (next: AvalonRateDraft, remove: boolean) => {
    const made = avalonRateInput(orgId, profile, next, remove);
    if ("problem" in made) return setProblem(made.problem);
    setBusy(true);
    setProblem(null);
    setSaved(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => set({ environmentId, input: made.input }),
    });
    setBusy(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    setSaved(
      remove
        ? `Removed the ${next.currency} rate.`
        : `Saved the ${next.currency.toUpperCase()} rate.`,
    );
  };
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void send(draft, false);
      }}
    >
      <DialogPanel>
        <div className="flex flex-col gap-4">
          {problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          {saved === null ? null : (
            <p role="status" className="text-xs text-muted-foreground">
              {saved}
            </p>
          )}
          <section className="flex flex-col gap-1">
            <h3 className="text-xs font-medium text-muted-foreground">
              {AVALON_CURRENCY.homeCurrency}: {avalonCurrencyName(profile.homeCurrency)}
            </h3>
            <p className="text-sm text-muted-foreground">{avalonRatesLine(profile, now, null)}</p>
            {profile.rates.length === 0 ? (
              <p className="text-sm text-muted-foreground">{avalonNoOwnRatesLine(profile)}</p>
            ) : (
              <ul className="flex flex-col">
                {profile.rates.map((rate) => (
                  <li
                    key={rate.currency}
                    className="flex items-center gap-2 border-b border-border/60 py-1 last:border-b-0"
                  >
                    <button
                      type="button"
                      aria-label={`Change the ${rate.currency} rate`}
                      onClick={() => edit({ ...rate })}
                      className="flex min-w-0 flex-1 flex-col items-start rounded-md px-2 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      <span className="text-sm text-foreground">
                        {avalonCurrencyName(rate.currency)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {m(msg("Your override"))} · {avalonRateLine(rate, profile.homeCurrency)}
                      </span>
                    </button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void send(rate, true)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {profile.referenceRates?.length ? (
            <details>
              <summary className="text-sm font-medium">{AVALON_CURRENCY.referenceAll}</summary>
              <ul className="flex flex-col gap-2 py-2 text-sm">
                {profile.referenceRates.map((rate) => (
                  <li key={rate.currency}>
                    {rate.currency} · {rate.source} ·{" "}
                    {avalonRateLine({ ...rate, asOf: rate.day }, profile.homeCurrency)}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-medium text-muted-foreground">{AVALON_CURRENCY.setRate}</h3>
            <div className="grid grid-cols-[6rem_1fr] gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.currency}>Currency</Label>
                <Input
                  id={ids.currency}
                  value={draft.currency}
                  maxLength={3}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) =>
                    edit({ ...draft, currency: event.target.value.toUpperCase() })
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.rate}>
                  {profile.homeCurrency} for 1 {draft.currency || "unit"}
                </Label>
                <Input
                  id={ids.rate}
                  value={draft.rate}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(event) => edit({ ...draft, rate: event.target.value })}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.asOf}>{AVALON_CURRENCY.asOf}</Label>
              <Input
                id={ids.asOf}
                type="date"
                value={draft.asOf}
                onChange={(event) => edit({ ...draft, asOf: event.target.value })}
              />
            </div>
          </section>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
          Done
        </Button>
        <Button type="submit" disabled={busy} aria-busy={busy}>
          {AVALON_CURRENCY.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

const noBankAtom: ReturnType<typeof avalonClient.workItem> = Atom.make(AsyncResult.initial());

/**
 * A foreign-currency invoice's currency, said at the top, with what it is about worth at home and,
 * once a bank row settled it, the rupees that actually came in and how far they were from the estimate.
 */
export function AvalonInvoiceCurrency(
  props: AvalonWorkTarget & {
    readonly item: Pick<AvalonRecordDetail, "amount" | "links" | "payments">;
    readonly rates: AvalonRates | null;
    readonly settled: boolean;
  },
) {
  const { environmentId, orgId, rates } = props;
  const view = avalonInvoiceCurrency(props.item, rates);
  const stored = avalonSettledPayment(props.item, rates);
  const bankAtom =
    stored !== null || !props.settled || view?.bank == null
      ? noBankAtom
      : avalonClient.workItem({ environmentId, input: { orgId, key: view.bank } });
  const bank = Option.getOrNull(AsyncResult.value(useAtomValue(bankAtom)));
  if (view === null || props.item.amount === undefined) return null;
  const bankDay = bank?.dateAt?.slice(0, 10) ?? null;
  const settled =
    stored ??
    (!props.settled || bank?.amount === undefined || bankDay === null
      ? null
      : avalonSettled(props.item.amount, bank.amount, bankDay, rates));
  return (
    <div className="flex flex-col items-start gap-1 rounded-lg border border-border/70 px-3 py-2">
      <p className="text-sm font-medium text-foreground">{view.label}</p>
      {view.estimate === null ? (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="text-xs text-muted-foreground">
            {AVALON_CURRENCY.noRate(view.currency)}
          </span>
          <AvalonSetRateButton {...props} currencies={[view.currency]} />
        </div>
      ) : (
        <AvalonEstimateText text={`Total ${view.estimate.text}`} basis={view.estimate.basis} />
      )}
      {settled === null ? (
        props.settled ? (
          <p className="text-xs text-muted-foreground">
            {AVALON_CURRENCY.paidUnlinked(view.currency, view.home)}
          </p>
        ) : null
      ) : (
        <div className="flex flex-col items-start gap-0.5 pt-1">
          <p className="text-xs text-foreground">
            Received {settled.received}, {settled.implied}.
          </p>
          {settled.difference === null ? null : (
            <p className="text-xs text-muted-foreground">{settled.difference}</p>
          )}
          <AvalonSetRateButton
            {...props}
            currencies={[view.currency]}
            label={AVALON_CURRENCY.rateForEstimates}
            start={settled.impliedRate}
          />
        </div>
      )}
    </div>
  );
}
