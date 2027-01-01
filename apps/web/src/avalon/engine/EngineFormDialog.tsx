import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonEngineToday } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  avalonActEmpty,
  avalonActSays,
  type AvalonEngineAnswer,
} from "@t3tools/client-runtime/avalon/engine/act";
import {
  AVALON_ADD_ROUNDS,
  avalonAddNext,
  avalonAddTakenBack,
  avalonAdded,
  type AvalonAdded,
} from "@t3tools/client-runtime/avalon/engine/added";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  avalonAmountCurrency,
  avalonFormAmount,
  avalonFormCommand,
  avalonFormKept,
  avalonFormMark,
  avalonFormParts,
  avalonFormSave,
  avalonFormSettled,
  avalonFormStart,
  avalonLocalDraft,
  avalonRefusal,
  avalonSameChoices,
  type AvalonEngineDraft,
  type AvalonRefusal,
} from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonFormOddDays,
  avalonLookNow,
  avalonOddDayAsk,
  avalonOddDaySays,
  avalonSettlesDay,
  type AvalonOddDayAsk,
} from "@t3tools/client-runtime/avalon/engine/oddDays";
import {
  avalonPickAdded,
  avalonPickAddForm,
  avalonPickAddNow,
  avalonPickNear,
  avalonRowBeside,
  type AvalonPickAdd,
} from "@t3tools/client-runtime/avalon/engine/picks";
import type {
  AvalonEngineActResult,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { useLiveRegion } from "../../hooks/useLiveRegion";
import { cn } from "../../lib/utils";
import { AvalonConfirm } from "../AvalonConfirm";
import { toastAvalonDone } from "../avalonUndoToast";
import { AvalonSettingsFormDialog } from "../settings/AvalonSettingsControls";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonCountryFirst } from "../useAvalonCompany";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import { engineTakeBack } from "./engineAddUndo";
import { EngineCountryFirst } from "./EngineCountryFirst";
import { engineFileStray, useEngineUploading } from "./EngineFiles";
import { EngineField } from "./EngineForm";
import type { EngineHost } from "./engineHost";
import { useAvalonEngineTold, useAvalonEngineUnseen } from "./avalonEngineHooks";

/** What an amount is counted in stands right after the first amount, not at the form's end. */
const besideAmount = (fields: AvalonEngineDoable["asks"]): AvalonEngineDoable["asks"] => {
  const currency = fields.find((one) => one.name === "currency" && one.type._tag === "choice");
  const rest = fields.filter((one) => one !== currency);
  const at = rest.findIndex((one) => one.type._tag === "money");
  return currency === undefined || at < 0 ? fields : rest.toSpliced(at + 1, 0, currency);
};

type Same = Extract<AvalonEngineActResult, { readonly _tag: "same" }>;
interface Adding {
  readonly field: AvalonEngineFormField;
  readonly add: AvalonPickAdd;
  readonly can: AvalonEngineDoable;
}

/** What was typed before the form opened, and why that couldn't be saved by itself. */
export interface EngineFormBegun {
  readonly typed: AvalonEngineDraft;
  readonly answer: Extract<AvalonEngineAnswer, { readonly _tag: "refused" }>;
}

/** What one act asks for. A field that links to another record can add one, in a form over this one. */
export function EngineFormDialog(props: {
  readonly can: AvalonEngineDoable;
  readonly row: AvalonEngineRow | undefined;
  readonly host: EngineHost;
  readonly space: string;
  /** The record whose page this was opened from. */
  readonly about: AvalonEngineRow | undefined;
  readonly currency: string | undefined;
  /** Taking this step would change nothing now. */
  readonly idle?: boolean;
  /** Said under the title, when the act and its record don't say enough. */
  readonly description?: string | undefined;
  readonly begun?: EngineFormBegun | undefined;
  /** Refused over something this form doesn't ask: true when a fuller form takes over. */
  readonly onRefused?: ((begun: EngineFormBegun) => boolean) | undefined;
  /** It was opened to choose a record, so one that is already here is chosen, not opened. */
  readonly onChoose?: ((row: AvalonEngineRow) => void) | undefined;
  readonly onDone: (
    answer: AvalonEngineAnswer,
    commands: ReadonlyArray<AvalonEngineCommand>,
  ) => void;
  readonly onClose: () => void;
}) {
  const { can, row, host, onChoose, begun } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const start = avalonFormStart(can, row, locale);
  const [typed, setTyped] = useState<AvalonEngineDraft>(begun?.typed ?? {});
  // Practice ids can collide with live records, so never resolve them against live Space reads.
  const liveCan = host.saved === undefined ? { ...can, asks: [] } : can;
  const { starts, forms } = useAvalonEngineTold(host.target, liveCan, { ...start, ...typed }, row);
  const told = avalonLocalDraft(can, starts, locale);
  const country = useAvalonCountryFirst(host.target, m);
  const [asksCountry] = useState(country !== null);
  const settled =
    asksCountry && country === null ? avalonFormSettled(can, start, props.currency) : {};
  const draft = { ...start, ...told, ...settled, ...typed };
  const parts = avalonFormParts(can, start, props.about, draft, m);
  const isBlank = (field: AvalonEngineDoable["asks"][number]) => start[field.name] === "";
  // What still has to be said, else the first thing there is to type over.
  const begin =
    parts.first.find((field) => field.need && isBlank(field)) ??
    parts.first.find(
      (field, at) =>
        (at === 0 && isBlank(field)) || ["text", "number", "money"].includes(field.type._tag),
    );
  const [more, setMore] = useState(() =>
    parts.later.some(({ name }) => name === begun?.answer.field),
  );
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AvalonEngineAnswer | null>(begun?.answer ?? null);
  const [sent, setSent] = useState<ReadonlyArray<AvalonEngineCommand>>([]);
  const [adding, setAdding] = useState<Adding | null>(null);
  /** A day that may be a slip is asked about once, before anything is sent. */
  const [dayAsk, setDayAsk] = useState<(AvalonOddDayAsk & { readonly more: boolean }) | null>(null);
  const agreed = useRef<string | null>(null);
  const { uploading, onUploading } = useEngineUploading();
  const amount = country === null ? null : avalonFormAmount(can, draft);
  /** Only somebody else can say what the amount is in, and the form says so under it. */
  const stuck = amount !== null && country?.choose === null;
  const body = useRef<HTMLDivElement>(null);
  const { regionRef, announce } = useLiveRegion();
  /** Records come one after another: the form stays for the next. */
  const again = useRef(false);
  const [rounds, setRounds] = useState(AVALON_ADD_ROUNDS);
  const last = rounds.added.at(-1);
  // One that is filled in on its own page opens there next, so another doesn't follow it here.
  const rows =
    can.id === "add" &&
    onChoose === undefined &&
    (props.about !== undefined || can.holds === undefined);
  /** Read and saved over: the record's count when someone else's save was shown here. */
  const [over, setOver] = useState<number | null>(null);
  const seen = row === undefined || over === null ? row : { ...row, rev: over };
  const made = avalonFormCommand(can, draft, seen, { currency: props.currency, m, locale, typed });
  const unseen = useAvalonEngineUnseen(host.target, liveCan, draft, row?.id);
  const problems = tried && !made.ok ? made.problems : {};
  const look = { now: host.now, zone: host.zone, locale, m };
  const dayLook = avalonLookNow(look, useNowMinuteMs());
  const odd = avalonFormOddDays(can, start, draft, forms, dayLook);
  const settles = avalonSettlesDay(can, odd, draft);
  const folded = more ? [] : parts.later.filter((field) => !settles.has(field.name));
  const shown = besideAmount(
    [...parts.first, ...parts.later].filter((field) => !folded.includes(field)),
  );
  const markOf = avalonFormMark(shown, m);
  const fileFields = shown.filter((one) => one.type._tag === "file");
  const refusal =
    answer?._tag === "refused" ? avalonRefusal(answer, can, m, props.about?.id, look) : null;
  const same = answer?._tag === "same" ? answer : null;
  const empty = avalonActEmpty(can, m);
  /** The field it is about says it, so nothing more has to. */
  const named = refusal !== null && refusal.fix.length === 0 ? refusal.field : null;
  /** Opens "More details" first when that is where the field waits. */
  const focus = (name: string, wrong?: string) => {
    if (folded.some((field) => field.name === name)) setMore(true);
    requestAnimationFrame(() => {
      const control = body.current
        ?.querySelector<HTMLElement>(`[data-engine-field="${CSS.escape(name)}"]`)
        ?.querySelector<HTMLElement>("input, textarea, button");
      // Moving to a field reads what is wrong with it; staying on it reads nothing.
      if (wrong !== undefined && control === document.activeElement) announce(wrong);
      else control?.focus();
    });
  };
  const first = begin?.name ?? can.asks[0]?.name ?? "";
  const undoLast = async (one: AvalonAdded) => {
    setBusy(true);
    const { gone, why, also } = await engineTakeBack(host, one, m);
    setBusy(false);
    if (why !== null) toastAvalonDone("", why);
    else if (also !== null) toastAvalonDone(gt`Removed`, null, also);
    if (!gone) return;
    setRounds((held) => avalonAddTakenBack(held, one));
    announce(gt`Removed`);
    requestAnimationFrame(() => focus(first));
  };
  const send = async (commands: ReadonlyArray<AvalonEngineCommand>) => {
    setBusy(true);
    setSent(commands);
    const next = await host.act(commands, made.ok ? made.uploads : []);
    setBusy(false);
    if (next._tag === "done") {
      if (!again.current) {
        props.onDone(next, commands);
        return props.onClose();
      }
      // The form says so itself: a toast would lie over its buttons on a phone.
      setRounds((held) => avalonAddNext(held, avalonAdded(commands[0], next)));
      setTyped({});
      setTried(false);
      setAnswer(null);
      agreed.current = null;
      return requestAnimationFrame(() => focus(first));
    }
    if (next._tag === "refused" && props.onRefused?.({ typed, answer: next }) === true) return;
    setAnswer(next);
    if (next._tag === "refused" && next.over !== undefined) setOver(next.over.rev);
    const why = next._tag === "refused" ? avalonRefusal(next, can, m, undefined, look) : null;
    const field = why?.field ?? null;
    // The control was off while it was sent; it takes the keyboard once it is back.
    if (field !== null) requestAnimationFrame(() => focus(field, why?.say));
  };
  const submit = (more = false) => {
    // The amount waits for a country, so saving goes to that question.
    if (amount !== null)
      return body.current?.querySelector<HTMLElement>("[data-engine-country] input")?.focus();
    // Saving what looks the same is still the save that was asked for.
    if (same === null) again.current = more;
    setTried(true);
    if (!made.ok) {
      const wrong = can.asks.find((field) => made.problems[field.name] !== undefined);
      if (wrong !== undefined) focus(wrong.name, made.problems[wrong.name]);
      return;
    }
    if (made.command === null) return props.onClose();
    const ask = avalonOddDayAsk(odd, agreed.current, dayLook, avalonFormSave(can, m));
    if (ask !== null) return setDayAsk({ ...ask, more });
    void send(same === null ? [made.command] : avalonSameChoices(same, sent, m).both);
  };
  const open = (to: AvalonEngineRow) => {
    props.onClose();
    host.open(to);
  };
  const put = (name: string, next: AvalonEngineDraft[string]) => {
    setTyped((held) => ({ ...held, [name]: next }));
    if (answer !== null) setAnswer(null);
  };
  const link = ({ field }: Pick<Adding, "field">, made: AvalonCellPart) => {
    const held = draft[field.name];
    const many = "many" in field.type && field.type.many && typeof held === "object";
    put(field.name, many ? [...held.filter((one) => one.id !== made.id), made] : [made]);
    setAdding(null);
  };
  const addTo = async (field: Adding["field"], add: Adding["add"], words: string) => {
    const now = avalonPickAddNow(add, words);
    if (now !== null) {
      setBusy(true);
      const next = await host.act([now], []);
      setBusy(false);
      const made = next._tag === "done" ? avalonPickAdded(add, next, [now], m) : null;
      if (made !== null) {
        link({ field }, made);
        return requestAnimationFrame(() => focus(field.name));
      }
    }
    // Its own form says what stood in the way.
    setAdding({ field, add, can: avalonPickAddForm(add, words) });
  };
  const sharedNote =
    row && start["private"] === "yes" && draft["private"] === "no"
      ? m(AVALON_ENGINE_COPY.sharedHistoryNote)
      : null;
  return (
    <AvalonSettingsFormDialog
      title={can.label}
      description={
        can.adds !== undefined && row !== undefined
          ? [
              `${row.title}.`,
              avalonActSays(can, m),
              ...(can.final === true && props.idle !== true
                ? [m(AVALON_ENGINE_COPY.cantUndo)]
                : []),
            ].join(" ")
          : can.final !== true
            ? (props.description ?? row?.title ?? (parts.settled ? props.about?.title : undefined))
            : row === undefined
              ? m(AVALON_ENGINE_COPY.cantUndo)
              : [avalonActSays(can, m), gt`${row.title}. This can't be undone.`]
                  .filter((one) => one !== null)
                  .join(" ")
      }
      submitLabel={
        same === null ? avalonFormSave(can, m) : avalonSameChoices(same, sent, m).bothLabel
      }
      busy={busy}
      notReady={
        !host.online
          ? m(AVALON_ENGINE_PAGE_COPY.needsAConnection)
          : !host.may
            ? gt`You can't change this from this device.`
            : uploading
              ? m(AVALON_ENGINE_FILES.waits)
              : props.idle === true || stuck
                ? ""
                : null
      }
      problem={answer?._tag === "unsent" ? answer.say : null}
      typed={Object.keys(typed).length > 0}
      onSubmit={() => submit()}
      secondary={
        !rows || same !== null ? undefined : (
          <Button
            type="button"
            variant="outline"
            disabled={busy || uploading || stuck || !host.online || !host.may}
            onClick={() => submit(true)}
          >
            {m(AVALON_ENGINE_COPY.addAnother)}
          </Button>
        )
      }
      onClose={props.onClose}
      over={
        adding === null ? (
          <AvalonConfirm
            ask={dayAsk && { ...dayAsk, suggestsCancel: true }}
            settles
            onConfirm={() => {
              agreed.current = dayAsk?.key ?? null;
              submit(dayAsk?.more);
            }}
            onClose={() => setDayAsk(null)}
          />
        ) : (
          <EngineFormDialog
            can={adding.can}
            row={undefined}
            host={host}
            space={props.space}
            about={undefined}
            currency={host.currency}
            onChoose={(one) => link(adding, { id: one.id, text: one.title })}
            onDone={(done, commands) => {
              const made =
                done._tag === "done" ? avalonPickAdded(adding.add, done, commands, m) : null;
              if (made !== null) link(adding, made);
            }}
            onClose={() => setAdding(null)}
          />
        )
      }
    >
      {last === undefined ? null : (
        <div className="flex items-center justify-between gap-3">
          <p role="status" className="text-xs text-muted-foreground">
            {m(AVALON_ENGINE_COPY.addedSoFar(rounds.added.length))}
          </p>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || !host.online || !host.may}
            onClick={() => void undoLast(last)}
          >
            {gt`Undo`}
          </Button>
        </div>
      )}
      {empty === null ? null : (
        <Alert variant="warning">
          <AlertDescription>{empty}</AlertDescription>
        </Alert>
      )}
      <p ref={regionRef} aria-live="polite" className="sr-only" />
      <div ref={body} className="flex flex-col gap-3 empty:hidden">
        {shown.map((field, at) => (
          <EngineField
            key={`${field.name}:${rounds.round}`}
            {...(country !== null && amount === field.name
              ? { ask: <EngineCountryFirst country={country} /> }
              : {})}
            field={field}
            draft={draft[field.name]}
            problem={refusal?.field === field.name ? refusal.say : (problems[field.name] ?? null)}
            note={
              odd.has(field.name)
                ? avalonOddDaySays(odd.get(field.name)!, dayLook)
                : field.type._tag === "person"
                  ? unseen(field.name, m)
                  : (field.name === "private" && sharedNote) ||
                    avalonFormKept(can, start, draft, field.name, m)
            }
            mark={markOf(field)}
            // Until the country is chosen nobody knows what the amount is in.
            currency={
              country === null
                ? (avalonAmountCurrency(can, draft, field) ?? props.currency)
                : undefined
            }
            country={host.country}
            closed={host.closed}
            today={avalonEngineToday(host)}
            zone={host.zone}
            busy={busy}
            first={
              begun !== undefined
                ? field.name === begun.answer.field
                : can.id === "add" && begin !== undefined
                  ? field === begin
                  : at === 0
            }
            stray={engineFileStray(fileFields.indexOf(field), fileFields.length)}
            onUploading={onUploading}
            people={host.people}
            target={host.target}
            space={props.space}
            saves={host.saves}
            near={avalonPickNear(can.asks, draft, field.name)}
            onAdd={(add, words) => void addTo(field, add, words)}
            onChange={(next) => put(field.name, next)}
          />
        ))}
        {folded.length === 0 ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="self-start"
            disabled={busy}
            onClick={() => {
              const [next] = folded;
              if (next !== undefined) focus(next.name);
            }}
          >
            <PlusIcon />
            {m(AVALON_ENGINE_COPY.moreDetails)}
          </Button>
        )}
      </div>
      {refusal === null || named !== null ? null : (
        // Opening one from here would throw away the form underneath.
        <Refusal
          answer={refusal}
          said={shown.some((field) => field.name === refusal.field)}
          onOpen={onChoose === undefined ? open : undefined}
        />
      )}
      {same === null ? null : <LooksTheSame answer={same} onOpen={open} onChoose={onChoose} />}
    </AvalonSettingsFormDialog>
  );
}

/** Why it wasn't done, and the records that would let it through. */
export function Refusal(props: {
  readonly answer: AvalonRefusal;
  /** The field it is about already says why, so only what would let it through is left to say. */
  readonly said?: boolean;
  readonly onOpen: ((row: AvalonEngineRow) => void) | undefined;
}) {
  const m = useMessages();
  return (
    <div className="flex flex-col gap-3" data-engine-refusal>
      {props.said === true ? null : (
        <Alert variant="warning">
          <AlertDescription>{props.answer.say}</AlertDescription>
        </Alert>
      )}
      {props.answer.fix.length === 0 ? null : (
        <FixRows
          label={m(AVALON_ENGINE_PAGE_COPY.changeOneOfTheseFirst)}
          rows={props.answer.fix.map((one) => one.row)}
          onOpen={props.onOpen}
        />
      )}
    </div>
  );
}

function LooksTheSame(props: {
  readonly answer: Same;
  readonly onOpen: (row: AvalonEngineRow) => void;
  readonly onChoose: ((row: AvalonEngineRow) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex flex-col gap-3" data-engine-same>
      <Alert variant="info">
        <AlertDescription>
          {props.onChoose === undefined
            ? m(AVALON_ENGINE_PAGE_COPY.alikeOpen)
            : m(AVALON_ENGINE_PAGE_COPY.alikeChoose)}
        </AlertDescription>
      </Alert>
      <FixRows
        label={gt`Already here`}
        rows={props.answer.like}
        onOpen={props.onChoose ?? props.onOpen}
      />
    </div>
  );
}

function FixRows(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<AvalonEngineRow>;
  readonly onOpen: ((row: AvalonEngineRow) => void) | undefined;
}) {
  const { onOpen } = props;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{props.label}</h3>
      <SpaceSurface className="overflow-hidden">
        <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
          {props.rows.map((row) => (
            <li key={row.id}>
              {onOpen === undefined ? (
                <p className="px-4 py-3 text-sm font-medium wrap-anywhere">
                  <Named row={row} />
                </p>
              ) : (
                <button
                  type="button"
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 px-4 py-2 text-start text-sm font-medium",
                    SPACE_ROW_STATES,
                  )}
                  onClick={() => onOpen(row)}
                >
                  <span className="min-w-0 flex-1">
                    <Named row={row} />
                  </span>
                  <ChevronRightIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                  />
                </button>
              )}
            </li>
          ))}
        </ul>
      </SpaceSurface>
    </section>
  );
}

function Named({ row }: { readonly row: AvalonEngineRow }) {
  const beside = avalonRowBeside(row);
  return (
    <>
      <span className="line-clamp-2">{row.title}</span>
      {beside === "" ? null : (
        <span className="line-clamp-1 text-xs font-normal text-muted-foreground">{beside}</span>
      )}
    </>
  );
}
