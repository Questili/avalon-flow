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
import {
  avalonCurrenciesFound,
  avalonCurrencyChoices,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import type {
  AvalonEngineTransferCheck,
  AvalonEngineTransferLinkAsk,
  AvalonEngineTransferLookAlike,
  AvalonEngineTransferPreviewRow,
  AvalonEngineTransferRowProblem,
} from "@t3tools/contracts/avalonEngineTransfer";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../components/AvalonMenu";
import { Notice } from "../../../components/ui/Notice";
import { GroupHeading } from "../../../components/ui/RecordRow";
import { useNowMinuteMs } from "../../../lib/clock";
import { AvalonCodePicker } from "../components/AvalonCountryPicker";
import { AvalonWorkTextField } from "../components/AvalonWorkPieces";
import { engineLocale } from "./enginePage";

/** How many of one sort are drawn before a tap asks for more: each may hold a field to type in. */
const DRAWN = 10;
const PREVIEWED = 3;
const FITS_SHOWN = 5;
const CURRENCIES = avalonCurrencyChoices([]);

interface AskProps {
  readonly check: AvalonEngineTransferCheck;
  readonly answers: AvalonImportAnswers;
  readonly busy: boolean;
  /** True while the latest mapping or skip edit has not been verified by a fresh check. */
  readonly stale?: boolean;
  /** Settles something, and has the file checked again with it. */
  readonly onAnswer: (change: Partial<AvalonImportAnswers>) => void;
}
type SkipProps = AskProps & { readonly onSkip: (rows: ReadonlyArray<number>) => void };

/** What a check found, everything to settle before the rows can come in, and what will be saved. */
export function EngineImportReview(props: AskProps) {
  const gt = useGT();
  const m = useMessages();
  const { answers, busy, check, onAnswer, stale } = props;
  const locale = useLocale();
  const now = useNowMinuteMs();
  const skip = (rows: ReadonlyArray<number>) =>
    onAnswer({ skipRows: avalonImportWithRows(answers.skipRows, rows) });
  return (
    <>
      {check.notices.map((notice) => (
        <Notice key={notice} message={notice} />
      ))}
      {avalonImportAhead(check.ahead, { now, locale: engineLocale(locale), m }).map((line) => (
        <Notice key={line} tone="warning" message={line} />
      ))}
      <Columns {...props} />
      <Formats {...props} />
      <NewLinks {...props} />
      <Links {...props} onSkip={skip} />
      <LookAlikes {...props} onSkip={skip} />
      <Problems {...props} onSkip={skip} />
      {answers.skipRows.length === 0 ? null : (
        <ListSection>
          <ListRowLayout
            label={
              answers.skipRows.length === 1
                ? gt`1 row skipped`
                : gt`${{ count: answers.skipRows.length }} rows skipped`
            }
          />
          <ListActionRow
            tone="accent"
            label={m(AVALON_ENGINE_IMPORT_COPY.bringThemBack)}
            disabled={busy}
            onPress={() => onAnswer({ skipRows: [] })}
          />
        </ListSection>
      )}
      {stale === true ? null : <Preview check={check} />}
    </>
  );
}

/** A row whose value is one of a few, picked from a menu right on it. */
export function PickRow(props: {
  readonly label: string;
  readonly description?: string;
  readonly shown: string;
  readonly current: string | null;
  readonly choices: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
}) {
  const gt = useGT();
  return (
    <Menu
      title={props.label}
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label: props.label }}: ${{ value: props.shown }}. Change`}
      actions={props.choices.map((one) => ({
        id: one.id,
        title: one.label,
        state: one.id === props.current ? "on" : "off",
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        if (!props.disabled && event !== props.current) props.onPick(event);
      }}
    >
      <View pointerEvents="none">
        <ListRowLayout
          label={props.label}
          {...(props.description ? { description: props.description } : {})}
          detail={props.shown}
          detailEllipsizeMode="tail"
          disabled={props.disabled}
        />
      </View>
    </Menu>
  );
}

/** Some of a long list, with how many more there are and the tap that draws them. */
function Some<A>(props: {
  readonly of: ReadonlyArray<A>;
  /** How many more the host holds back until these are settled. */
  readonly later: number;
  readonly children: (one: A) => ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const [drawn, setDrawn] = useState(DRAWN);
  const rest = props.of.length - drawn;
  return (
    <>
      {props.of.slice(0, drawn).map(props.children)}
      {rest <= 0 ? null : (
        <ListSection>
          <ListActionRow
            tone="accent"
            label={gt`Show ${{ count: Math.min(rest, DRAWN) }} more of ${{ all: rest }}`}
            onPress={() => setDrawn(drawn + DRAWN)}
          />
        </ListSection>
      )}
      {props.later === 0 ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {m(AVALON_ENGINE_IMPORT_COPY.moreLater(props.later))}
        </Text>
      )}
    </>
  );
}

function Columns({ busy, check, onAnswer }: AskProps) {
  const gt = useGT();
  const { mapping } = check;
  const choices = [
    { id: "skip", label: gt`Leave out` },
    ...check.fields.map((one) => ({
      id: one.name,
      label: one.need && !one.hasStart ? gt`${{ field: one.label }} (needed)` : one.label,
    })),
  ];
  return (
    <>
      <ListSection
        title={gt`Match columns`}
        footer={gt`Matched by their names and what is in them. Change any that don't line up.`}
      >
        {check.columns.map((column) => (
          <PickRow
            key={column.index}
            label={column.header || gt`Column ${{ number: column.index + 1 }}`}
            description={column.sample}
            shown={check.fields.find((one) => one.name === column.target)?.label ?? gt`Leave out`}
            current={column.target}
            choices={choices}
            disabled={busy}
            onPick={(target) =>
              onAnswer({ mapping: avalonImportWithColumn(mapping, column.index, target) })
            }
          />
        ))}
      </ListSection>
      {(check.asks.fields ?? []).map((name) => {
        const field = check.fields.find((one) => one.name === name);
        return field === undefined ? null : (
          <EveryRow
            key={name}
            label={field.label}
            busy={busy}
            onSay={(value) =>
              onAnswer({ mapping: { ...mapping, same: { ...mapping.same, [name]: value } } })
            }
          />
        );
      })}
    </>
  );
}

/** A needed field no column holds: match one above, or say the same for every row. */
function EveryRow(props: {
  readonly label: string;
  readonly busy: boolean;
  readonly onSay: (value: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { busy, label } = props;
  const [draft, setDraft] = useState("");
  return (
    <ListSection
      title={m(AVALON_ENGINE_IMPORT_COPY.noColumnFor(label))}
      footer={gt`Match a column to it above, or give every row the same.`}
    >
      <AvalonWorkTextField
        label={gt`${{ field: label }} for every row`}
        value={draft}
        disabled={busy}
        onChangeText={setDraft}
      />
      <ListActionRow
        tone="accent"
        label={m(AVALON_ENGINE_IMPORT_COPY.everyRow)}
        disabled={busy || draft.trim() === ""}
        onPress={() => props.onSay(draft.trim())}
      />
    </ListSection>
  );
}

/** How the file writes its dates and amounts, where the file itself doesn't settle it. */
function Formats({ busy, check, onAnswer }: AskProps) {
  const gt = useGT();
  const m = useMessages();
  const { asks, mapping } = check;
  const { currency } = mapping;
  return (
    <>
      {asks.dateFormat === true || mapping.dateFormat !== undefined ? (
        <ListSection
          title={gt`Which comes first in a date?`}
          {...(asks.dateExamples === undefined
            ? {}
            : {
                footer: gt`Dates like ${{ examples: asks.dateExamples.join(", ") }} can be read two ways.`,
              })}
        >
          {(["dmy", "mdy"] as const).map((one) => (
            <ListChoiceRow
              key={one}
              label={one === "dmy" ? gt`Day first` : gt`Month first`}
              selected={mapping.dateFormat === one}
              disabled={busy}
              onPress={() => onAnswer({ mapping: { ...mapping, dateFormat: one } })}
            />
          ))}
        </ListSection>
      ) : null}
      {asks.currency === true ? (
        <ListSection footer={m(AVALON_ENGINE_IMPORT_COPY.noCurrency)}>
          <AvalonCodePicker
            label={gt`Currency`}
            detail={currency ?? gt`Choose`}
            find={gt`Search currencies`}
            clear={gt`Clear`}
            none={gt`Nothing found`}
            choices={(query) => avalonCurrenciesFound(CURRENCIES, query)}
            chosen={(one) => one.code === currency}
            disabled={busy}
            onPick={({ code }) => onAnswer({ mapping: { ...mapping, currency: code } })}
          />
        </ListSection>
      ) : null}
      {asks.decimalMark === true ? (
        <ListSection
          title={gt`How are amounts written?`}
          footer={gt`This is one thousand two hundred and a half, both ways.`}
        >
          {([".", ","] as const).map((one) => (
            <ListChoiceRow
              key={one}
              label={one === "." ? "1,200.50" : "1.200,50"}
              selected={mapping.decimalMark === one}
              disabled={busy}
              onPress={() => onAnswer({ mapping: { ...mapping, decimalMark: one } })}
            />
          ))}
        </ListSection>
      ) : null}
    </>
  );
}

/** Names a link's column holds that no record here has: each can come in with the rows. */
function NewLinks({ busy, check, onAnswer }: AskProps) {
  const m = useMessages();
  return (check.asks.newLinks ?? []).map(({ adding, count, field, label, names }) => (
    <ListSection
      key={field}
      title={m(AVALON_IMPORT_FILE.newLinks(label))}
      {...(adding ? { footer: m(AVALON_IMPORT_FILE.linksAdded) } : {})}
    >
      <ListRowLayout
        label={
          count === names.length
            ? names.join(", ")
            : m(AVALON_IMPORT_FILE.moreNames(names.join(", "), count - names.length))
        }
      />
      <ListActionRow
        {...(adding ? {} : { tone: "accent" as const })}
        label={m(adding ? AVALON_IMPORT_FILE.dropLinks : AVALON_IMPORT_FILE.addLinks(count))}
        disabled={busy}
        onPress={() =>
          onAnswer({ mapping: avalonImportWithNewLinks(check.mapping, field, !adding) })
        }
      />
    </ListSection>
  ));
}

function Links({ answers, busy, check, onAnswer, onSkip }: SkipProps) {
  const gt = useGT();
  const { links, moreLinks } = check.asks;
  if (links.length === 0) return null;
  return (
    <View className="gap-3">
      <GroupHeading
        title={gt`Choose which record each one means`}
        detail={String(links.length + moreLinks)}
      />
      <Some of={links} later={moreLinks}>
        {(ask) => (
          <LinkAsk
            key={`${ask.row}:${ask.field}`}
            ask={ask}
            busy={busy}
            onPick={(id) =>
              onAnswer({ links: avalonImportWithCell(answers.links, [ask.row], ask.field, id) })
            }
            onSkip={() => onSkip([ask.row])}
          />
        )}
      </Some>
    </View>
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
    <ListSection
      title={gt`Row ${{ row: ask.row }}, ${{ field: ask.fieldLabel }}`}
      {...(ask.moreCandidates === 0
        ? {}
        : {
            footer: m(AVALON_ENGINE_IMPORT_COPY.moreMatches(ask.moreCandidates)),
          })}
    >
      <PickRow
        label={ask.typed}
        shown={gt`Choose one`}
        current={null}
        choices={ask.candidates.map((one) => ({ id: one.id, label: one.title }))}
        disabled={busy}
        onPick={props.onPick}
      />
      <ListActionRow label={gt`Skip this row`} disabled={busy} onPress={props.onSkip} />
    </ListSection>
  );
}

function LookAlikes({ answers, busy, check, onAnswer, onSkip }: SkipProps) {
  const gt = useGT();
  const m = useMessages();
  const { lookAlikes, lookAlikeRows } = check.asks;
  if (lookAlikes.length === 0) return null;
  const joining = lookAlikes.flatMap((one) => (one.joins === undefined ? [] : [one.row]));
  const join = (rows: ReadonlyArray<number>) =>
    onAnswer({ joinRows: avalonImportWithRows(answers.joinRows, rows) });
  const keep = (rows: ReadonlyArray<number>) =>
    onAnswer({ keepBoth: avalonImportWithRows(answers.keepBoth, rows) });
  return (
    <View className="gap-3">
      <GroupHeading
        title={m(AVALON_ENGINE_IMPORT_COPY.mayBeHere)}
        detail={String(lookAlikeRows.length)}
      />
      {lookAlikeRows.length < 2 ? null : (
        <ListSection>
          {joining.length < 2 ? null : (
            <ListActionRow
              tone="accent"
              label={m(AVALON_IMPORT_FILE.joinAll)}
              disabled={busy}
              onPress={() => join(joining)}
            />
          )}
          {lookAlikes.every((one) => one.uniqueBlock) ? null : (
            <ListActionRow
              tone="accent"
              label={gt`Add all of them`}
              disabled={busy}
              onPress={() => keep(lookAlikeRows)}
            />
          )}
          <ListActionRow
            tone="accent"
            label={gt`Skip all of them`}
            disabled={busy}
            onPress={() => onSkip(lookAlikeRows)}
          />
        </ListSection>
      )}
      <Some of={lookAlikes} later={Math.max(0, lookAlikeRows.length - lookAlikes.length)}>
        {(one) => (
          <LookAlike
            key={one.row}
            one={one}
            busy={busy}
            onJoin={() => join([one.row])}
            onKeep={() => keep([one.row])}
            onSkip={() => onSkip([one.row])}
          />
        )}
      </Some>
    </View>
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
  const { busy, one } = props;
  const like = one.existing.map((held) => held.title).join(", ");
  return (
    <ListSection title={gt`Row ${{ row: one.row }}`}>
      <ListRowLayout
        label={one.incoming}
        description={like === "" ? one.reason : `${one.reason} (${like})`}
      />
      {one.joins === undefined ? null : (
        <ListActionRow
          tone="accent"
          label={m(AVALON_IMPORT_FILE.joins(one.joins))}
          disabled={busy}
          onPress={props.onJoin}
        />
      )}
      {one.uniqueBlock ? null : (
        <ListActionRow
          tone="accent"
          label={gt`Add it anyway`}
          disabled={busy}
          onPress={props.onKeep}
        />
      )}
      <ListActionRow label={gt`Skip this row`} disabled={busy} onPress={props.onSkip} />
    </ListSection>
  );
}

function Problems({ answers, busy, check, onAnswer, onSkip }: SkipProps) {
  const gt = useGT();
  const { moreProblems, problemRows, problems } = check;
  if (problems.length === 0) return null;
  return (
    <View className="gap-3">
      <GroupHeading
        title={gt`Fix the rows that don't fit`}
        detail={String(problems.length + moreProblems)}
      />
      {problemRows.length < 2 ? null : (
        <ListSection>
          <ListActionRow
            tone="accent"
            label={gt`Skip all ${{ count: problemRows.length }} rows`}
            disabled={busy}
            onPress={() => onSkip(problemRows)}
          />
        </ListSection>
      )}
      <Some of={problems} later={moreProblems}>
        {(one) => (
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
        )}
      </Some>
    </View>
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
  const { busy, one } = props;
  const { field } = one;
  const [draft, setDraft] = useState(one.value);
  const { first, more } = avalonImportRowsNamed(one.rows);
  const rows =
    one.rows.length === 1
      ? gt`Row ${{ row: one.row }}`
      : more === 0
        ? gt`Rows ${{ rows: first }}`
        : gt`Rows ${{ rows: first }} and ${{ count: more }} more`;
  return (
    <ListSection title={[rows, one.fieldLabel].filter(Boolean).join(", ")} footer={one.say}>
      {field === undefined ? null : (
        <>
          <AvalonWorkTextField
            label={one.fieldLabel ?? field}
            value={draft}
            disabled={busy}
            onChangeText={setDraft}
          />
          {(one.fits ?? []).slice(0, FITS_SHOWN).map((fit) => (
            <ListActionRow
              key={fit}
              tone="accent"
              label={gt`Use “${{ value: fit }}”`}
              disabled={busy}
              onPress={() => props.onFix(field, fit)}
            />
          ))}
          <ListActionRow
            tone="accent"
            label={gt`Use what I typed`}
            disabled={busy || draft === one.value}
            onPress={() => props.onFix(field, draft)}
          />
          {props.blank ? (
            <ListActionRow
              label={m(AVALON_ENGINE_IMPORT_COPY.leaveItEmpty)}
              disabled={busy}
              onPress={() => props.onFix(field, "")}
            />
          ) : null}
        </>
      )}
      <ListActionRow
        label={
          one.rows.length === 1
            ? gt`Skip this row`
            : gt`Skip these ${{ count: one.rows.length }} rows`
        }
        disabled={busy}
        onPress={props.onSkip}
      />
    </ListSection>
  );
}

/** The first rows as they would be saved. */
function Preview({ check }: { readonly check: AvalonEngineTransferCheck }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const { preview } = check;
  if (preview.length === 0) return null;
  const words: Record<AvalonEngineTransferPreviewRow["status"], string> = {
    ok: gt({ context: "state of a row in an import" })`Ready`,
    skipped: gt({ context: "state of a row in an import" })`Skipped`,
    ask: gt({ context: "state of a row in an import" })`Choose`,
    problem: gt({ context: "state of a row in an import" })`Fix`,
  };
  const shown = all ? preview : preview.slice(0, PREVIEWED);
  return (
    <ListSection
      title={gt`What will be saved`}
      {...(preview.length < check.rows
        ? {
            footer: gt`These are from the first ${{ count: preview.length }} of ${{ all: check.rows }} rows.`,
          }
        : {})}
    >
      {shown.map((row) => {
        const [title, ...rest] = Object.entries(row.values).filter(([, value]) => value !== "");
        return (
          <ListRowLayout
            key={row.row}
            label={title?.[1] ?? gt`Row ${{ row: row.row }}`}
            detail={
              row.status === "ok" && row.joins !== undefined
                ? gt`With row ${{ row: row.joins }}`
                : words[row.status]
            }
            {...(rest.length === 0
              ? {}
              : {
                  description: rest
                    .map(
                      ([name, value]) =>
                        `${check.fields.find((one) => one.name === name)?.label ?? name}: ${value}`,
                    )
                    .join("\n"),
                })}
          />
        );
      })}
      {all || preview.length <= PREVIEWED ? null : (
        <ListActionRow
          tone="accent"
          label={gt`Show ${{ count: preview.length - PREVIEWED }} more`}
          onPress={() => setAll(true)}
        />
      )}
    </ListSection>
  );
}
