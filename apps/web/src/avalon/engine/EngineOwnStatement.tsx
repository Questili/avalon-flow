import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import type { AvalonMailActs } from "@t3tools/client-runtime/avalon/engine/mailPlan";
import {
  avalonOwnDay,
  avalonOwnNear,
  avalonOwnWords,
  useAvalonOwnStatement,
  type AvalonOwnStatement,
} from "@t3tools/client-runtime/avalon/engine/ownStatement";
import type { AvalonEngineOwnLine } from "@t3tools/contracts/avalonEngineFeeds";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowLeftIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Spinner } from "../../components/ui/spinner";
import { AvalonCurrencyCombobox } from "../AvalonCurrencyCombobox";
import { avalonHookApp } from "../avalonHookApp";
import { SpaceNote, SpaceSurface } from "../space/surfaces";
import { EngineFileDrop, EngineUnlock } from "./EngineImport";

/** A person picks what they paid for the company from their own statement. */
export function EngineOwnStatement(props: {
  readonly online: boolean;
  readonly acts: AvalonMailActs;
  /** Back, with how many were just added. */
  readonly onDone: (added?: number) => void;
}) {
  const { acts } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const statement = useAvalonOwnStatement({ calls: acts, newId: avalonHookApp.newId, locale });
  const { file, locked, ask, read } = statement;
  const blocked = acts.busy || !props.online || !acts.may;
  const problem = statement.problem ?? acts.problem;
  return (
    <div className="flex flex-col gap-5" data-engine-own-statement aria-busy={acts.busy}>
      <Button size="sm" variant="ghost" className="self-start" onClick={() => props.onDone()}>
        <ArrowLeftIcon />
        {gt`Back`}
      </Button>
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription className="wrap-anywhere">{problem}</AlertDescription>
        </Alert>
      )}
      {read !== null ? (
        <Lines
          statement={statement}
          read={read}
          blocked={blocked}
          onAdd={async () => {
            const added = await statement.add();
            if (added !== null) props.onDone(added);
          }}
        />
      ) : locked !== null && file !== null ? (
        <EngineUnlock
          name={file.name}
          wrong={locked.wrong}
          disabled={blocked}
          checking={acts.busy}
          onOpen={(password) => void statement.answer({ password })}
          onCancel={statement.startOver}
        />
      ) : ask !== null ? (
        <Question
          statement={statement}
          ask={ask}
          blocked={blocked}
          other={
            <Button size="sm" variant="ghost" disabled={blocked} onClick={statement.startOver}>
              {m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
            </Button>
          }
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {m(AVALON_ENGINE_MAIL_COPY.statementIntro)}
          </p>
          <EngineFileDrop
            title={m(AVALON_ENGINE_MAIL_COPY.dropStatement)}
            hint={m(AVALON_ENGINE_MAIL_COPY.statementKinds)}
            busy={acts.busy ? m(AVALON_ENGINE_MAIL_COPY.readingStatement) : null}
            disabled={blocked}
            onProblem={statement.fail}
            onFile={(name, data) => void statement.choose({ name, data })}
          />
        </>
      )}
    </div>
  );
}

/** What the file leaves open, one thing at a time. */
function Question(props: {
  readonly statement: AvalonOwnStatement;
  readonly ask: NonNullable<AvalonOwnStatement["ask"]>;
  readonly blocked: boolean;
  readonly other: ReactNode;
}) {
  const { ask, blocked, statement } = props;
  const m = useMessages();
  const locale = useLocale();
  const id = useId();
  const COPY = AVALON_ENGINE_MAIL_COPY;
  const answers = {
    dates: () =>
      ask._tag !== "dates"
        ? []
        : ask.days.map(({ order, day }) => ({
            label: avalonOwnDay(day, locale),
            says: { dates: order },
          })),
    way: () => [
      { label: m(COPY.paidIt), says: { way: "paid" as const } },
      { label: m(COPY.gotItBack), says: { way: "back" as const } },
    ],
    currency: () => [],
  }[ask._tag]();
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-own-ask={ask._tag}>
      <label htmlFor={id} className="text-sm text-foreground wrap-anywhere">
        {m(
          ask._tag === "dates"
            ? COPY.whichDay(ask.text)
            : ask._tag === "way"
              ? COPY.whichWay(ask.text)
              : COPY.whichCurrency,
        )}
      </label>
      {ask._tag !== "currency" ? null : (
        <AvalonCurrencyCombobox
          id={id}
          first={ask.first}
          placeholder={m(COPY.findCurrency)}
          none={m(COPY.noCurrencyFound)}
          disabled={blocked}
          onPick={(currency) => void statement.answer({ currency })}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {answers.map(({ label, says }) => (
          <Button
            key={label}
            size="sm"
            variant="outline"
            disabled={blocked}
            onClick={() => void statement.answer(says)}
          >
            {label}
          </Button>
        ))}
        {props.other}
      </div>
    </SpaceSurface>
  );
}

function Lines(props: {
  readonly statement: AvalonOwnStatement;
  readonly read: NonNullable<AvalonOwnStatement["read"]>;
  readonly blocked: boolean;
  readonly onAdd: () => Promise<void>;
}) {
  const { statement, read, blocked } = props;
  const { groups, more } = statement;
  const m = useMessages();
  const row = (line: AvalonEngineOwnLine) => (
    <Line key={line.n} line={line} statement={statement} blocked={blocked} />
  );
  return (
    <>
      <SpaceSurface className="flex flex-col items-start gap-3 p-4">
        <div className="flex max-w-full flex-col gap-1">
          <p className="truncate text-sm font-semibold text-foreground">{statement.file?.name}</p>
          {read.rough === undefined ? null : (
            <p className="text-xs text-muted-foreground">{m(AVALON_ENGINE_MAIL_COPY.roughNames)}</p>
          )}
          {read.balancesDiffer === undefined ? null : (
            <p className="text-xs text-foreground">{m(AVALON_ENGINE_MAIL_COPY.balancesDiffer)}</p>
          )}
          {read.left === undefined ? null : (
            <p className="text-xs text-foreground">
              {m(AVALON_ENGINE_MAIL_COPY.leftOut(read.left))}
            </p>
          )}
        </div>
        <Button size="xs" variant="outline" disabled={blocked} onClick={statement.startOver}>
          {m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
        </Button>
      </SpaceSurface>
      {statement.late.size === 0 ? null : (
        <Alert variant="warning" role="status">
          <AlertDescription>{m(AVALON_ENGINE_MAIL_COPY.countedMeanwhile)}</AlertDescription>
        </Alert>
      )}
      {read.lines.length === 0 ? (
        <SpaceNote>{m(AVALON_ENGINE_MAIL_COPY.noPayments)}</SpaceNote>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border/60">{statement.open.map(row)}</ul>
          {more === 0 ? null : (
            <Button size="sm" variant="ghost" className="self-start" onClick={statement.showMore}>
              {m(AVALON_ENGINE_MAIL_COPY.showMoreLines(Math.min(more, 50)))}
            </Button>
          )}
          <Fold title={m(AVALON_ENGINE_MAIL_COPY.alreadyAdded(groups.counted.length))}>
            {groups.counted.map(row)}
          </Fold>
          <Fold title={m(AVALON_ENGINE_MAIL_COPY.neverShops(groups.never.length))}>
            {groups.never.map(row)}
          </Fold>
          <Fold title={m(AVALON_ENGINE_MAIL_COPY.notPayments(groups.own.length))}>
            {groups.own.map(row)}
          </Fold>
          <div className="sticky -bottom-8 -mx-6 -mb-8 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-popover px-6 py-3">
            <p className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
              {m(AVALON_ENGINE_MAIL_COPY.addedAsYours)}
            </p>
            <Button
              size="sm"
              disabled={blocked || !statement.ready}
              onClick={() => void props.onAdd()}
            >
              {blocked ? <Spinner /> : null}
              {statement.count === 0
                ? m(AVALON_ENGINE_MAIL_COPY.tickWhatToAdd)
                : m(AVALON_ENGINE_MAIL_COPY.addPicked(statement.count, statement.total))}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function Line(props: {
  readonly line: AvalonEngineOwnLine;
  readonly statement: AvalonOwnStatement;
  readonly blocked: boolean;
}) {
  const { line, statement } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const day = avalonOwnDay(line.day, locale);
  const near = avalonOwnNear(line, locale);
  const words = avalonOwnWords(line);
  const { also, like } = line;
  return (
    <li data-own-line={line.n}>
      <label className="flex items-start gap-3 py-2.5">
        <Checkbox
          className="mt-0.5"
          checked={statement.isPicked(line)}
          disabled={props.blocked}
          onCheckedChange={(on) => statement.pick(line, on === true)}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm text-foreground wrap-anywhere">{line.shop}</span>
          <span className="text-xs text-muted-foreground wrap-anywhere">
            {[
              day,
              ...(line.minor < 0 && line.own === undefined
                ? [m(AVALON_ENGINE_MAIL_COPY.refund)]
                : []),
              ...(words === null ? [] : [words]),
            ].join(", ")}
          </span>
          {like === undefined && line.maybe === undefined ? null : (
            <span className="text-xs text-foreground wrap-anywhere">
              {line.maybe === undefined
                ? gt`Already there: ${{ title: like ?? "" }}`
                : m(
                    near === null
                      ? AVALON_ENGINE_MAIL_COPY.maybeThere
                      : AVALON_ENGINE_MAIL_COPY.maybeThisOne(near),
                  )}
            </span>
          )}
          {line.out === undefined ? null : (
            <span className="text-xs text-foreground">
              {m(AVALON_ENGINE_MAIL_COPY.tookOutBefore)}
            </span>
          )}
          {statement.late.has(line.n) ? (
            <span className="text-xs text-foreground">
              {m(AVALON_ENGINE_MAIL_COPY.addedMeanwhile)}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 flex-col items-end text-sm tabular-nums text-foreground">
          {statement.money(line.minor)}
          {also === undefined ? null : (
            <span className="text-xs text-muted-foreground">
              {statement.money(also.minor, also.currency)}
            </span>
          )}
        </span>
      </label>
    </li>
  );
}

/** Lines that are likely not wanted: how many there are, and a tap away. */
function Fold(props: {
  readonly title: string;
  readonly children: ReadonlyArray<React.ReactNode>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  if (props.children.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <Button
        size="sm"
        variant="ghost"
        className="self-start"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
        {props.title}
      </Button>
      {isOpen ? (
        <ul className="flex flex-col divide-y divide-border/60">{props.children}</ul>
      ) : null}
    </section>
  );
}
