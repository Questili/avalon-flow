import {
  AVALON_CURRENCY_CODES,
  type AvalonEngineCard,
  type AvalonEngineFeed,
  type AvalonEngineFeedPart,
  type AvalonEngineFeedPlan,
  type AvalonEngineFeedRead,
  type AvalonEngineFeedSample,
  type AvalonEngineFeedTry,
  type AvalonEngineTransferField,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import type { useAvalonEngineFeeds } from "./avalonEngineGovernHooks";

export type MailActs = Omit<ReturnType<typeof useAvalonEngineFeeds>, "feeds" | "refresh">;
type Field = AvalonEngineTransferField;
type How = "none" | AvalonEngineFeedRead["_tag"];

const PARTS = ["text", "subject", "sender", "address", "received"] as const;
const CURRENCIES = [...AVALON_CURRENCY_CODES];
/** Same as the contract takes. */
const MOST_WORDS = 20;

/** Only what is filled in: a half-written line reads nothing. */
const finished = (read: AvalonEngineFeedRead): AvalonEngineFeedRead | null => {
  if (read._tag === "always") {
    const value = read.value.trim();
    return value === "" ? null : { _tag: "always", value };
  }
  if (read._tag === "words") {
    const pick = read.pick.flatMap(({ has, means }) =>
      has.trim() === "" || means.trim() === "" ? [] : [{ has: has.trim(), means: means.trim() }],
    );
    return pick.length === 0 ? null : { ...read, pick };
  }
  const after = read.after?.trim();
  const before = read.before?.trim();
  return {
    _tag: "from",
    part: read.part,
    ...(after ? { after } : {}),
    ...(before ? { before } : {}),
  };
};

/**
 * How mail from one sender is read into a record. The owner tries it on that sender's newest mail
 * and turns on exactly what was tried; any change after that has to be tried again.
 */
export function EngineMailPlan(props: {
  readonly space: AvalonEngineCard;
  readonly feed: AvalonEngineFeed | null;
  readonly senders: ReadonlyArray<string>;
  readonly online: boolean;
  readonly acts: MailActs;
  readonly onDone: () => void;
}) {
  const { space, feed, acts } = props;
  const gt = useGT();
  const id = useId();
  const start = feed?.plan;
  const [address, setAddress] = useState(start?.address ?? "");
  const [subject, setSubject] = useState(start?.subject ?? "");
  const [kind, setKind] = useState(start?.kind ?? space.kinds[0]?.kind ?? "");
  const [reads, setReads] = useState<Readonly<Record<string, AvalonEngineFeedRead>>>(
    Object.fromEntries((start?.fields ?? []).map(({ field, read }) => [field, read])),
  );
  const [currency, setCurrency] = useState(start?.currency);
  const [decimalMark, setDecimalMark] = useState(start?.decimalMark);
  const [dateFormat, setDateFormat] = useState(start?.dateFormat);
  const [tried, setTried] = useState<{
    readonly plan: string;
    readonly kind: string;
    readonly result: AvalonEngineFeedTry;
  } | null>(null);
  const [asking, setAsking] = useState(false);

  const plan: AvalonEngineFeedPlan = {
    space: space.space,
    kind,
    address: address.trim(),
    ...(subject.trim() === "" ? {} : { subject: subject.trim() }),
    fields: Object.entries(reads).flatMap(([field, one]) => {
      const read = finished(one);
      return read === null ? [] : [{ field, read }];
    }),
    ...(currency === undefined ? {} : { currency }),
    ...(decimalMark === undefined ? {} : { decimalMark }),
    ...(dateFormat === undefined ? {} : { dateFormat }),
  };
  const written = JSON.stringify(plan);
  const shown = tried?.kind === kind ? tried.result : null;
  const current = tried?.plan === written;
  const blocked = acts.busy || !props.online || !acts.may;
  const fields = shown?.fields ?? [];
  const one = space.kinds.find((each) => each.kind === kind)?.one ?? kind;
  const uses = (type: Field["kind"]) =>
    fields.some((field) => field.kind === type && reads[field.name] !== undefined);
  const gone = plan.fields.filter(
    ({ field }) => shown !== null && !fields.some((known) => known.name === field),
  );
  const ready = current && shown !== null && plan.fields.length > 0 && shown.problems.length === 0;

  const look = async () => {
    const result = await acts.tryOut(plan);
    if (result !== null) setTried({ plan: written, kind, result });
  };
  const read = (field: string, next: AvalonEngineFeedRead | null) =>
    setReads((was) => {
      const { [field]: _old, ...rest } = was;
      return next === null ? rest : { ...rest, [field]: next };
    });
  const keep = async (on: boolean) => {
    const saved = await acts.save(plan, feed?.feedId);
    if (saved === null || shown === null) return;
    if (on) {
      const turned = await acts.turn({ feedId: saved.feedId, to: "on", mark: shown.mark });
      if (turned === null) return;
    }
    props.onDone();
  };

  return (
    <div className="flex flex-col gap-5" data-engine-mail-plan>
      <Button size="sm" variant="ghost" className="self-start" onClick={props.onDone}>
        <ArrowLeftIcon />
        {gt`All senders`}
      </Button>

      <SpaceSurface className="flex flex-col gap-4 p-4">
        <SpaceHeading title={gt`Which mail`} />
        <Labelled id={`${id}-address`} label={gt`Sender's address`}>
          <Input
            id={`${id}-address`}
            type="email"
            autoComplete="off"
            list={`${id}-senders`}
            maxLength={254}
            value={address}
            disabled={feed !== null}
            onChange={(event) => setAddress(event.target.value)}
          />
          <datalist id={`${id}-senders`}>
            {props.senders.map((sender) => (
              <option key={sender} value={sender} />
            ))}
          </datalist>
        </Labelled>
        <Labelled
          id={`${id}-subject`}
          label={gt`Only when the subject has`}
          hint={gt`Leave it empty to take every mail from this sender.`}
        >
          <Input
            id={`${id}-subject`}
            maxLength={120}
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </Labelled>
        <Labelled id={`${id}-kind`} label={gt`Each one becomes`}>
          <Select
            value={kind}
            onValueChange={(next) => {
              if (typeof next !== "string" || next === kind) return;
              setKind(next);
              setReads({});
            }}
          >
            <SelectTrigger id={`${id}-kind`} size="sm">
              <SelectValue>{one}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {space.kinds.map((each) => (
                <SelectItem key={each.kind} value={each.kind}>
                  {each.one}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Labelled>
        {shown === null ? (
          <Button
            size="sm"
            className="self-start"
            disabled={blocked || plan.address === "" || kind === ""}
            aria-busy={acts.busy}
            onClick={() => void look()}
          >
            {acts.busy ? <Spinner /> : null}
            {gt`Show its mail`}
          </Button>
        ) : null}
      </SpaceSurface>

      {shown === null ? null : (
        <>
          <SpaceSurface className="flex flex-col gap-3 p-4">
            <SpaceHeading title={gt`Where each field comes from`} />
            <ul className="flex flex-col divide-y divide-border/70">
              {fields.map((field) => (
                <FieldRead
                  key={field.name}
                  field={field}
                  read={reads[field.name] ?? null}
                  onRead={(next) => read(field.name, next)}
                />
              ))}
              {gone.map(({ field }) => (
                <li key={field} className="flex items-center gap-2 py-3">
                  <span className="min-w-0 flex-1 text-sm text-foreground wrap-anywhere">
                    {gt`“${{ field }}” is no longer in this Space.`}
                  </span>
                  <Button size="xs" variant="outline" onClick={() => read(field, null)}>
                    {gt`Remove it`}
                  </Button>
                </li>
              ))}
            </ul>
            {uses("money") ? (
              <Labelled id={`${id}-currency`} label={gt`Currency of amounts written without one`}>
                <Select
                  value={currency ?? ""}
                  onValueChange={(next) => {
                    if (typeof next === "string" && next !== "") setCurrency(next);
                  }}
                >
                  <SelectTrigger id={`${id}-currency`} size="sm">
                    <SelectValue>{currency ?? gt`Pick currency`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {CURRENCIES.map((code) => (
                      <SelectItem key={code} value={code}>
                        {code}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Labelled>
            ) : null}
            {uses("money") || uses("number") ? (
              <ToggleGroup
                variant="segmented"
                aria-label={gt`Decimal mark`}
                value={decimalMark === undefined ? [] : [decimalMark]}
                onValueChange={(values) =>
                  setDecimalMark(values[0] === "." || values[0] === "," ? values[0] : undefined)
                }
              >
                <Toggle value=".">{gt`Dot (1,234.50)`}</Toggle>
                <Toggle value=",">{gt`Comma (1.234,50)`}</Toggle>
              </ToggleGroup>
            ) : null}
            {uses("date") || uses("datetime") ? (
              <ToggleGroup
                variant="segmented"
                aria-label={gt`Date format`}
                value={dateFormat === undefined ? [] : [dateFormat]}
                onValueChange={(values) =>
                  setDateFormat(values[0] === "dmy" || values[0] === "mdy" ? values[0] : undefined)
                }
              >
                <Toggle value="dmy">{gt`Day first (DD/MM)`}</Toggle>
                <Toggle value="mdy">{gt`Month first (MM/DD)`}</Toggle>
              </ToggleGroup>
            ) : null}
            <Button
              size="sm"
              variant={current ? "outline" : "default"}
              className="self-start"
              disabled={blocked || plan.fields.length === 0}
              aria-busy={acts.busy}
              onClick={() => void look()}
            >
              {acts.busy ? <Spinner /> : null}
              {gt`Try it on its mail`}
            </Button>
          </SpaceSurface>

          <section className="flex flex-col gap-2" data-engine-mail-tried={current}>
            <SpaceHeading title={gt`Its newest mail, as read`} />
            {current || plan.fields.length === 0 ? null : (
              <p className="text-sm text-muted-foreground">
                {gt`You changed something. Try it again to see how it reads now.`}
              </p>
            )}
            {current && plan.fields.length > 0
              ? shown.problems.map((problem) => <Problem key={problem.say} say={problem.say} />)
              : null}
            {shown.samples.length === 0 ? (
              <SpaceNote>
                {gt`No mail from this sender is in the company's mailboxes yet, so there is nothing to try this on.`}
              </SpaceNote>
            ) : (
              shown.samples.map((sample, at) => (
                <Sample
                  // oxlint-disable-next-line react/no-array-index-key -- two mails can be word for word the same.
                  key={at}
                  sample={sample}
                  fields={fields}
                  read={current && plan.fields.length > 0}
                />
              ))
            )}
          </section>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={blocked || !ready} onClick={() => setAsking(true)}>
                {gt({ context: "button, starts making records from mail" })`Turn on`}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={blocked || !ready}
                onClick={() => void keep(false)}
              >
                {gt`Save for later`}
              </Button>
            </div>
            {ready ? null : (
              <p className="text-xs text-muted-foreground">
                {gt`Try it first. Only what you tried can be turned on.`}
              </p>
            )}
          </div>
        </>
      )}
      {acts.problem === null ? null : <Problem say={acts.problem} />}
      <AvalonConfirm
        ask={
          asking
            ? {
                title: gt`Turn on mail from ${{ address: plan.address }}?`,
                detail:
                  shown?.samples.length === 0
                    ? gt`You haven't seen this work on real mail yet. Each new mail becomes a record on its own, with your rights. One that doesn't read cleanly waits for you.`
                    : gt`Each new mail becomes a record on its own, with your rights. One that doesn't read cleanly, or looks like a record already there, waits for you.`,
                action: gt({ context: "button, starts making records from mail" })`Turn on`,
              }
            : null
        }
        onConfirm={() => void keep(true)}
        onClose={() => setAsking(false)}
      />
    </div>
  );
}

function Labelled(props: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-xs font-medium text-muted-foreground">
        {props.label}
      </label>
      {props.children}
      {props.hint === undefined ? null : (
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      )}
    </div>
  );
}

function Problem(props: { readonly say: string }) {
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertDescription className="wrap-anywhere">{props.say}</AlertDescription>
    </Alert>
  );
}

/** One field: left empty, always the same, a part of the mail, or a value picked by its words. */
function FieldRead(props: {
  readonly field: Field;
  readonly read: AvalonEngineFeedRead | null;
  readonly onRead: (read: AvalonEngineFeedRead | null) => void;
}) {
  const { field, read, onRead } = props;
  const gt = useGT();
  const { label } = field;
  const how: How = read?._tag ?? "none";
  const hows: Record<How, string> = {
    none: gt`Leave empty`,
    from: gt`Read from the mail`,
    words: gt`Choose by words in the mail`,
    always: gt`Always the same`,
  };
  const parts: Record<AvalonEngineFeedPart, string> = {
    text: gt`Text of the mail`,
    subject: gt({ context: "part of a mail" })`Subject`,
    sender: gt`Sender's name`,
    address: gt`Sender's address`,
    received: gt`Date it came`,
  };
  const part = (now: AvalonEngineFeedPart, set: (next: AvalonEngineFeedPart) => void) => (
    <Select
      value={now}
      onValueChange={(next) => {
        const found = PARTS.find((one) => one === next);
        if (found !== undefined) set(found);
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Part of the mail for ${{ label }}`}>
        <SelectValue>{parts[now]}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {PARTS.map((one) => (
          <SelectItem key={one} value={one}>
            {parts[one]}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  return (
    <li className="flex flex-col gap-2 py-3" data-engine-mail-field={field.name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">
          {field.need && !field.hasStart ? gt`${{ label }} (needed)` : label}
        </span>
        <Select
          value={how}
          onValueChange={(next) => {
            if (next === "none") onRead(null);
            else if (next === "always") onRead({ _tag: "always", value: "" });
            else if (next === "from") onRead({ _tag: "from", part: "text" });
            else if (next === "words")
              onRead({ _tag: "words", part: "text", pick: [{ has: "", means: "" }] });
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full sm:w-56"
            aria-label={gt`How to fill ${{ label }}`}
          >
            <SelectValue>{hows[how]}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {(["none", "from", "words", "always"] as const).map((one) => (
              <SelectItem key={one} value={one}>
                {hows[one]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {read === null ? null : read._tag === "always" ? (
        <Meaning
          field={field}
          name={gt`Value of ${{ label }}`}
          value={read.value}
          onValue={(value) => onRead({ _tag: "always", value })}
        />
      ) : read._tag === "from" ? (
        <div className="flex flex-col gap-2">
          {part(read.part, (next) => onRead({ ...read, part: next }))}
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              size="sm"
              maxLength={120}
              aria-label={gt`Words before ${{ label }}`}
              placeholder={gt`Comes after, such as “Total:”`}
              value={read.after ?? ""}
              onChange={(event) => onRead({ ...read, after: event.target.value })}
            />
            <Input
              size="sm"
              maxLength={120}
              aria-label={gt`Words after ${{ label }}`}
              placeholder={gt`Ends before, such as “on”`}
              value={read.before ?? ""}
              onChange={(event) => onRead({ ...read, before: event.target.value })}
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {part(read.part, (next) => onRead({ ...read, part: next }))}
          <ul className="flex flex-col gap-2">
            {read.pick.map((pick, at) => {
              const put = (next: { readonly has: string; readonly means: string }) =>
                onRead({
                  ...read,
                  pick: read.pick.map((old, place) => (place === at ? next : old)),
                });
              return (
                // oxlint-disable-next-line react/no-array-index-key -- a line is its place until it is written.
                <li key={at} className="flex items-center gap-2">
                  <Input
                    size="sm"
                    maxLength={120}
                    aria-label={gt`Words to look for in line ${{ line: at + 1 }}`}
                    placeholder={gt`When it says`}
                    value={pick.has}
                    onChange={(event) => put({ ...pick, has: event.target.value })}
                  />
                  <Meaning
                    field={field}
                    name={gt`${{ label }} for line ${{ line: at + 1 }}`}
                    value={pick.means}
                    onValue={(means) => put({ ...pick, means })}
                  />
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    disabled={read.pick.length === 1}
                    aria-label={gt`Remove line ${{ line: at + 1 }}`}
                    onClick={() =>
                      onRead({ ...read, pick: read.pick.filter((_, place) => place !== at) })
                    }
                  >
                    <XIcon />
                  </Button>
                </li>
              );
            })}
          </ul>
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            disabled={read.pick.length >= MOST_WORDS}
            onClick={() => onRead({ ...read, pick: [...read.pick, { has: "", means: "" }] })}
          >
            <PlusIcon />
            {gt`Add words`}
          </Button>
        </div>
      )}
    </li>
  );
}

/** A value written by hand, or picked when the field only takes some. */
function Meaning(props: {
  readonly field: Field;
  readonly name: string;
  readonly value: string;
  readonly onValue: (value: string) => void;
}) {
  const gt = useGT();
  const { choices } = props.field;
  if (choices === undefined)
    return (
      <Input
        size="sm"
        maxLength={400}
        aria-label={props.name}
        placeholder={gt`Then write`}
        value={props.value}
        onChange={(event) => props.onValue(event.target.value)}
      />
    );
  return (
    <Select
      value={props.value}
      onValueChange={(next) => {
        if (typeof next === "string") props.onValue(next);
      }}
    >
      <SelectTrigger size="sm" aria-label={props.name}>
        <SelectValue>{props.value === "" ? gt`Pick one` : props.value}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {choices.map((choice) => (
          <SelectItem key={choice.id} value={choice.label}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** One real mail beside what it would become, or why it would wait. */
function Sample(props: {
  readonly sample: AvalonEngineFeedSample;
  readonly fields: ReadonlyArray<Field>;
  readonly read: boolean;
}) {
  const { sample, fields } = props;
  const gt = useGT();
  const filled = fields.filter((field) => (sample.values[field.name] ?? "") !== "");
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-mail-sample>
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground wrap-anywhere">
          {sample.subject || gt`(no subject)`}
        </span>
        <span className="text-xs text-muted-foreground">{sample.received}</span>
      </div>
      {props.read ? (
        <>
          {filled.length === 0 ? null : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {filled.map((field) => (
                <div key={field.name} className="contents">
                  <dt className="text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0 text-foreground wrap-anywhere">
                    {sample.values[field.name]}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {sample.problems.map((problem) => (
            <Problem
              key={`${problem.field ?? ""}:${problem.say}`}
              say={problem.label === undefined ? problem.say : `${problem.label}: ${problem.say}`}
            />
          ))}
          {sample.same.map((record) => (
            <Problem
              key={record.id}
              say={gt`It looks like “${{ title: record.title }}”, which is already there. It would wait for you.`}
            />
          ))}
        </>
      ) : null}
      <details open={!props.read}>
        <summary className="cursor-pointer text-xs text-muted-foreground">{gt`The mail`}</summary>
        <p className="mt-2 max-h-64 overflow-y-auto text-xs whitespace-pre-wrap text-foreground wrap-anywhere">
          {sample.text}
        </p>
      </details>
    </SpaceSurface>
  );
}
