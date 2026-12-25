import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import {
  useAvalonOwnStatement,
  type AvalonOwnStatement,
} from "@t3tools/client-runtime/avalon/engine/ownStatement";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { avalonDayName, type AvalonEngineOwnLine } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { avalonHaptics } from "../../avalonHaptics";
import { AvalonListPickRow } from "../../components/AvalonListPickRow";
import {
  AvalonFoldSection,
  AvalonWorkFrame,
  useAvalonAskBeforeDiscard,
} from "../../components/AvalonWorkPieces";
import { avalonHookApp } from "../../state/avalonHookApp";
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
  const { file, locked, days, read, count } = statement;
  const [opening, setOpening] = useState(false);
  const [topTick, setTopTick] = useState(0);
  const blocked = governBlocked({ ...acts, online });
  useAvalonAskBeforeDiscard(statement.typed);
  const said = (ok: boolean) => {
    if (ok) avalonHaptics.success();
    else avalonHaptics.error();
    // What was read, what stopped it and what was added are all said at the top.
    setTopTick((was) => was + 1);
  };
  const pick = async () => {
    acts.clear();
    setOpening(true);
    const chosen = await pickEngineImportFile();
    setOpening(false);
    if (chosen._tag === "problem") return statement.fail(chosen.say);
    if (chosen._tag !== "file" || chosen.source._tag !== "file") return;
    said(await statement.choose({ name: chosen.name, data: chosen.source.data }));
  };
  const add = () => void statement.add().then(said);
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
            confirm: {
              label: m(AVALON_ENGINE_MAIL_COPY.addCount(count)),
              onPress: add,
              loading: acts.busy,
              disabled: blocked || !statement.ready,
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
      {statement.added === null ? null : (
        <Notice
          icon="checkmark.circle"
          message={m(AVALON_ENGINE_MAIL_COPY.pickedAdded(statement.added))}
        />
      )}
      {read !== null ? (
        <Lines statement={statement} read={read} blocked={blocked} onAdd={add} />
      ) : locked !== null && file !== null ? (
        <EngineUnlock
          name={file.name}
          wrong={locked.wrong}
          disabled={blocked}
          checking={acts.busy}
          onOpen={(password) => void statement.answer({ password }).then(said)}
          onCancel={statement.startOver}
        />
      ) : days !== null ? (
        <View className="gap-3">
          <Text textRole="body" className="px-2 text-foreground">
            {m(AVALON_ENGINE_MAIL_COPY.whichDay(days.text))}
          </Text>
          {(["dmy", "mdy"] as const).map((dates) => (
            <Button
              key={dates}
              fullWidth
              tone="outline"
              label={avalonDayName(days[dates], locale)}
              disabled={blocked}
              onPress={() => void statement.answer({ dates }).then(said)}
            />
          ))}
          <Button
            fullWidth
            tone="secondary"
            label={m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
            disabled={blocked}
            onPress={statement.startOver}
          />
        </View>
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

function Lines(props: {
  readonly statement: AvalonOwnStatement;
  readonly read: NonNullable<AvalonOwnStatement["read"]>;
  readonly blocked: boolean;
  readonly onAdd: () => void;
}) {
  const { statement, read, blocked } = props;
  const { groups, more, count, total } = statement;
  const gt = useGT();
  const m = useMessages();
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
          description={read.check}
        />
        {read.currencies === undefined ? null : (
          <AvalonListPickRow
            labelFirst
            needs={gt`Choose`}
            label={m(AVALON_ENGINE_MAIL_COPY.whichCurrency)}
            shown={statement.currency}
            current={statement.currency}
            choices={read.currencies.map((code) => ({
              value: code,
              label: avalonCurrencyName(code),
            }))}
            disabled={blocked}
            onPick={(code) => {
              if (code !== null) statement.setCurrency(code);
            }}
          />
        )}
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
          <View className="gap-2">
            <Button
              fullWidth
              tone="primary"
              label={
                count === 0
                  ? m(AVALON_ENGINE_MAIL_COPY.tickWhatToAdd)
                  : m(AVALON_ENGINE_MAIL_COPY.addPicked(count, total))
              }
              disabled={blocked || !statement.ready}
              onPress={props.onAdd}
            />
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {m(AVALON_ENGINE_MAIL_COPY.addedAsYours)}
            </Text>
          </View>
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
  const day = avalonDayName(line.day, engineLocale(useLocale()));
  const { also, like } = line;
  const isPicked = statement.isPicked(line);
  return (
    <ListChoiceRow
      many
      label={line.shop}
      description={[
        [
          statement.money(line.minor),
          ...(also === undefined ? [] : [statement.money(also.minor, also.currency)]),
          day,
          ...(line.minor < 0 && line.own === undefined ? [m(AVALON_ENGINE_MAIL_COPY.refund)] : []),
        ].join(", "),
        ...(line.text === line.shop ? [] : [line.text]),
        ...(like === undefined ? [] : [gt`Already there: ${{ title: like }}`]),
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
