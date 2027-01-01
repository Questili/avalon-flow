import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { AVALON_IMPORT_FILE } from "@t3tools/client-runtime/avalon/engine/importFile";
import {
  avalonImportCanBlank,
  avalonImportRowsNamed,
  avalonImportWithCell,
  avalonImportWithColumn,
  avalonImportWithNewLinks,
  avalonImportWithRows,
  type AvalonImportAnswers,
} from "@t3tools/client-runtime/avalon/engine/importing";
import { avalonImportAhead } from "@t3tools/client-runtime/avalon/engine/oddDays";
import { AVALON_CURRENCY_CODES } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineTransferCheck,
  AvalonEngineTransferLinkAsk,
  AvalonEngineTransferLookAlike,
  AvalonEngineTransferPreviewRow,
  AvalonEngineTransferRowProblem,
} from "@t3tools/contracts/avalonEngineTransfer";
import { useGT, useLocale, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { useNowMinuteMs } from "../useAvalonClock";

const CURRENCIES = [...AVALON_CURRENCY_CODES];
interface AskProps {
  readonly check: AvalonEngineTransferCheck;
  readonly answers: AvalonImportAnswers;
  readonly busy: boolean;
  /** True while the latest mapping or skip edit has not been verified by a fresh check. */
  readonly stale?: boolean;
  /** Settles something, and has the file checked again with it. */
  readonly onAnswer: (change: Partial<AvalonImportAnswers>) => void;
}

/** What a check found, and everything to settle before the rows can come in. */
export function EngineImportReview(props: AskProps) {
  const gt = useGT();
  const m = useMessages();
  const { check, answers, busy, onAnswer, stale } = props;
  const locale = useLocale();
  const now = useNowMinuteMs();
  const skip = (rows: ReadonlyArray<number>) =>
    onAnswer({ skipRows: avalonImportWithRows(answers.skipRows, rows) });
  return (
    <>
      {check.notices.map((notice) => (
        <Alert key={notice} variant="info">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ))}
      {avalonImportAhead(check.ahead, { now, locale, m }).map((line) => (
        <Alert key={line} variant="warning">
          <AlertDescription>{line}</AlertDescription>
        </Alert>
      ))}
      <Columns {...props} />
      <Formats {...props} />
      <NewLinks {...props} />
      <Links {...props} onSkip={skip} />
      <LookAlikes {...props} onSkip={skip} />
      <Problems {...props} onSkip={skip} />
      {answers.skipRows.length === 0 ? null : (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {answers.skipRows.length === 1
              ? gt`1 row skipped.`
              : gt`${{ count: answers.skipRows.length }} rows skipped.`}
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => onAnswer({ skipRows: [] })}
          >
            {m(AVALON_ENGINE_IMPORT_COPY.bringThemBack)}
          </Button>
        </div>
      )}
      {stale === true ? null : <Preview check={check} />}
    </>
  );
}

function Columns({ check, busy, onAnswer }: AskProps) {
  const gt = useGT();
  const { mapping } = check;
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4">
      <SpaceHeading title={gt`Match columns`} count={check.columns.length} />
      <ul className="flex flex-col divide-y divide-border/70">
        {check.columns.map((column) => {
          const field = check.fields.find((one) => one.name === column.target);
          const header = column.header || gt`Column ${{ number: column.index + 1 }}`;
          return (
            <li
              key={column.index}
              className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{header}</p>
                {column.sample === "" ? null : (
                  <p className="truncate text-xs text-muted-foreground">{column.sample}</p>
                )}
              </div>
              <Select
                disabled={busy}
                value={column.target}
                onValueChange={(next) => {
                  if (typeof next !== "string") return;
                  onAnswer({ mapping: avalonImportWithColumn(mapping, column.index, next) });
                }}
              >
                <SelectTrigger
                  aria-label={gt`Where ${{ header }} goes`}
                  size="sm"
                  className="w-full sm:w-52"
                >
                  <SelectValue>{field?.label ?? gt`Leave out`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectItem value="skip">{gt`Leave out`}</SelectItem>
                  {check.fields.map((one) => (
                    <SelectItem key={one.name} value={one.name}>
                      {one.need && !one.hasStart ? gt`${{ field: one.label }} (needed)` : one.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </li>
          );
        })}
      </ul>
      {(check.asks.fields ?? []).map((name) => {
        const field = check.fields.find((one) => one.name === name);
        return field === undefined ? null : (
          <EveryRow
            key={name}
            field={field}
            busy={busy}
            onSay={(value) =>
              onAnswer({ mapping: { ...mapping, same: { ...mapping.same, [name]: value } } })
            }
          />
        );
      })}
    </SpaceSurface>
  );
}

/** A needed field no column holds: choose one above, or say the same for every row. */
function EveryRow(props: {
  readonly field: AvalonEngineTransferCheck["fields"][number];
  readonly busy: boolean;
  readonly onSay: (value: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { field, busy } = props;
  const [draft, setDraft] = useState("");
  return (
    <form
      className="flex flex-col gap-2 border-t border-border/70 pt-3"
      data-engine-import-missing={field.name}
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim() !== "") props.onSay(draft.trim());
      }}
    >
      <div className="flex items-start gap-2">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            {m(AVALON_ENGINE_IMPORT_COPY.noColumnFor(field.label))}
          </p>
          <p className="text-xs text-muted-foreground">
            {gt`Choose one above, or give every row the same.`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={gt`${{ field: field.label }} for every row`}
          className="w-64 max-w-full"
          size="sm"
          disabled={busy}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button size="sm" variant="outline" type="submit" disabled={busy || draft.trim() === ""}>
          {m(AVALON_ENGINE_IMPORT_COPY.everyRow)}
        </Button>
      </div>
    </form>
  );
}

/** How the file writes its dates and amounts, where the file itself doesn't settle it. */
function Formats({ check, busy, onAnswer }: AskProps) {
  const gt = useGT();
  const m = useMessages();
  const { asks, mapping } = check;
  return (
    <>
      {asks.dateFormat === true || mapping.dateFormat !== undefined ? (
        <SpaceSurface className="flex flex-col gap-3 p-4">
          <SpaceHeading title={gt`Date order`} />
          <p className="text-sm text-muted-foreground">
            {asks.dateExamples === undefined
              ? gt`Which comes first in this file's dates?`
              : gt`Dates like ${{ examples: asks.dateExamples.join(", ") }} can be read two ways. Which comes first?`}
          </p>
          <ToggleGroup
            variant="segmented"
            aria-label={gt`Date order`}
            disabled={busy}
            value={mapping.dateFormat === undefined ? [] : [mapping.dateFormat]}
            onValueChange={([next]) => {
              if (next === "dmy" || next === "mdy")
                onAnswer({ mapping: { ...mapping, dateFormat: next } });
            }}
          >
            <Toggle value="dmy">{gt`Day first`}</Toggle>
            <Toggle value="mdy">{gt`Month first`}</Toggle>
          </ToggleGroup>
        </SpaceSurface>
      ) : null}
      {asks.currency === true ? (
        <SpaceSurface className="flex flex-col gap-3 p-4">
          <SpaceHeading title={gt`Currency`} />
          <p className="text-sm text-muted-foreground">{m(AVALON_ENGINE_IMPORT_COPY.noCurrency)}</p>
          <Select
            disabled={busy}
            value={mapping.currency ?? ""}
            onValueChange={(next) => {
              if (typeof next === "string" && next !== "")
                onAnswer({ mapping: { ...mapping, currency: next } });
            }}
          >
            <SelectTrigger aria-label={gt`Currency`} size="sm" className="w-full sm:w-48">
              <SelectValue>{mapping.currency ?? ""}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {CURRENCIES.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </SpaceSurface>
      ) : null}
      {asks.decimalMark === true ? (
        <SpaceSurface className="flex flex-col gap-3 p-4">
          <SpaceHeading title={gt`Decimal mark`} />
          <p className="text-sm text-muted-foreground">
            {gt`How does this file write one thousand two hundred and a half?`}
          </p>
          <ToggleGroup
            variant="segmented"
            aria-label={gt`Decimal mark`}
            disabled={busy}
            value={mapping.decimalMark === undefined ? [] : [mapping.decimalMark]}
            onValueChange={([next]) => {
              if (next === "." || next === ",")
                onAnswer({ mapping: { ...mapping, decimalMark: next } });
            }}
          >
            <Toggle value=".">1,200.50</Toggle>
            <Toggle value=",">1.200,50</Toggle>
          </ToggleGroup>
        </SpaceSurface>
      ) : null}
    </>
  );
}

/** Names a link's column holds that no record here has: each can come in with the rows. */
function NewLinks({ check, busy, onAnswer }: AskProps) {
  const m = useMessages();
  return (check.asks.newLinks ?? []).map(({ adding, count, field, label, names }) => (
    <SpaceSurface key={field} className="flex flex-col gap-3 p-4" data-engine-import-new={field}>
      <SpaceHeading title={m(AVALON_IMPORT_FILE.newLinks(label))} count={count} />
      <p className="text-sm text-foreground wrap-anywhere">
        {count === names.length
          ? names.join(", ")
          : m(AVALON_IMPORT_FILE.moreNames(names.join(", "), count - names.length))}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {adding ? (
          <p className="text-xs text-muted-foreground">{m(AVALON_IMPORT_FILE.linksAdded)}</p>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            onAnswer({ mapping: avalonImportWithNewLinks(check.mapping, field, !adding) })
          }
        >
          {m(adding ? AVALON_IMPORT_FILE.dropLinks : AVALON_IMPORT_FILE.addLinks(count))}
        </Button>
      </div>
    </SpaceSurface>
  ));
}

type SkipProps = AskProps & { readonly onSkip: (rows: ReadonlyArray<number>) => void };

function Links({ check, answers, busy, onAnswer, onSkip }: SkipProps) {
  const gt = useGT();
  const m = useMessages();
  const { links, moreLinks } = check.asks;
  if (links.length === 0) return null;
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-import-links>
      <SpaceHeading
        title={gt`Choose which record each link means`}
        count={links.length + moreLinks}
      />
      <ul className="flex flex-col divide-y divide-border/70">
        {links.map((ask) => (
          <LinkAsk
            key={`${ask.row}:${ask.field}`}
            ask={ask}
            busy={busy}
            onPick={(id) =>
              onAnswer({ links: avalonImportWithCell(answers.links, [ask.row], ask.field, id) })
            }
            onSkip={() => onSkip([ask.row])}
          />
        ))}
      </ul>
      {moreLinks === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          {m(AVALON_ENGINE_IMPORT_COPY.moreLater(moreLinks))}
        </p>
      )}
    </SpaceSurface>
  );
}

function LinkAsk(props: {
  readonly ask: AvalonEngineTransferLinkAsk;
  readonly busy: boolean;
  readonly onPick: (id: string) => void;
  readonly onSkip: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { ask, busy } = props;
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <p className="text-sm text-foreground wrap-anywhere">
        <span className="font-medium">{gt`Row ${{ row: ask.row }}`}</span>, {ask.fieldLabel}:{" "}
        <span className="text-muted-foreground">{ask.typed}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          disabled={busy}
          value=""
          onValueChange={(next) => {
            if (typeof next === "string" && next !== "") props.onPick(next);
          }}
        >
          <SelectTrigger
            aria-label={gt`Row ${{ row: ask.row }} ${{ field: ask.fieldLabel }}`}
            size="sm"
            className="w-full sm:w-60"
          >
            <SelectValue>{gt`Choose one`}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {ask.candidates.map((one) => (
              <SelectItem key={one.id} value={one.id}>
                {one.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Button size="xs" variant="ghost" disabled={busy} onClick={props.onSkip}>
          {gt`Skip row`}
        </Button>
      </div>
      {ask.moreCandidates === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          {m(AVALON_ENGINE_IMPORT_COPY.moreMatches(ask.moreCandidates))}
        </p>
      )}
    </li>
  );
}

function LookAlikes({ check, answers, busy, onAnswer, onSkip }: SkipProps) {
  const gt = useGT();
  const m = useMessages();
  const { lookAlikes, lookAlikeRows } = check.asks;
  if (lookAlikes.length === 0) return null;
  const joining = lookAlikes.flatMap((one) => (one.joins === undefined ? [] : [one.row]));
  const join = (rows: ReadonlyArray<number>) =>
    onAnswer({ joinRows: avalonImportWithRows(answers.joinRows, rows) });
  const more = lookAlikeRows.length - lookAlikes.length;
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-import-lookalikes>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SpaceHeading title={m(AVALON_ENGINE_IMPORT_COPY.mayBeHere)} count={lookAlikeRows.length} />
        {lookAlikeRows.length < 2 ? null : (
          <div className="flex flex-wrap items-center gap-1">
            {joining.length < 2 ? null : (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => join(joining)}>
                {m(AVALON_IMPORT_FILE.joinAll)}
              </Button>
            )}
            {lookAlikes.every((one) => one.uniqueBlock) ? null : (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  onAnswer({ keepBoth: avalonImportWithRows(answers.keepBoth, lookAlikeRows) })
                }
              >
                {gt`Add all`}
              </Button>
            )}
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => onSkip(lookAlikeRows)}>
              {gt`Skip all`}
            </Button>
          </div>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-border/70">
        {lookAlikes.map((one) => (
          <LookAlike
            key={one.row}
            one={one}
            busy={busy}
            onJoin={() => join([one.row])}
            onKeep={() => onAnswer({ keepBoth: avalonImportWithRows(answers.keepBoth, [one.row]) })}
            onSkip={() => onSkip([one.row])}
          />
        ))}
      </ul>
      {more <= 0 ? null : (
        <p className="text-xs text-muted-foreground">
          {m(AVALON_ENGINE_IMPORT_COPY.moreLater(more))}
        </p>
      )}
    </SpaceSurface>
  );
}

function LookAlike(props: {
  readonly one: AvalonEngineTransferLookAlike;
  readonly busy: boolean;
  readonly onJoin: () => void;
  readonly onKeep: () => void;
  readonly onSkip: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { one, busy } = props;
  const like = one.existing.map((held) => held.title).join(", ");
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-0.5">
        <p className="text-sm font-medium text-foreground wrap-anywhere">
          {gt`Row ${{ row: one.row }}`}: {one.incoming}
        </p>
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {like === "" ? one.reason : `${one.reason} (${like})`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {one.joins === undefined ? null : (
          <Button size="xs" variant="outline" disabled={busy} onClick={props.onJoin}>
            {m(AVALON_IMPORT_FILE.joins(one.joins))}
          </Button>
        )}
        {one.uniqueBlock ? null : (
          <Button size="xs" variant="outline" disabled={busy} onClick={props.onKeep}>
            {gt`Add anyway`}
          </Button>
        )}
        <Button
          size="xs"
          variant={one.uniqueBlock ? "outline" : "ghost"}
          disabled={busy}
          onClick={props.onSkip}
        >
          {gt`Skip row`}
        </Button>
      </div>
    </li>
  );
}

function Problems({ check, answers, busy, onAnswer, onSkip }: SkipProps) {
  const gt = useGT();
  const m = useMessages();
  const { problems, moreProblems, problemRows } = check;
  if (problems.length === 0) return null;
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-import-problems>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SpaceHeading title={gt`Fix rows that don't fit`} count={problems.length + moreProblems} />
        {problemRows.length < 2 ? null : (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => onSkip(problemRows)}>
            {gt`Skip all ${{ count: problemRows.length }} rows`}
          </Button>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-border/70">
        {problems.map((one) => (
          <ProblemRow
            key={`${one.row}:${one.field ?? ""}:${one.value}:${one.say}`}
            one={one}
            busy={busy}
            blank={avalonImportCanBlank(check, one)}
            onFix={(field, value) =>
              onAnswer({ edits: avalonImportWithCell(answers.edits, one.rows, field, value) })
            }
            onSkip={() => onSkip(one.rows)}
          />
        ))}
      </ul>
      {moreProblems === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          {m(AVALON_ENGINE_IMPORT_COPY.moreLater(moreProblems))}
        </p>
      )}
    </SpaceSurface>
  );
}

function ProblemRow(props: {
  readonly one: AvalonEngineTransferRowProblem;
  readonly blank: boolean;
  readonly busy: boolean;
  readonly onFix: (field: string, value: string) => void;
  readonly onSkip: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { one, busy } = props;
  const { field } = one;
  const [draft, setDraft] = useState(one.value);
  const { first, more } = avalonImportRowsNamed(one.rows);
  const rows =
    one.rows.length === 1
      ? gt`Row ${{ row: one.row }}`
      : more === 0
        ? gt`Rows ${{ rows: first }}`
        : gt`Rows ${{ rows: first }} and ${{ count: more }} more`;
  const skip = (
    <Button size="xs" variant="ghost" type="button" disabled={busy} onClick={props.onSkip}>
      {one.rows.length === 1 ? gt`Skip row` : gt`Skip ${{ count: one.rows.length }} rows`}
    </Button>
  );
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-2">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            {[rows, one.fieldLabel].filter(Boolean).join(", ")}
          </p>
          <p className="text-xs text-muted-foreground wrap-anywhere">{one.say}</p>
        </div>
      </div>
      {field === undefined ? (
        <div className="flex">{skip}</div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            props.onFix(field, draft);
          }}
        >
          <Input
            size="sm"
            className="min-w-0 flex-1 sm:max-w-64"
            aria-label={gt`Row ${{ row: one.row }} ${{ field: one.fieldLabel ?? field }}`}
            disabled={busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button size="xs" variant="outline" type="submit" disabled={busy}>
            {gt`Use this`}
          </Button>
          {props.blank ? (
            <Button
              size="xs"
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => props.onFix(field, "")}
            >
              {m(AVALON_ENGINE_IMPORT_COPY.leaveItEmpty)}
            </Button>
          ) : null}
          {skip}
        </form>
      )}
      {field === undefined || one.fits === undefined || one.fits.length === 0 ? null : (
        <div className="flex flex-wrap items-center gap-1.5">
          {one.fits.slice(0, 5).map((fit) => (
            <Button
              key={fit}
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={() => props.onFix(field, fit)}
            >
              {fit}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

const LOOKS = { ok: "success", skipped: "secondary", ask: "warning", problem: "error" } as const;

function Preview({ check }: { readonly check: AvalonEngineTransferCheck }) {
  const gt = useGT();
  const [first] = check.preview;
  if (first === undefined) return null;
  const words: Record<AvalonEngineTransferPreviewRow["status"], string> = {
    ok: gt`Ready`,
    skipped: gt`Skipped`,
    ask: gt`Choose`,
    problem: gt`Fix`,
  };
  return (
    <SpaceSurface className="flex flex-col gap-3 p-4">
      <SpaceHeading
        title={
          check.preview.length < check.rows
            ? gt`First ${{ count: check.preview.length }} rows`
            : gt`Your rows`
        }
      />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{gt`Row`}</TableHead>
            <TableHead>{gt`Status`}</TableHead>
            {Object.keys(first.values).map((name) => (
              <TableHead key={name}>
                {check.fields.find((one) => one.name === name)?.label ?? name}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {check.preview.map((row) => (
            <TableRow key={row.row}>
              <TableCell>
                <span className="tabular-nums text-muted-foreground">{row.row}</span>
              </TableCell>
              <TableCell>
                <Badge size="sm" variant={LOOKS[row.status]}>
                  {row.status === "ok" && row.joins !== undefined
                    ? gt`With row ${{ row: row.joins }}`
                    : words[row.status]}
                </Badge>
              </TableCell>
              {Object.entries(row.values).map(([name, value]) => (
                <TableCell key={name}>
                  <span className="block max-w-44 truncate">{value}</span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </SpaceSurface>
  );
}
