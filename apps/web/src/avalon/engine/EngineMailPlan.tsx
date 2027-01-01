import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  AVALON_MAIL_CURRENCIES,
  AVALON_MAIL_HOWS,
  AVALON_MAIL_PARTS,
  AVALON_MAIL_WORDS_MOST,
  avalonMailReadOf,
  avalonMailSinceDay,
  useAvalonMailPlan,
  type AvalonMailActs,
  type AvalonMailField,
  type AvalonMailHow,
  type AvalonMailRead,
  avalonMailCame,
} from "@t3tools/client-runtime/avalon/engine/mailPlan";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedPart,
  AvalonEngineFeedSample,
} from "@t3tools/contracts/avalonEngineFeeds";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowLeftIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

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
import { Switch } from "../../components/ui/switch";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { AvalonConfirm } from "../AvalonConfirm";
import { useAvalonFormDiscard } from "../AvalonFormDiscard";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import { EngineMailSince } from "./EngineReadOlder";

/**
 * How mail from one sender is read into a record. The owner tries it on that sender's newest mail
 * and turns on exactly what was tried; any change after that has to be tried again.
 */
export function EngineMailPlan(props: {
  readonly space: AvalonEngineCard;
  readonly feed: AvalonEngineFeed | null;
  readonly senders: ReadonlyArray<string>;
  readonly online: boolean;
  readonly acts: AvalonMailActs;
  readonly onDone: () => void;
  readonly onTyped?: ((typed: boolean) => void) | undefined;
}) {
  const { space, feed, acts } = props;
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const finish = () => {
    props.onTyped?.(false);
    props.onDone();
  };
  const mail = useAvalonMailPlan({ ...space, feed, acts, onDone: finish });
  const unsaved = mail.typed && !acts.busy;
  const reportTyped = useEffectEvent((next: boolean) => props.onTyped?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the enclosing sheet whether closing would lose unsaved mail-plan edits
  useEffect(() => {
    reportTyped(unsaved);
    return () => reportTyped(false);
  }, [unsaved]);
  const discard = useAvalonFormDiscard(mail.typed, finish, { saving: acts.busy });
  const { plan, address, subject, kind, reads, written, shown, current, fields, gone, ready } =
    mail;
  const [asking, setAsking] = useState(false);
  /** The day older mail is read from, or null for only what comes from now on. */
  const [since, setSince] = useState<string | null>(null);
  const [opened] = useState(() => Date.now());
  const blocked = acts.busy || !props.online || !acts.may;
  const one = space.kinds.find((each) => each.kind === kind)?.one ?? kind;

  return (
    <div className="flex flex-col gap-5" data-engine-mail-plan>
      <Button size="sm" variant="ghost" className="self-start" onClick={discard.close}>
        <ArrowLeftIcon />
        {gt`All senders`}
      </Button>

      {mail.own && feed === null ? (
        <p className="text-sm text-muted-foreground">{m(AVALON_ENGINE_MAIL_COPY.ownSenderIntro)}</p>
      ) : null}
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
            onChange={(event) => mail.setAddress(event.target.value)}
          />
          <datalist id={`${id}-senders`}>
            {props.senders.map((sender) => (
              <option key={sender} value={sender} />
            ))}
          </datalist>
        </Labelled>
        <Labelled
          id={`${id}-subject`}
          label={m(AVALON_ENGINE_MAIL_COPY.onlyWhenTheSubjectHas)}
          hint={m(AVALON_ENGINE_MAIL_COPY.takesEveryMail)}
        >
          <Input
            id={`${id}-subject`}
            maxLength={120}
            value={subject}
            onChange={(event) => mail.setSubject(event.target.value)}
          />
        </Labelled>
        {mail.own ? null : (
          <Labelled id={`${id}-kind`} label={m(AVALON_ENGINE_MAIL_COPY.eachOneBecomes)}>
            <Select
              value={kind}
              onValueChange={(next) => {
                if (typeof next === "string") mail.setKind(next);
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
        )}
        {shown === null ? (
          <Button
            size="sm"
            className="self-start"
            disabled={blocked || plan.address === "" || kind === ""}
            aria-busy={acts.busy}
            onClick={() => void mail.look()}
          >
            {acts.busy ? <Spinner /> : null}
            {m(AVALON_ENGINE_MAIL_COPY.showItsMail)}
          </Button>
        ) : null}
      </SpaceSurface>

      {shown === null ? null : (
        <>
          {mail.own && current && !mail.asks.currency ? null : (
            <SpaceSurface className="flex flex-col gap-3 p-4">
              {mail.own ? null : (
                <>
                  <SpaceHeading title={m(AVALON_ENGINE_MAIL_COPY.whereEachFieldComesFrom)} />
                  <ul className="flex flex-col divide-y divide-border/70">
                    {fields.map((field) => (
                      <FieldRead
                        key={field.name}
                        field={field}
                        read={reads[field.name] ?? null}
                        onRead={(next) => mail.read(field.name, next)}
                      />
                    ))}
                    {gone.map((field) => (
                      <li key={field} className="flex items-center gap-2 py-3">
                        <span className="min-w-0 flex-1 text-sm text-foreground wrap-anywhere">
                          {gt`“${{ field }}” is no longer in this Space.`}
                        </span>
                        <Button size="xs" variant="outline" onClick={() => mail.read(field, null)}>
                          {gt`Remove it`}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {mail.asks.currency ? (
                <Labelled
                  id={`${id}-currency`}
                  label={m(AVALON_ENGINE_MAIL_COPY.currencyWhenUnsaid)}
                >
                  <Select
                    value={written.currency ?? ""}
                    onValueChange={(next) => {
                      if (typeof next === "string" && next !== "")
                        mail.setWritten({ currency: next });
                    }}
                  >
                    <SelectTrigger id={`${id}-currency`} size="sm">
                      <SelectValue>{written.currency ?? gt`Pick currency`}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {AVALON_MAIL_CURRENCIES.map((code) => (
                        <SelectItem key={code} value={code}>
                          {code}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Labelled>
              ) : null}
              {mail.asks.decimalMark ? (
                <ToggleGroup
                  variant="segmented"
                  aria-label={gt`Decimal mark`}
                  value={written.decimalMark === undefined ? [] : [written.decimalMark]}
                  onValueChange={(values) =>
                    mail.setWritten({
                      decimalMark: values[0] === "." || values[0] === "," ? values[0] : undefined,
                    })
                  }
                >
                  <Toggle value=".">{gt`Dot (1,234.50)`}</Toggle>
                  <Toggle value=",">{gt`Comma (1.234,50)`}</Toggle>
                </ToggleGroup>
              ) : null}
              {mail.asks.dateFormat ? (
                <ToggleGroup
                  variant="segmented"
                  aria-label={gt`Date format`}
                  value={written.dateFormat === undefined ? [] : [written.dateFormat]}
                  onValueChange={(values) =>
                    mail.setWritten({
                      dateFormat:
                        values[0] === "dmy" || values[0] === "mdy" ? values[0] : undefined,
                    })
                  }
                >
                  <Toggle value="dmy">{m(AVALON_ENGINE_MAIL_COPY.dayFirst)}</Toggle>
                  <Toggle value="mdy">{m(AVALON_ENGINE_MAIL_COPY.monthFirst)}</Toggle>
                </ToggleGroup>
              ) : null}
              <Button
                size="sm"
                variant={current ? "outline" : "default"}
                className="self-start"
                disabled={blocked || !mail.reading}
                aria-busy={acts.busy}
                onClick={() => void mail.look()}
              >
                {acts.busy ? <Spinner /> : null}
                {m(AVALON_ENGINE_MAIL_COPY.tryItOnItsMail)}
              </Button>
            </SpaceSurface>
          )}

          <section className="flex flex-col gap-2" data-engine-mail-tried={current}>
            <SpaceHeading title={m(AVALON_ENGINE_MAIL_COPY.newestAsRead)} />
            {current || !mail.reading ? null : (
              <p className="text-sm text-muted-foreground">
                {m(AVALON_ENGINE_MAIL_COPY.changedTryAgain)}
              </p>
            )}
            {current && mail.reading
              ? shown.problems.map((problem) => <Problem key={problem.say} say={problem.say} />)
              : null}
            {shown.samples.length === 0 ? (
              <SpaceNote>
                {m(
                  mail.own
                    ? AVALON_ENGINE_MAIL_COPY.ownNoMailToTry
                    : AVALON_ENGINE_MAIL_COPY.noMailToTry,
                )}
              </SpaceNote>
            ) : (
              shown.samples.map((sample, at) => (
                <Sample
                  // oxlint-disable-next-line react/no-array-index-key -- two mails can be word for word the same.
                  key={at}
                  sample={sample}
                  fields={fields}
                  read={current && mail.reading}
                />
              ))
            )}
          </section>

          <div className="flex flex-col gap-2">
            {mail.offersOlder ? (
              <>
                <label className="flex items-center justify-between gap-3 pb-1 text-sm text-foreground">
                  <span className="flex min-w-0 flex-col">
                    {m(AVALON_ENGINE_MAIL_COPY.alsoOlder)}
                    <span className="text-xs text-muted-foreground">
                      {m(AVALON_ENGINE_MAIL_COPY.alsoOlderHint)}
                    </span>
                  </span>
                  <Switch
                    checked={since !== null}
                    disabled={blocked}
                    onCheckedChange={(on) => setSince(on ? avalonMailSinceDay(opened) : null)}
                  />
                </label>
                {since === null ? null : (
                  <EngineMailSince day={since} now={opened} disabled={blocked} onDay={setSince} />
                )}
              </>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={blocked || !ready || since === ""}
                onClick={() => setAsking(true)}
              >
                {gt({ context: "button, starts making records from mail" })`Turn on`}
              </Button>
              {mail.own ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={blocked || !ready}
                  onClick={() => void mail.keep(false)}
                >
                  {m(AVALON_ENGINE_MAIL_COPY.saveForLater)}
                </Button>
              )}
            </div>
            {ready ? null : (
              <p className="text-xs text-muted-foreground">{m(AVALON_ENGINE_MAIL_COPY.tryFirst)}</p>
            )}
          </div>
        </>
      )}
      {acts.problem === null ? null : <Problem say={acts.problem} />}
      <AvalonConfirm
        ask={
          asking
            ? {
                title: m(AVALON_ENGINE_MAIL_COPY.turnOnMailFrom(plan.address)),
                detail: mail.own
                  ? m(AVALON_ENGINE_MAIL_COPY.ownTurnOn)
                  : shown?.samples.length === 0
                    ? m(AVALON_ENGINE_MAIL_COPY.turnOnUntried)
                    : m(AVALON_ENGINE_MAIL_COPY.turnOnTried),
                action: gt({ context: "button, starts making records from mail" })`Turn on`,
              }
            : null
        }
        onConfirm={() => void mail.keep(true, since ?? undefined)}
        onClose={() => setAsking(false)}
      />
      {discard.ask}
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

/** One field: read by meaning, a part of the mail, a value picked by its words, always the same, or empty. */
function FieldRead(props: {
  readonly field: AvalonMailField;
  readonly read: AvalonMailRead | null;
  readonly onRead: (read: AvalonMailRead | null) => void;
}) {
  const { field, read, onRead } = props;
  const gt = useGT();
  const m = useMessages();
  const { label } = field;
  const how: AvalonMailHow = read?._tag ?? "none";
  const hows: Record<AvalonMailHow, string> = {
    none: gt`Leave empty`,
    meaning: m(AVALON_ENGINE_MAIL_COPY.byMeaning),
    from: m(AVALON_ENGINE_MAIL_COPY.readFromTheMail),
    words: m(AVALON_ENGINE_MAIL_COPY.chooseByWords),
    always: m(AVALON_ENGINE_MAIL_COPY.alwaysTheSame),
  };
  const parts: Record<AvalonEngineFeedPart, string> = {
    text: m(AVALON_ENGINE_MAIL_COPY.textOfTheMail),
    subject: gt({ context: "part of a mail" })`Subject`,
    sender: gt`Sender's name`,
    address: gt`Sender's address`,
    received: m(AVALON_ENGINE_MAIL_COPY.dateItCame),
  };
  const part = (now: AvalonEngineFeedPart, set: (next: AvalonEngineFeedPart) => void) => (
    <Select
      value={now}
      onValueChange={(next) => {
        const found = AVALON_MAIL_PARTS.find((one) => one === next);
        if (found !== undefined) set(found);
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Part of the mail for ${{ label }}`}>
        <SelectValue>{parts[now]}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {AVALON_MAIL_PARTS.map((one) => (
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
            const found = AVALON_MAIL_HOWS.find((one) => one === next);
            if (found !== undefined) onRead(avalonMailReadOf(found));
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
            {AVALON_MAIL_HOWS.map((one) => (
              <SelectItem key={one} value={one}>
                {hows[one]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {read === null || read._tag === "meaning" ? null : read._tag === "always" ? (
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
              placeholder={m(AVALON_ENGINE_MAIL_COPY.comesAfter)}
              value={read.after ?? ""}
              onChange={(event) => onRead({ ...read, after: event.target.value })}
            />
            <Input
              size="sm"
              maxLength={120}
              aria-label={gt`Words after ${{ label }}`}
              placeholder={m(AVALON_ENGINE_MAIL_COPY.endsBefore)}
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
                    placeholder={m(AVALON_ENGINE_MAIL_COPY.whenItSays)}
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
            disabled={read.pick.length >= AVALON_MAIL_WORDS_MOST}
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
  readonly field: AvalonMailField;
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
  readonly fields: ReadonlyArray<AvalonMailField>;
  readonly read: boolean;
}) {
  const { sample, fields } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const filled = fields.filter((field) => (sample.values[field.name] ?? "") !== "");
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-mail-sample>
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground wrap-anywhere">
          {sample.subject || gt`(no subject)`}
        </span>
        <span className="text-xs text-muted-foreground">
          {avalonMailCame(sample.received, locale)}
        </span>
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
            <Problem key={record.id} say={m(AVALON_ENGINE_MAIL_COPY.looksLike(record.title))} />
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
