import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { kinEngineToday } from "@t3tools/client-runtime/kin/engine/cells";
import { kinActSays, type KinEngineAnswer } from "@t3tools/client-runtime/kin/engine/act";
import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import { KIN_ENGINE_FILES } from "@t3tools/client-runtime/kin/engine/files";
import {
  kinFormAmount,
  kinFormCommand,
  kinFormMark,
  kinFormParts,
  kinFormSave,
  kinFormStart,
  kinRefusal,
  kinSameChoices,
  type KinEngineDraft,
  type KinRefusal,
} from "@t3tools/client-runtime/kin/engine/forms";
import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import {
  kinPickAdded,
  kinPickAddForm,
  kinPickAddNow,
  kinPickNear,
  kinRowBeside,
  type KinPickAdd,
} from "@t3tools/client-runtime/kin/engine/picks";
import type {
  KinEngineActResult,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineFormField,
  KinEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { KinSettingsFormDialog } from "../settings/KinSettingsControls";
import { useKinCountryFirst } from "../useKinCompany";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import { EngineCountryFirst } from "./EngineCountryFirst";
import { engineFileStray, useEngineUploading } from "./EngineFiles";
import { EngineField } from "./EngineForm";
import type { EngineHost } from "./engineHost";
import { useKinEngineTold, useKinEngineUnseen } from "./kinEngineHooks";

/** What an amount is counted in stands right after the first amount, not at the form's end. */
const besideAmount = (fields: KinEngineDoable["asks"]): KinEngineDoable["asks"] => {
  const currency = fields.find((one) => one.name === "currency" && one.type._tag === "choice");
  const rest = fields.filter((one) => one !== currency);
  const at = rest.findIndex((one) => one.type._tag === "money");
  return currency === undefined || at < 0 ? fields : rest.toSpliced(at + 1, 0, currency);
};

type Same = Extract<KinEngineActResult, { readonly _tag: "same" }>;
interface Adding {
  readonly field: KinEngineFormField;
  readonly add: KinPickAdd;
  readonly can: KinEngineDoable;
}

/** What one act asks for. A field that links to another record can add one, in a form over this one. */
export function EngineFormDialog(props: {
  readonly can: KinEngineDoable;
  readonly row: KinEngineRow | undefined;
  readonly host: EngineHost;
  readonly space: string;
  /** The record whose page this was opened from. */
  readonly about: KinEngineRow | undefined;
  readonly currency: string | undefined;
  /** Taking this step would change nothing now. */
  readonly idle?: boolean;
  /** Said under the title, when the act and its record don't say enough. */
  readonly description?: string | undefined;
  /** It was opened to choose a record, so one that is already here is chosen, not opened. */
  readonly onChoose?: ((row: KinEngineRow) => void) | undefined;
  readonly onDone: (answer: KinEngineAnswer, commands: ReadonlyArray<KinEngineCommand>) => void;
  readonly onClose: () => void;
}) {
  const { can, row, host, onChoose } = props;
  const gt = useGT();
  const m = useMessages();
  const start = kinFormStart(can, row);
  const [typed, setTyped] = useState<KinEngineDraft>({});
  const told = useKinEngineTold(host.target, can, { ...start, ...typed }, row);
  const draft = { ...start, ...told, ...typed };
  const parts = kinFormParts(can, start, props.about, draft);
  const isBlank = (field: KinEngineDoable["asks"][number]) => start[field.name] === "";
  // What still has to be said, else the first thing there is to type over.
  const begin =
    parts.first.find((field) => field.need && isBlank(field)) ??
    parts.first.find(
      (field, at) =>
        (at === 0 && isBlank(field)) || ["text", "number", "money"].includes(field.type._tag),
    );
  const [more, setMore] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<KinEngineAnswer | null>(null);
  const [sent, setSent] = useState<ReadonlyArray<KinEngineCommand>>([]);
  const [adding, setAdding] = useState<Adding | null>(null);
  const { uploading, onUploading } = useEngineUploading();
  const country = useKinCountryFirst(host.target);
  const amount = country === null ? null : kinFormAmount(can, draft);
  const body = useRef<HTMLDivElement>(null);
  /** Rows of an open record come one after another: the form stays for the next. */
  const again = useRef(false);
  const [count, setCount] = useState(0);
  const rows = can.id === "add" && onChoose === undefined && props.about !== undefined;
  const made = kinFormCommand(can, draft, row, { currency: props.currency, m });
  const unseen = useKinEngineUnseen(host.target, can, draft, row?.id);
  const problems = tried && !made.ok ? made.problems : {};
  const shown = besideAmount(more ? [...parts.first, ...parts.later] : parts.first);
  const markOf = kinFormMark(shown, m);
  const fileFields = shown.filter((one) => one.type._tag === "file");
  const refusal = answer?._tag === "refused" ? kinRefusal(answer, can, m, props.about?.id) : null;
  const same = answer?._tag === "same" ? answer : null;
  /** The field it is about says it, so nothing more has to. */
  const named = refusal !== null && refusal.fix.length === 0 ? refusal.field : null;
  /** Opens "More details" first when that is where the field waits. */
  const focus = (name: string) => {
    if (parts.later.some((field) => field.name === name)) setMore(true);
    requestAnimationFrame(() =>
      body.current
        ?.querySelector<HTMLElement>(`[data-engine-field="${CSS.escape(name)}"]`)
        ?.querySelector<HTMLElement>("input, textarea, button")
        ?.focus(),
    );
  };
  const send = async (commands: ReadonlyArray<KinEngineCommand>) => {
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
      setCount((held) => held + 1);
      setTyped({});
      setTried(false);
      setAnswer(null);
      return requestAnimationFrame(() => focus(begin?.name ?? can.asks[0]?.name ?? ""));
    }
    setAnswer(next);
    const field = next._tag === "refused" ? kinRefusal(next, can, m).field : null;
    // The control was off while it was sent; it takes the keyboard once it is back.
    if (field !== null) requestAnimationFrame(() => focus(field));
  };
  const submit = (more = false) => {
    // Saving what looks the same is still the save that was asked for.
    if (same === null) again.current = more;
    setTried(true);
    if (!made.ok) {
      const wrong = can.asks.find((field) => made.problems[field.name] !== undefined);
      if (wrong !== undefined) focus(wrong.name);
      return;
    }
    if (made.command === null) return props.onClose();
    void send(same === null ? [made.command] : kinSameChoices(same, sent, m).both);
  };
  const amountCurrency = (field: KinEngineDoable["asks"][number]) => {
    const start = field.start ?? null;
    if (start !== null && typeof start === "object" && start._tag === "money")
      return start.amounts[0]?.currency ?? props.currency;
    return typeof draft.currency === "string" && draft.currency !== ""
      ? draft.currency
      : props.currency;
  };
  const open = (to: KinEngineRow) => {
    props.onClose();
    host.open(to);
  };
  const put = (name: string, next: KinEngineDraft[string]) => {
    setTyped((held) => ({ ...held, [name]: next }));
    if (answer !== null) setAnswer(null);
  };
  const link = ({ field }: Pick<Adding, "field">, made: KinCellPart) => {
    const held = draft[field.name];
    const many = "many" in field.type && field.type.many && typeof held === "object";
    put(field.name, many ? [...held.filter((one) => one.id !== made.id), made] : [made]);
    setAdding(null);
  };
  const addTo = async (field: Adding["field"], add: Adding["add"], words: string) => {
    const now = kinPickAddNow(add, words);
    if (now !== null) {
      setBusy(true);
      const next = await host.act([now], []);
      setBusy(false);
      const made = next._tag === "done" ? kinPickAdded(add, next, [now], m) : null;
      if (made !== null) {
        link({ field }, made);
        return requestAnimationFrame(() => focus(field.name));
      }
    }
    // Its own form says what stood in the way.
    setAdding({ field, add, can: kinPickAddForm(add, words) });
  };
  return (
    <KinSettingsFormDialog
      title={can.label}
      description={
        can.adds !== undefined && row !== undefined
          ? [
              `${row.title}.`,
              kinActSays(can, m),
              ...(can.final === true && props.idle !== true ? [gt`This can't be undone.`] : []),
            ].join(" ")
          : can.final !== true
            ? (props.description ?? row?.title ?? (parts.settled ? props.about?.title : undefined))
            : row === undefined
              ? gt`This can't be undone.`
              : gt`${row.title}. This can't be undone.`
      }
      submitLabel={same === null ? kinFormSave(can, m) : kinSameChoices(same, sent, m).bothLabel}
      busy={busy}
      notReady={
        !host.online
          ? m(KIN_ENGINE_PAGE_COPY.needsAConnection)
          : !host.may
            ? gt`You can't change this from this device.`
            : uploading
              ? m(KIN_ENGINE_FILES.waits)
              : props.idle === true || amount !== null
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
            disabled={busy || uploading || !host.online || !host.may}
            onClick={() => submit(true)}
          >
            {m(KIN_ENGINE_COPY.addAnother)}
          </Button>
        )
      }
      onClose={props.onClose}
      over={
        adding === null ? null : (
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
                done._tag === "done" ? kinPickAdded(adding.add, done, commands, m) : null;
              if (made !== null) link(adding, made);
            }}
            onClose={() => setAdding(null)}
          />
        )
      }
    >
      {count === 0 ? null : (
        <p role="status" className="text-xs text-muted-foreground">{gt`Added so far: ${count}`}</p>
      )}
      <div ref={body} className="flex flex-col gap-3 empty:hidden">
        {shown.map((field, at) => (
          <EngineField
            key={field.name}
            {...(country !== null && amount === field.name
              ? { ask: <EngineCountryFirst country={country} /> }
              : {})}
            field={field}
            draft={draft[field.name]}
            problem={refusal?.field === field.name ? refusal.say : (problems[field.name] ?? null)}
            note={field.type._tag === "person" ? unseen(field.name, m) : null}
            mark={markOf(field)}
            // Until the country is chosen nobody knows what the amount is in.
            currency={country === null ? amountCurrency(field) : undefined}
            country={host.country}
            today={kinEngineToday(host)}
            busy={busy}
            first={can.id === "add" && begin !== undefined ? field === begin : at === 0}
            stray={engineFileStray(fileFields.indexOf(field), fileFields.length)}
            onUploading={onUploading}
            people={host.people}
            target={host.target}
            space={props.space}
            saves={host.saves}
            near={kinPickNear(can.asks, draft, field.name)}
            onAdd={(add, words) => void addTo(field, add, words)}
            onChange={(next) => put(field.name, next)}
          />
        ))}
        {more || parts.later.length === 0 ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="self-start"
            disabled={busy}
            onClick={() => {
              const [next] = parts.later;
              if (next !== undefined) focus(next.name);
            }}
          >
            <PlusIcon />
            {m(KIN_ENGINE_COPY.moreDetails)}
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
    </KinSettingsFormDialog>
  );
}

/** Why it wasn't done, and the records that would let it through. */
export function Refusal(props: {
  readonly answer: KinRefusal;
  /** The field it is about already says why, so only what would let it through is left to say. */
  readonly said?: boolean;
  readonly onOpen: ((row: KinEngineRow) => void) | undefined;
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
          label={m(KIN_ENGINE_PAGE_COPY.changeOneOfTheseFirst)}
          rows={props.answer.fix.map((one) => one.row)}
          onOpen={props.onOpen}
        />
      )}
    </div>
  );
}

function LooksTheSame(props: {
  readonly answer: Same;
  readonly onOpen: (row: KinEngineRow) => void;
  readonly onChoose: ((row: KinEngineRow) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex flex-col gap-3" data-engine-same>
      <Alert variant="info">
        <AlertDescription>
          {props.onChoose === undefined
            ? m(KIN_ENGINE_PAGE_COPY.alikeOpen)
            : m(KIN_ENGINE_PAGE_COPY.alikeChoose)}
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
  readonly rows: ReadonlyArray<KinEngineRow>;
  readonly onOpen: ((row: KinEngineRow) => void) | undefined;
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

function Named({ row }: { readonly row: KinEngineRow }) {
  const beside = kinRowBeside(row);
  return (
    <>
      <span className="line-clamp-2">{row.title}</span>
      {beside === "" ? null : (
        <span className="line-clamp-1 text-xs font-normal text-muted-foreground">{beside}</span>
      )}
    </>
  );
}
