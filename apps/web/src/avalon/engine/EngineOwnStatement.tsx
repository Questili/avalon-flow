import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import type { AvalonMailActs } from "@t3tools/client-runtime/avalon/engine/mailPlan";
import {
  useAvalonOwnStatement,
  type AvalonOwnStatement,
} from "@t3tools/client-runtime/avalon/engine/ownStatement";
import { avalonDayName, type AvalonEngineOwnLine } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowLeftIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { avalonHookApp } from "../avalonHookApp";
import { SpaceNote, SpaceSurface } from "../space/surfaces";
import { EngineFileDrop, EngineUnlock } from "./EngineImport";

/** A person picks what they paid for the company from their own statement. */
export function EngineOwnStatement(props: {
  readonly online: boolean;
  readonly acts: AvalonMailActs;
  readonly onDone: () => void;
}) {
  const { acts } = props;
  const m = useMessages();
  const locale = useLocale();
  const statement = useAvalonOwnStatement({ calls: acts, newId: avalonHookApp.newId, locale });
  const { file, locked, days, read } = statement;
  const blocked = acts.busy || !props.online || !acts.may;
  const problem = statement.problem ?? acts.problem;
  return (
    <div className="flex flex-col gap-5" data-engine-own-statement aria-busy={acts.busy}>
      <Button size="sm" variant="ghost" className="self-start" onClick={props.onDone}>
        <ArrowLeftIcon />
        {m(AVALON_ENGINE_MAIL_COPY.whatIPaid)}
      </Button>
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription className="wrap-anywhere">{problem}</AlertDescription>
        </Alert>
      )}
      {statement.added === null ? null : (
        <Alert variant="success" role="status">
          <AlertDescription>
            {m(AVALON_ENGINE_MAIL_COPY.pickedAdded(statement.added))}
          </AlertDescription>
        </Alert>
      )}
      {read !== null ? (
        <Lines statement={statement} read={read} blocked={blocked} />
      ) : locked !== null && file !== null ? (
        <EngineUnlock
          name={file.name}
          wrong={locked.wrong}
          disabled={blocked}
          checking={acts.busy}
          onOpen={(password) => void statement.answer({ password })}
          onCancel={statement.startOver}
        />
      ) : days !== null ? (
        <SpaceSurface className="flex flex-col items-start gap-3 p-4">
          <p className="text-sm text-foreground">
            {m(AVALON_ENGINE_MAIL_COPY.whichDay(days.text))}
          </p>
          <div className="flex flex-wrap gap-2">
            {(["dmy", "mdy"] as const).map((dates) => (
              <Button
                key={dates}
                size="sm"
                variant="outline"
                disabled={blocked}
                onClick={() => void statement.answer({ dates })}
              >
                {avalonDayName(days[dates], locale)}
              </Button>
            ))}
            <Button size="sm" variant="ghost" disabled={blocked} onClick={statement.startOver}>
              {m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
            </Button>
          </div>
        </SpaceSurface>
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

function Lines(props: {
  readonly statement: AvalonOwnStatement;
  readonly read: NonNullable<AvalonOwnStatement["read"]>;
  readonly blocked: boolean;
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
          <p className="text-xs text-muted-foreground wrap-anywhere">{read.check}</p>
        </div>
        <Button size="xs" variant="outline" disabled={blocked} onClick={statement.startOver}>
          {m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
        </Button>
      </SpaceSurface>
      {read.currencies === undefined ? null : (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="engine-own-statement-currency"
            className="text-xs font-medium text-muted-foreground"
          >
            {m(AVALON_ENGINE_MAIL_COPY.whichCurrency)}
          </label>
          <Currency statement={statement} codes={read.currencies} disabled={blocked} />
        </div>
      )}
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
          <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-background px-6 py-3">
            <p className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
              {m(AVALON_ENGINE_MAIL_COPY.addedAsYours)}
            </p>
            <Button
              size="sm"
              disabled={blocked || !statement.ready}
              onClick={() => void statement.add()}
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

function Currency(props: {
  readonly statement: AvalonOwnStatement;
  readonly codes: ReadonlyArray<string>;
  readonly disabled: boolean;
}) {
  const { statement } = props;
  const gt = useGT();
  return (
    <Select
      disabled={props.disabled}
      value={statement.currency ?? ""}
      onValueChange={(next) => {
        if (typeof next === "string" && next !== "") statement.setCurrency(next);
      }}
    >
      <SelectTrigger id="engine-own-statement-currency" size="sm" className="w-full sm:w-64">
        <SelectValue>{statement.currency ?? gt`Pick currency`}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {props.codes.map((code) => (
          <SelectItem key={code} value={code}>
            {code}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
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
  const day = avalonDayName(line.day, useLocale());
  const { also, like } = line;
  return (
    <li data-own-line={line.n}>
      <label className="flex cursor-pointer items-start gap-3 py-2.5">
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
              ...(line.text === line.shop ? [] : [line.text]),
            ].join(", ")}
          </span>
          {like === undefined ? null : (
            <span className="text-xs text-foreground wrap-anywhere">
              {gt`Already there: ${{ title: like }}`}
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
