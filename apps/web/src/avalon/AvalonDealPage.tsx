import { makeAvalonAgreement } from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { avalonHookApp } from "./avalonHookApp";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DEALS,
  avalonDealChangeText,
  avalonDealEditDraft,
  avalonDealEditRequest,
  avalonDealValueRead,
  avalonDealNext,
  avalonDealNextStage,
  avalonDealPill,
  avalonDealQuoteChoices,
  avalonDealStageName,
  avalonDealSteps,
  avalonDealStrip,
  avalonDealWinQuestion,
  avalonDealWithoutConcern,
  avalonDealWhen,
  avalonDealChangeWhen,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_INVOICES } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { avalonSectionOffLine } from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonMoneyText } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_PROMISES, avalonDealPromises } from "@t3tools/client-runtime/avalon/avalonPromises";
import {
  avalonWorkAssignees,
  avalonWorkDueText,
  avalonWorkName,
  type AvalonWorkDraft,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useAvalonPendingGuard } from "@t3tools/client-runtime/avalon/react/avalonPendingGuard";
import {
  type AvalonDealMove,
  type AvalonDealPage as AvalonDealPageValue,
  type AvalonDealRow,
  type AvalonDealUpdateInput,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { useMessages } from "gt-react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  TrophyIcon,
  XIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { randomUUID } from "../lib/utils";
import { AvalonAsideNote } from "./AvalonAttention";
import { avalonClient } from "./avalonClient";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonDealNextLine } from "./AvalonDealRow";
import { AvalonDealLostDialog, AvalonDealMoveMenu, AvalonDealStepDay } from "./AvalonDeals";
import { Field, FormShell, oneParagraph, PrivateSwitch } from "./AvalonWorkForms";
import { GiveItems } from "./AvalonWorkItemSheet";
import {
  AvalonLoadFailed,
  AvalonWorkNotice,
  AvalonWorkPrivateMark,
  AvalonWorkRowSkeletons,
  AvalonWorkSection,
} from "./AvalonWorkParts";
import { AvalonPromiseFrom } from "./AvalonPromises";
import { useAvalonOpenTaskChat } from "./AvalonTaskDiscuss";
import { AvalonWorkRow } from "./AvalonWorkTasks";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonDealPage, useAvalonDealSend } from "./useAvalonDeals";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonSectionNamed, useAvalonShell } from "./useAvalonShell";
import { useAvalonInvoiceFromQuote } from "./useAvalonMoneyAnswers";
import { useAvalonHomeCurrency } from "./useAvalonMoney";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

const useAvalonAgreement = makeAvalonAgreement(avalonHookApp);

type DealPageProps = AvalonWorkTarget & {
  readonly dealKey: AvalonRecordKey;
  readonly frame: "sheet" | "pane" | "page";
  readonly fields?: React.ReactNode;
  readonly directory: AvalonWorkDirectory;
  readonly onOpenTask: (key: AvalonRecordKey) => void;
  readonly onOpenClient: (key: AvalonRecordKey) => void;
  /** Opens a new project already for this client; null where projects can't be added. */
  readonly onStartProject: ((party: { key: AvalonRecordKey; title: string }) => void) | null;
  /** Opens the new-task form already for this deal; null where tasks can't be added here. */
  readonly onAddTask?: ((draft: AvalonWorkDraft) => void) | null;
  /** After a move went through: the deal as the host now has it, and the move. */
  readonly onMoved?: (deal: AvalonDealRow, to: AvalonDealMove) => void;
  readonly onClose: () => void;
};

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

/** One deal: its stage and moves, value, next step, details and what happened to it. */
export function AvalonDealPage(props: DealPageProps) {
  const { state, refresh } = useAvalonDealPage(props, props.dealKey);
  // Deals switched off: the deal still opens by its link, and says so.
  const offLine = avalonSectionOffLine(
    useAvalonShell(props.environmentId),
    "deals",
    useAvalonOwnerLevel(props.environmentId),
  );
  return (
    <div
      ref={focusOnMount}
      tabIndex={-1}
      aria-label={props.dealKey}
      role="region"
      className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-y-auto outline-none"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        props.onClose();
      }}
    >
      {state._tag === "loading" ? (
        <div className="p-4" role="status" aria-label="Loading deal">
          <AvalonWorkRowSkeletons />
        </div>
      ) : state._tag === "gone" || state._tag === "refused" ? (
        <AvalonWorkNotice title={AVALON_DEALS.title} detail={AVALON_DEALS.gone} />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed
          what={AVALON_DEALS.loadFailed}
          cause={state.cause}
          onRetry={refresh}
          className="p-4"
        />
      ) : (
        <>
          {offLine === null ? null : (
            <p role="note" className="px-4 pt-4 pe-12 text-sm text-muted-foreground">
              {offLine}
            </p>
          )}
          <DealBody key={state.value.deal.key} {...props} page={state.value} />
        </>
      )}
      {props.frame === "page" ? null : (
        <div className="absolute end-2 top-2">
          <Button size="icon" variant="ghost" aria-label="Close deal" onClick={props.onClose}>
            <XIcon />
          </Button>
        </div>
      )}
    </div>
  );
}

const PILL = { open: "info", won: "success", lost: "error" } as const;

function DealBody(props: DealPageProps & { readonly page: AvalonDealPageValue }) {
  const { page, directory } = props;
  const { deal, stages } = page;
  const names = directory.names;
  const named = useAvalonSectionNamed(props.environmentId);
  const now = new Date(useNowMinuteMs());
  const send = useAvalonDealSend(props);
  const m = useMessages();
  const invoice = useAvalonInvoiceFromQuote(props, m);
  const canInvoice = useAtomValue(
    avalonClient.workInvoiceFromQuote.permissionAtom(props.environmentId),
  );
  const pending = useAvalonPendingGuard();
  const busy = pending.busy;
  const [problem, setProblem] = useState<string | null>(null);
  const [losing, setLosing] = useState(false);
  const [winning, setWinning] = useState(false);
  const [editing, setEditing] = useState(false);
  const [becameClient, setBecameClient] = useState(false);
  const [requestId] = useState(randomUUID);

  const winQuestion = avalonDealWinQuestion(deal, named("client"), m);
  const move = (to: AvalonDealMove) => {
    if (to._tag === "won" && winQuestion !== null) return setWinning(true);
    return commitMove(to);
  };
  const commitMove = (to: AvalonDealMove) =>
    pending.run(async () => {
      setProblem(null);
      const outcome = await send.move(deal, to);
      if (!outcome.ok) return setProblem(outcome.problem);
      setBecameClient(outcome.value.becameClient === true);
      setLosing(false);
      props.onMoved?.(outcome.value.deal, to);
    });
  const change = (input: Omit<AvalonDealUpdateInput, "orgId">) =>
    pending.run(async () => {
      setProblem(null);
      const outcome = await send.update(input);
      if (!outcome.ok) setProblem(outcome.problem);
    });
  const nextStage = avalonDealNextStage(deal, stages);
  const when = avalonDealWhen(deal, names, now);
  const next = avalonDealNext(deal, names, now);
  const steps = avalonDealSteps(page);
  const lastStage = avalonDealStageName(stages, deal.stage);
  const quotes = avalonDealQuoteChoices(page);
  const { orgId } = props;

  return (
    <div className="flex flex-col gap-5 p-4 pe-12">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Badge variant={PILL[deal.state]}>{avalonDealPill(deal, stages)}</Badge>
          {deal.title.trim() === "" ? (
            <span className="text-xs text-muted-foreground">{deal.key}</span>
          ) : null}
          {deal.sensitive ? <AvalonWorkPrivateMark /> : null}
        </div>
        <h2 className="text-lg font-medium text-foreground">{deal.title}</h2>
        <p className="flex flex-wrap items-baseline gap-2">
          {deal.value === undefined ? null : (
            <span className="text-2xl font-medium tabular-nums">{avalonMoneyText(deal.value)}</span>
          )}
          {when === null ? null : <span className="text-sm text-muted-foreground">{when}</span>}
        </p>
        <AvalonAsideNote
          environmentId={props.environmentId}
          orgId={orgId}
          record={deal.key}
          names={names}
        />
      </div>

      {deal.state === "open" ? props.fields : null}
      {deal.state !== "open" ? null : (
        <ol
          className="grid gap-1"
          style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}
          aria-label={AVALON_DEALS.stage}
        >
          {avalonDealStrip(deal, stages).map((step) => (
            <li
              key={step.id}
              className="flex min-w-0 flex-col gap-1"
              aria-current={step.current ? "step" : undefined}
            >
              <span
                className={
                  step.reached ? "h-1 rounded-full bg-primary" : "h-1 rounded-full bg-border"
                }
              />
              <span
                className={
                  step.current
                    ? "truncate text-xs font-medium text-foreground"
                    : "truncate text-xs text-muted-foreground"
                }
              >
                {step.name}
              </span>
            </li>
          ))}
        </ol>
      )}

      {!deal.can.move ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {deal.state === "open" ? (
            <>
              {nextStage === null ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void move({ _tag: "stage", stage: nextStage.id })}
                >
                  <ArrowRightIcon />
                  {AVALON_DEALS.moveToStage(nextStage.name)}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void move({ _tag: "won" })}
              >
                <TrophyIcon />
                {AVALON_DEALS.won}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setLosing(true)}>
                <XIcon />
                {AVALON_DEALS.lost}
              </Button>
              <AvalonDealMoveMenu
                deal={deal}
                stages={stages}
                disabled={busy}
                onMove={(to) => void move(to)}
                onLost={() => setLosing(true)}
              />
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void move({ _tag: "reopen" })}
            >
              <RotateCcwIcon />
              {AVALON_DEALS.reopen}
            </Button>
          )}
          {!deal.can.edit ? null : (
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              <PencilIcon />
              {AVALON_DEALS.edit}
            </Button>
          )}
        </div>
      )}

      {problem === null || losing ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}

      {deal.state === "open" && deal.quote?.accepted === true && deal.can.move ? (
        <section className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
          <p className="min-w-0 flex-1 text-sm">
            {AVALON_DEALS.quoteAcceptedHint(deal.quote.title)}
          </p>
          <Button size="sm" disabled={busy} onClick={() => void move({ _tag: "won" })}>
            <TrophyIcon />
            {AVALON_DEALS.markWon}
          </Button>
        </section>
      ) : null}

      {deal.state === "won" &&
      (props.onStartProject !== null || (canInvoice && deal.quote !== undefined)) ? (
        <section
          aria-label={AVALON_DEALS.won}
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        >
          <p className="text-sm text-foreground">
            {becameClient ? `${AVALON_DEALS.becameClient(deal.party.title)} ` : ""}
            {AVALON_DEALS.whatNext}
          </p>
          <div className="flex flex-wrap gap-2">
            {props.onStartProject === null ? null : (
              <Button
                size="sm"
                onClick={() =>
                  props.onStartProject?.({ key: deal.party.key, title: deal.party.title })
                }
              >
                <PlusIcon />
                {AVALON_DEALS.startProject}
              </Button>
            )}
            {!canInvoice || deal.quote === undefined ? null : (
              <Button
                size="sm"
                variant="outline"
                disabled={invoice.busy}
                aria-busy={invoice.busy}
                onClick={() => {
                  if (deal.quote !== undefined) void invoice.make(deal.quote.key, requestId);
                }}
              >
                {AVALON_DEALS.invoiceFrom(deal.quote.title)}
              </Button>
            )}
          </div>
          {invoice.problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{invoice.problem}</AlertDescription>
            </Alert>
          )}
          {invoice.invoice === null ? null : (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{invoice.notice}</span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => invoice.invoice !== null && props.onOpenTask(invoice.invoice)}
              >
                {m(AVALON_INVOICES.openDraftInvoice)}
              </Button>
            </div>
          )}
        </section>
      ) : deal.state === "won" && becameClient ? (
        <p role="status" className="text-sm">
          {AVALON_DEALS.becameClient(deal.party.title)}
        </p>
      ) : null}

      {deal.state === "lost" && deal.lostReason !== undefined ? (
        <section className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-foreground">{AVALON_DEALS.lostWhy(deal.lostReason)}</p>
        </section>
      ) : null}

      {steps === null ? null : (
        <AvalonWorkSection title={AVALON_DEALS.nextStep}>
          {page.steps.length === 0 ? (
            <AvalonDealNextLine next={next} />
          ) : steps.length === 0 ? null : (
            <ul className="-mx-2 flex flex-col">
              {steps.map((step) => {
                const due = avalonWorkDueText(
                  { dueAt: step.dueAt, dueAllDay: step.dueAllDay },
                  names,
                  now,
                );
                return (
                  <li key={step.key}>
                    <button
                      type="button"
                      onClick={() => props.onOpenTask(step.key)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      <span
                        className={
                          step.late
                            ? "min-w-0 flex-1 truncate text-destructive-foreground"
                            : "min-w-0 flex-1 truncate"
                        }
                      >
                        {step.late ? AVALON_DEALS.late(step.title) : step.title}
                      </span>
                      {due === null ? null : (
                        <span className="text-xs text-muted-foreground">{due}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {deal.can.edit ? <AddStep {...props} deal={deal} zone={names.zone} /> : null}
        </AvalonWorkSection>
      )}

      <DealPromises key={props.directory.names.me} {...props} />
      {deal.concerns === undefined ? null : (
        <AvalonWorkSection title={AVALON_DEALS.concernsRaised}>
          <ul className="flex flex-col gap-2 text-sm">
            {deal.concerns.map((concern) => (
              <li key={concern.label} className="flex items-start gap-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-foreground">{concern.label}</span>
                  {concern.heard === undefined ? null : (
                    <span className="text-xs text-muted-foreground">
                      {AVALON_DEALS.heard(concern.heard)}
                    </span>
                  )}
                </div>
                {!deal.can.edit ? null : (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={AVALON_DEALS.removeConcern(concern.label)}
                    title={AVALON_DEALS.removeConcern(concern.label)}
                    onClick={() => void change(avalonDealWithoutConcern(deal, concern.label))}
                  >
                    <XIcon />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </AvalonWorkSection>
      )}

      <AvalonWorkSection title={AVALON_DEALS.details}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{named(AVALON_DEALS.clientField)}</dt>
          <dd>
            <button
              type="button"
              className="text-start text-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline"
              onClick={() => props.onOpenClient(deal.party.key)}
            >
              {deal.party.title}
            </button>
          </dd>
          <dt className="text-muted-foreground">{AVALON_DEALS.lookedAfterBy}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {avalonWorkName(deal.owner, names)}
            {!deal.can.give ? null : (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      aria-label={AVALON_DEALS.changeOwner}
                    />
                  }
                >
                  {AVALON_DEALS.change}
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuPopup align="start">
                  <GiveItems
                    assignees={avalonWorkAssignees({ ...directory, orgId, current: deal.owner })}
                    leadsHint={null}
                    onGive={(to) =>
                      void change({ key: deal.key, rev: deal.rev, owner: to.principal })
                    }
                  />
                </MenuPopup>
              </Menu>
            )}
          </dd>
          {deal.source === undefined ? null : (
            <>
              <dt className="text-muted-foreground">{AVALON_DEALS.cameFrom}</dt>
              <dd>{deal.source}</dd>
            </>
          )}
          {deal.quote === undefined && (!deal.can.edit || quotes === null) ? null : (
            <>
              <dt className="text-muted-foreground">{AVALON_DEALS.quote}</dt>
              <dd className="flex flex-wrap items-center gap-2">
                {deal.quote === undefined ? (
                  <span className="text-muted-foreground">
                    {quotes?.empty ?? AVALON_DEALS.none}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="text-start text-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline"
                    onClick={() => deal.quote !== undefined && props.onOpenTask(deal.quote.key)}
                  >
                    {deal.quote.accepted
                      ? AVALON_DEALS.quoteAccepted(deal.quote.title)
                      : deal.quote.title}
                  </button>
                )}
                {!deal.can.edit || quotes === null || quotes.choices.length === 0 ? null : (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={busy}
                          aria-label={AVALON_DEALS.changeQuote}
                        />
                      }
                    >
                      {AVALON_DEALS.change}
                      <ChevronDownIcon />
                    </MenuTrigger>
                    <MenuPopup align="start">
                      <MenuRadioGroup
                        value={deal.quote?.key ?? NO_QUOTE}
                        onValueChange={(value: string) => {
                          if (value === (deal.quote?.key ?? NO_QUOTE)) return;
                          void change({
                            key: deal.key,
                            rev: deal.rev,
                            quote: value === NO_QUOTE ? null : (value as AvalonRecordKey),
                          });
                        }}
                      >
                        {quotes.choices.map((choice) => (
                          <MenuRadioItem
                            key={choice.key ?? NO_QUOTE}
                            value={choice.key ?? NO_QUOTE}
                            closeOnClick
                          >
                            {choice.label}
                          </MenuRadioItem>
                        ))}
                      </MenuRadioGroup>
                    </MenuPopup>
                  </Menu>
                )}
              </dd>
            </>
          )}
          {deal.state !== "lost" || lastStage === null ? null : (
            <>
              <dt className="text-muted-foreground">{AVALON_DEALS.lastStage}</dt>
              <dd>{lastStage}</dd>
            </>
          )}
        </dl>
      </AvalonWorkSection>

      {page.notes === "" ? null : (
        <AvalonWorkSection title={AVALON_DEALS.notes}>
          <p className="whitespace-pre-wrap text-sm text-foreground">{page.notes}</p>
        </AvalonWorkSection>
      )}

      {page.changes.length === 0 ? null : (
        <AvalonWorkSection title={AVALON_DEALS.activity}>
          <ul className="flex flex-col gap-1.5 text-sm">
            {page.changes.map((change) => (
              <li key={change.seq} className="flex gap-2">
                <span className="min-w-0 flex-1 text-foreground">
                  {avalonDealChangeText(change, names, now)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {avalonDealChangeWhen(change, now)}
                </span>
              </li>
            ))}
          </ul>
        </AvalonWorkSection>
      )}

      {winning && winQuestion !== null ? (
        <AvalonConfirm
          ask={winQuestion}
          notReady={busy}
          onConfirm={() => void commitMove({ _tag: "won" })}
          onClose={() => setWinning(false)}
        />
      ) : null}
      {!losing ? null : (
        <AvalonDealLostDialog
          title={deal.title}
          busy={busy}
          problem={problem}
          onLost={(reason) => void move({ _tag: "lost", reason })}
          onClose={() => {
            setLosing(false);
            setProblem(null);
          }}
        />
      )}
      {!editing ? null : <DealEdit {...props} page={page} onClose={() => setEditing(false)} />}
    </div>
  );
}

function AddStep(
  props: AvalonWorkTarget & {
    readonly deal: AvalonDealRow;
    readonly zone: string | null;
  },
) {
  const send = useAvalonDealSend(props);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(randomUUID);
  const id = useId();
  const close = () => {
    setTitle("");
    setDay("");
    setProblem(null);
    setRequestId(randomUUID());
    setOpen(false);
  };
  if (!open)
    return (
      <Button size="xs" variant="ghost" className="self-start" onClick={() => setOpen(true)}>
        <PlusIcon />
        {AVALON_DEALS.addStep}
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || title.trim() === "") return;
        setBusy(true);
        setProblem(null);
        const outcome = await send.step(
          props.deal.key,
          { title: title.trim(), ...(day === "" ? {} : { dueAt: day, dueAllDay: true }) },
          requestId,
        );
        setBusy(false);
        if (!outcome.ok) return setProblem(outcome.problem);
        close();
      }}
    >
      <label htmlFor={id} className="sr-only">
        {AVALON_DEALS.nextStep}
      </label>
      <Input
        id={id}
        autoFocus
        className="min-w-48 flex-1"
        disabled={busy}
        maxLength={280}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <AvalonDealStepDay day={day} zone={props.zone} disabled={busy} onPick={setDay} />
      <Button type="submit" size="sm" disabled={busy || title.trim() === ""} aria-busy={busy}>
        {AVALON_DEALS.addStep}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>
        Cancel
      </Button>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

const NO_QUOTE = "none";

/** Title, value, expected day, came from, Keep private and the quote, as the phone's Edit sends them. */
function DealEdit(
  props: AvalonWorkTarget & {
    readonly page: AvalonDealPageValue;
    readonly directory: AvalonWorkDirectory;
    readonly onClose: () => void;
  },
) {
  const { deal } = props.page;
  const { names } = props.directory;
  const send = useAvalonDealSend(props);
  const home = useAvalonHomeCurrency(props);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const named = useAvalonSectionNamed(props.environmentId);
  const [opened] = useState(() => avalonDealEditDraft({ ...deal, notes: props.page.notes }, names));
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = {
    party: useId(),
    title: useId(),
    value: useId(),
    notes: useId(),
    expected: useId(),
    source: useId(),
    quote: useId(),
  };
  const request = avalonDealEditRequest(
    { ...deal, notes: props.page.notes },
    draft,
    names,
    home ?? null,
  );
  const read = avalonDealValueRead(draft.value, deal.value?.currency ?? home, useMessages());
  const quotes = avalonDealQuoteChoices(props.page, draft.quote);
  const set = (change: Partial<typeof draft>) => setDraft((held) => ({ ...held, ...change }));
  const save = async (leave: () => void) => {
    if (!request.ok) return;
    setBusy(true);
    setProblem(null);
    const outcome = await send.update(request.input);
    setBusy(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    leave();
    props.onClose();
  };
  return (
    <FormShell
      title={AVALON_DEALS.editTitle(deal.key)}
      submit={AVALON_DEALS.save}
      saving={busy}
      canSave={request.ok}
      problem={problem === null ? null : { kind: "invalid", text: problem }}
      onOpenExisting={() => {}}
      onSave={(leave) => void save(leave)}
      onClose={props.onClose}
      typed={avalonFormTyped(opened, draft)}
    >
      <Field
        id={ids.party}
        label={named(AVALON_DEALS.clientField)}
        hint={named(AVALON_DEALS.clientStays)}
      >
        <Input id={ids.party} value={deal.party.title} readOnly />
      </Field>
      <Field id={ids.title} label={AVALON_DEALS.what}>
        <Textarea
          id={ids.title}
          rows={1}
          maxLength={280}
          placeholder={AVALON_DEALS.whatPlaceholder}
          value={draft.title}
          onKeyDown={oneParagraph}
          onChange={(event) => set({ title: event.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id={ids.value} label={AVALON_DEALS.value} hint={read.hint}>
          <Input
            id={ids.value}
            placeholder={AVALON_DEALS.valuePlaceholder}
            value={draft.value}
            onChange={(event) => set({ value: event.target.value })}
          />
        </Field>
        <Field id={ids.expected} label={AVALON_DEALS.expected}>
          <Input
            id={ids.expected}
            type="date"
            value={draft.expected ?? ""}
            onChange={(event) =>
              set({ expected: event.target.value === "" ? null : event.target.value })
            }
          />
        </Field>
      </div>
      <Field id={ids.notes} label={AVALON_DEALS.notes} hint={AVALON_DEALS.notesHint}>
        <Textarea
          id={ids.notes}
          rows={2}
          maxLength={4_000}
          placeholder={AVALON_DEALS.notesPlaceholder}
          value={draft.notes}
          onChange={(event) => set({ notes: event.target.value })}
        />
      </Field>
      <Field id={ids.source} label={AVALON_DEALS.cameFrom}>
        <Input
          id={ids.source}
          maxLength={120}
          value={draft.source}
          onChange={(event) => set({ source: event.target.value })}
        />
      </Field>
      {!ownerLevel ? null : (
        <PrivateSwitch
          label={AVALON_DEALS.privateLabel}
          note={named(draft.private ? AVALON_DEALS.privateOn : AVALON_DEALS.privateOff)}
          checked={draft.private}
          disabled={busy}
          onChange={(on) => set({ private: on })}
        />
      )}
      {quotes === null ? null : (
        <Field
          id={ids.quote}
          label={AVALON_DEALS.quote}
          {...(quotes.empty === null ? {} : { hint: quotes.empty })}
        >
          {quotes.choices.length === 0 ? null : (
            <Select
              value={draft.quote ?? NO_QUOTE}
              onValueChange={(next) =>
                set({
                  quote: next === NO_QUOTE || next === null ? null : (next as AvalonRecordKey),
                })
              }
            >
              <SelectTrigger id={ids.quote} className="w-full min-w-0">
                <SelectValue>{quotes.choices.find((choice) => choice.current)?.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {quotes.choices.map((choice) => (
                  <SelectItem key={choice.key ?? NO_QUOTE} value={choice.key ?? NO_QUOTE}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </Field>
      )}
    </FormShell>
  );
}

/** What we promised the client on this deal and what they promised us, each opening its task. */
function DealPromises(props: DealPageProps & { readonly page: AvalonDealPageValue }) {
  const taskChat = { environmentId: props.environmentId, onOpen: useAvalonOpenTaskChat(props) };
  const { page } = props;
  const { deal } = page;
  const now = new Date(useNowMinuteMs());
  const promises = avalonDealPromises(page, props.directory.names, now);
  const m = useMessages();
  const form = useAvalonAgreement(props, deal, props.directory.names, now);
  if (promises === null) return null;
  const rows = [
    ...promises.ours.map((row) => ({ row, mark: AVALON_PROMISES.oursShort })),
    ...promises.theirs.map((row) => ({ row, mark: AVALON_PROMISES.theirsShort })),
  ];
  return (
    <AvalonWorkSection
      title={AVALON_PROMISES.title}
      action={
        props.onAddTask == null || form.open ? undefined : (
          <Button size="sm" variant="ghost" onClick={() => form.setOpen(true)}>
            <PlusIcon />
            {form.text ? m(msg("Resume draft")) : AVALON_PROMISES.add}
          </Button>
        )
      }
    >
      {form.open && props.onAddTask != null ? (
        <div className="flex flex-col gap-2 pb-3">
          <label className="flex flex-col gap-1 text-sm">
            {m(AVALON_PROMISES.question)}
            <Textarea
              value={form.text}
              onChange={(event) => form.setText(event.target.value)}
              maxLength={4000}
              disabled={form.busy}
              placeholder={m(AVALON_PROMISES.example)}
            />
          </label>
          <p className="text-xs text-muted-foreground">{m(AVALON_PROMISES.audience)}</p>
          {form.text && !form.preview.length ? (
            <p className="text-sm">{m(AVALON_PROMISES.clarify)}</p>
          ) : null}
          {form.preview.map((line) => (
            <p key={line} className="text-sm wrap-anywhere">
              {line}
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={form.disabled} onClick={() => void form.save()}>
              {m(AVALON_PROMISES.save)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={form.busy}
              onClick={() => form.setOpen(false)}
            >
              {form.text ? m(AVALON_PROMISES.saveDraft) : m(msg("Cancel"))}
            </Button>
          </div>
        </div>
      ) : null}
      {form.problem ? (
        <p role="alert" className="text-sm text-destructive">
          {form.problem}
        </p>
      ) : null}
      {form.recorded.map((item) => (
        <div key={item.key} role="status" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 wrap-anywhere">
            {m(msg`Recorded: ${{ title: item.title }}`)}
          </span>
          <Button size="sm" variant="ghost" onClick={() => props.onOpenTask(item.key)}>
            {m(msg("Correct"))}
          </Button>
          {item.can?.undoPromise ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={form.busy}
              onClick={() => void form.undo(item)}
            >
              {m(msg("Undo"))}
            </Button>
          ) : null}
        </div>
      ))}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_PROMISES.none}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map(({ row, mark }) => (
            <li key={row.key} className="border-b border-border/60 last:border-b-0">
              <AvalonWorkRow
                chat={taskChat}
                row={row}
                saving={false}
                onOpen={() => props.onOpenTask(row.key)}
                onAct={null}
                promised={mark}
              />
              <AvalonPromiseFrom
                environmentId={props.environmentId}
                orgId={props.orgId}
                promise={row.promise}
              />
            </li>
          ))}
        </ul>
      )}
    </AvalonWorkSection>
  );
}
