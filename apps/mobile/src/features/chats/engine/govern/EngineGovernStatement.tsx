import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  avalonOwnDay,
  avalonOwnNear,
  avalonOwnWords,
  useAvalonOwnStatement,
  type AvalonOwnLinesHow,
  type AvalonOwnStatement,
} from "@t3tools/client-runtime/avalon/engine/ownStatement";
import {
  avalonCurrenciesFound,
  avalonCurrencyChoices,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import type { AvalonEngineOwnLine } from "@t3tools/contracts/avalonEngineFeeds";
import { CommonActions, useNavigation } from "@react-navigation/native";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { useContentBottomInset } from "../../../../components/ui/useBarInset";
import { avalonHaptics } from "../../avalonHaptics";
import { AvalonCodeList } from "../../components/AvalonCountryPicker";
import { AvalonTickRow } from "../../components/AvalonTickRow";
import {
  AvalonFoldSection,
  AvalonWorkFrame,
  useAvalonAskBeforeDiscard,
} from "../../components/AvalonWorkPieces";
import { avalonHookApp } from "../../state/avalonHookApp";
import { useAvalonBottomInset } from "../../components/AvalonScrollView";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { EngineUnlock } from "../AvalonEngineImportScreen";
import { pickEngineImportFile } from "../engineImportFile";
import { engineLocale } from "../enginePage";
import { GovernNotice } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import { useAvalonEngineFeeds } from "./useAvalonEngineGovern";

/** A person picks what they paid for the company from their own statement. */
export function EngineGovernStatement(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly online: boolean;
}) {
  const { online } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const {
    feeds: _feeds,
    refresh: _refresh,
    ...acts
  } = useAvalonEngineFeeds(props.target, props.space, true);
  const locale = engineLocale(useLocale());
  const statement = useAvalonOwnStatement({
    calls: acts,
    newId: avalonHookApp.newId,
    locale,
  });
  const { file, locked, ask, read, count } = statement;
  const bottomInset = useAvalonBottomInset() + useContentBottomInset();
  const [opening, setOpening] = useState(false);
  const [topTick, setTopTick] = useState(0);
  const blocked = governBlocked({ ...acts, online });
  const leave = useAvalonAskBeforeDiscard(statement.typed);
  const said = (ok: boolean) => {
    if (ok) avalonHaptics.success();
    else avalonHaptics.error();
    // What was read, what stopped it and what was added are all said at the top.
    setTopTick((was) => was + 1);
  };
  const pick = async () => {
    acts.clear();
    setOpening(true);
    const chosen = await pickEngineImportFile(props.target.environmentId);
    setOpening(false);
    if (chosen._tag === "problem") return statement.fail(chosen.say);
    if (chosen._tag !== "file" || chosen.source._tag !== "file") return;
    said(await statement.choose({ name: chosen.name, data: chosen.source.data }));
  };
  const add = async () => {
    const added = await statement.add();
    if (added === null) return said(false);
    avalonHaptics.success();
    // What was just added is on show in the list they came from.
    const { routes, index } = navigation.getState() ?? { routes: [], index: 0 };
    const under = routes[index - 1];
    if (under?.name === "AvalonEngineManage")
      navigation.dispatch({ ...CommonActions.setParams({ added }), source: under.key });
    leave();
    navigation.goBack();
  };
  return (
    <AvalonWorkFrame
      title={m(AVALON_ENGINE_MAIL_COPY.pickFromStatement)}
      form
      onBack={() => navigation.goBack()}
      guardBack={statement.typed}
      showTop={topTick === 0 ? null : String(topTick)}
      {...(read === null || read.lines.length === 0
        ? {}
        : {
            footer: {
              bottomInset,
              node: (
                <View
                  className="gap-2 border-t border-border-subtle bg-screen px-4 pt-3"
                  style={{ paddingBottom: bottomInset + 12 }}
                >
                  <Button
                    fullWidth
                    tone="primary"
                    label={
                      count === 0
                        ? m(AVALON_ENGINE_MAIL_COPY.tickWhatToAdd)
                        : m(AVALON_ENGINE_MAIL_COPY.addPicked(count, statement.total))
                    }
                    loading={acts.busy}
                    disabled={blocked || !statement.ready}
                    onPress={() => void add()}
                  />
                  <Text textRole="footnote" className="text-center text-foreground-muted">
                    {m(AVALON_ENGINE_MAIL_COPY.addedAsYours)}
                  </Text>
                </View>
              ),
            },
          })}
    >
      <GovernNotice
        online={online}
        may={acts.may}
        problem={statement.problem ?? acts.problem}
        onDismiss={() => {
          acts.clear();
          statement.fail(null);
        }}
      />
      {read !== null ? (
        <Lines statement={statement} read={read} blocked={blocked} />
      ) : locked !== null && file !== null ? (
        <EngineUnlock
          name={file.name}
          wrong={locked.wrong}
          disabled={blocked}
          checking={acts.busy}
          onOpen={(password) => void statement.answer({ password }).then(said)}
          onCancel={statement.startOver}
        />
      ) : ask !== null ? (
        <Question
          ask={ask}
          blocked={blocked}
          onAnswer={(says) => void statement.answer(says).then(said)}
          onOther={statement.startOver}
        />
      ) : (
        <View className="gap-3">
          <Text textRole="body" className="px-2 text-foreground">
            {m(AVALON_ENGINE_MAIL_COPY.statementIntro)}
          </Text>
          <Button
            fullWidth
            tone="primary"
            icon="tray.and.arrow.down"
            label={m(
              acts.busy
                ? AVALON_ENGINE_MAIL_COPY.readingStatement
                : AVALON_ENGINE_IMPORT_COPY.chooseAFile,
            )}
            loading={opening || acts.busy}
            disabled={blocked || opening}
            onPress={() => void pick()}
          />
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {m(AVALON_ENGINE_MAIL_COPY.statementKinds)}
          </Text>
        </View>
      )}
    </AvalonWorkFrame>
  );
}

/** What the file leaves open, one thing at a time. */
function Question(props: {
  readonly ask: NonNullable<AvalonOwnStatement["ask"]>;
  readonly blocked: boolean;
  readonly onAnswer: (says: AvalonOwnLinesHow) => void;
  readonly onOther: () => void;
}) {
  const { ask, blocked, onAnswer } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const COPY = AVALON_ENGINE_MAIL_COPY;
  const answers: ReadonlyArray<{ readonly label: string; readonly says: AvalonOwnLinesHow }> =
    ask._tag === "dates"
      ? ask.days.map(({ order, day }) => ({
          label: avalonOwnDay(day, locale),
          says: { dates: order },
        }))
      : ask._tag === "way"
        ? [
            { label: m(COPY.paidIt), says: { way: "paid" } },
            { label: m(COPY.gotItBack), says: { way: "back" } },
          ]
        : [];
  return (
    <View className="gap-3">
      <Text textRole="body" className="px-2 text-foreground">
        {m(
          ask._tag === "dates"
            ? COPY.whichDay(ask.text)
            : ask._tag === "way"
              ? COPY.whichWay(ask.text)
              : COPY.whichCurrency,
        )}
      </Text>
      {ask._tag !== "currency" ? null : (
        <ListSection>
          <AvalonCodeList
            find={m(COPY.findCurrency)}
            clear={gt`Clear`}
            none={m(COPY.noCurrencyFound)}
            choices={(typed) => avalonCurrenciesFound(avalonCurrencyChoices(ask.first), typed)}
            chosen={() => false}
            onPick={({ code }) => {
              if (!blocked) onAnswer({ currency: code });
            }}
          />
        </ListSection>
      )}
      {answers.map(({ label, says }) => (
        <Button
          key={label}
          fullWidth
          tone="outline"
          label={label}
          disabled={blocked}
          onPress={() => onAnswer(says)}
        />
      ))}
      <Button
        fullWidth
        tone="secondary"
        label={m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
        disabled={blocked}
        onPress={props.onOther}
      />
    </View>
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
  const notes = [
    ...(read.rough === undefined ? [] : [m(AVALON_ENGINE_MAIL_COPY.roughNames)]),
    ...(read.balancesDiffer === undefined ? [] : [m(AVALON_ENGINE_MAIL_COPY.balancesDiffer)]),
    ...(read.left === undefined ? [] : [m(AVALON_ENGINE_MAIL_COPY.leftOut(read.left))]),
  ];
  const row = (line: AvalonEngineOwnLine, at: number) => (
    <Line key={line.n} line={line} statement={statement} blocked={blocked} separated={at > 0} />
  );
  const folded = (line: AvalonEngineOwnLine) => row(line, 1);
  return (
    <>
      <ListSection>
        <ListRowLayout
          icon="doc.text"
          label={statement.file?.name ?? ""}
          {...(notes.length === 0 ? {} : { description: notes.join("\n") })}
        />
        <ListActionRow
          tone="accent"
          label={m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
          disabled={blocked}
          onPress={statement.startOver}
        />
      </ListSection>
      {statement.late.size === 0 ? null : (
        <Notice
          icon="exclamationmark.triangle"
          message={m(AVALON_ENGINE_MAIL_COPY.countedMeanwhile)}
        />
      )}
      {read.lines.length === 0 ? (
        <EmptyState
          variant="plain"
          title={m(AVALON_ENGINE_MAIL_COPY.noPayments)}
          detail={m(AVALON_ENGINE_MAIL_COPY.noPaymentsDetail)}
        />
      ) : (
        <>
          {statement.open.length === 0 ? null : (
            <ListSection>
              {statement.open.map(row)}
              {more === 0 ? null : (
                <ListActionRow
                  tone="accent"
                  label={m(AVALON_ENGINE_MAIL_COPY.showMoreLines(Math.min(more, 50)))}
                  onPress={statement.showMore}
                />
              )}
            </ListSection>
          )}
          {groups.counted.length === 0 ? null : (
            <AvalonFoldSection
              title={m(AVALON_ENGINE_MAIL_COPY.alreadyAdded(groups.counted.length))}
              summary={null}
            >
              {groups.counted.map(folded)}
            </AvalonFoldSection>
          )}
          {groups.never.length === 0 ? null : (
            <AvalonFoldSection
              title={m(AVALON_ENGINE_MAIL_COPY.neverShops(groups.never.length))}
              summary={null}
            >
              {groups.never.map(folded)}
            </AvalonFoldSection>
          )}
          {groups.own.length === 0 ? null : (
            <AvalonFoldSection
              title={m(AVALON_ENGINE_MAIL_COPY.notPayments(groups.own.length))}
              summary={null}
            >
              {groups.own.map(folded)}
            </AvalonFoldSection>
          )}
        </>
      )}
    </>
  );
}

function Line(props: {
  readonly line: AvalonEngineOwnLine;
  readonly statement: AvalonOwnStatement;
  readonly blocked: boolean;
  readonly separated: boolean;
}) {
  const { line, statement } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const day = avalonOwnDay(line.day, locale);
  const near = avalonOwnNear(line, locale);
  const words = avalonOwnWords(line);
  const { also, like } = line;
  const isPicked = statement.isPicked(line);
  const isRefund = line.minor < 0 && line.own === undefined;
  return (
    <AvalonTickRow
      label={line.shop}
      amount={statement.money(line.minor)}
      also={also === undefined ? undefined : statement.money(also.minor, also.currency)}
      description={[
        [day, ...(isRefund ? [m(AVALON_ENGINE_MAIL_COPY.refund)] : [])].join(", "),
        ...(words === null ? [] : [words]),
        ...(line.maybe !== undefined
          ? [
              m(
                near === null
                  ? AVALON_ENGINE_MAIL_COPY.maybeThere
                  : AVALON_ENGINE_MAIL_COPY.maybeThisOne(near),
              ),
            ]
          : like === undefined
            ? []
            : [gt`Already there: ${{ title: like }}`]),
        ...(line.out === undefined ? [] : [m(AVALON_ENGINE_MAIL_COPY.tookOutBefore)]),
        ...(statement.late.has(line.n) ? [m(AVALON_ENGINE_MAIL_COPY.addedMeanwhile)] : []),
      ].join("\n")}
      selected={isPicked}
      separated={props.separated}
      disabled={props.blocked}
      onPress={() => statement.pick(line, !isPicked)}
    />
  );
}
