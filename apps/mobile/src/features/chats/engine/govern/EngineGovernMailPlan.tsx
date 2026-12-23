import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { KIN_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/kin/engine/mailCopy";
import { useNavigation } from "@react-navigation/native";
import { kinCurrencyName } from "@t3tools/client-runtime/kin/kinCurrency";
import {
  KIN_MAIL_CURRENCIES,
  KIN_MAIL_HOWS,
  KIN_MAIL_PARTS,
  KIN_MAIL_WORDS_MOST,
  kinMailReadOf,
  useKinMailPlan,
  type KinMailActs,
  type KinMailField,
  type KinMailHow,
  type KinMailPlan,
  kinMailCame,
} from "@t3tools/client-runtime/kin/engine/mailPlan";
import type {
  KinEngineCard,
  KinEngineFeed,
  KinEngineFeedPart,
  KinEngineFeedRead,
  KinEngineFeedSample,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { KinListPickRow } from "../../components/KinListPickRow";
import {
  KinFoldRow,
  KinWorkFrame,
  KinWorkTextField,
  useKinAskBeforeDiscard,
} from "../../components/KinWorkPieces";
import { kinHaptics } from "../../kinHaptics";
import { useKinHomeCurrency } from "../../state/useKinMoney";
import type { KinWorkTarget } from "../../state/useKinWork";
import { engineLocale } from "../enginePage";
import { GovernGap, GovernNotice, GovernPage } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import { useKinEngineFeeds } from "./useKinEngineGovern";

const SENDERS_SHOWN = 5;

interface PlanProps {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly kinds: KinEngineCard["kinds"];
  /** The feed it changes, or `new`. */
  readonly feed: string;
  readonly online: boolean;
}

/** How one sender's mail is read into records: tried on their real mail, then turned on. */
export function EngineGovernMailPlan(props: PlanProps) {
  const { target, online } = props;
  const gt = useGT();
  const m = useMessages();
  const { feeds, refresh, ...acts } = useKinEngineFeeds(target, props.space);
  const ready = feeds._tag === "ready" ? feeds.value : null;
  const [first, setFirst] = useState<KinEngineFeed | null>(null);
  const found = ready?.feeds.find((one) => one.feedId === props.feed);
  if (first === null && found !== undefined) setFirst(found);
  // What is being changed stays put while the list behind it is read again.
  const feed = first ?? found ?? null;
  if (feeds._tag !== "ready" && feed === null)
    return (
      <GovernPage
        title={gt({ context: "tab, mail that becomes records of a Space" })`From mail`}
        spaceName={props.spaceName}
        refresh={refresh}
      >
        {() => <GovernGap target={target} state={feeds} online={online} onRetry={refresh} />}
      </GovernPage>
    );
  if (feed === null && props.feed !== "new")
    return (
      <GovernPage
        title={gt({ context: "tab, mail that becomes records of a Space" })`From mail`}
        spaceName={props.spaceName}
        refresh={refresh}
      >
        {() => (
          <EmptyState
            variant="plain"
            title={m(KIN_ENGINE_PAGE_COPY.gone)}
            detail={gt`Its mail no longer becomes records.`}
          />
        )}
      </GovernPage>
    );
  return <Plan {...props} plan={feed} senders={ready?.senders ?? []} acts={acts} />;
}

function Plan(
  props: PlanProps & {
    readonly plan: KinEngineFeed | null;
    readonly senders: ReadonlyArray<string>;
    readonly acts: KinMailActs;
  },
) {
  const { target, kinds, online, acts, plan: feed } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const mail = useKinMailPlan({
    space: props.space,
    kinds,
    feed,
    acts,
    onDone: () => {
      leave();
      navigation.goBack();
    },
  });
  const leave = useKinAskBeforeDiscard(mail.typed);
  const [topTick, setTopTick] = useState(0);
  const { shown, kind } = mail;
  const blocked = governBlocked({ ...acts, online });
  const said = (ok: boolean) => {
    if (ok) return kinHaptics.success();
    kinHaptics.error();
    setTopTick((count) => count + 1);
  };
  const look = () => void mail.look().then(said);
  const askOn = () =>
    void Dialog.confirm({
      title: m(KIN_ENGINE_MAIL_COPY.turnOnMailFrom(mail.plan.address)),
      message:
        shown?.samples.length === 0
          ? m(KIN_ENGINE_MAIL_COPY.turnOnUntried)
          : m(KIN_ENGINE_MAIL_COPY.turnOnTried),
      confirmText: gt({ context: "button, starts making records from mail" })`Turn on`,
      onConfirm: () => void mail.keep(true).then(said),
    });
  return (
    <KinWorkFrame
      title={feed === null ? m(KIN_ENGINE_MAIL_COPY.addASender) : feed.plan.address}
      form
      onBack={() => navigation.goBack()}
      guardBack={mail.typed}
      showTop={topTick === 0 ? null : String(topTick)}
    >
      <GovernNotice online={online} may={acts.may} problem={acts.problem} onDismiss={acts.clear} />
      <ListSection title={gt`Which mail`}>
        {feed === null ? (
          <Address mail={mail} senders={props.senders} disabled={acts.busy} />
        ) : (
          <ListRowLayout label={gt`Sender's address`} description={mail.address} />
        )}
        <KinWorkTextField
          label={m(KIN_ENGINE_MAIL_COPY.onlyWhenTheSubjectHas)}
          hint={m(KIN_ENGINE_MAIL_COPY.takesEveryMail)}
          value={mail.subject}
          maxLength={120}
          disabled={acts.busy}
          onChangeText={mail.setSubject}
        />
        <KinListPickRow
          labelFirst
          needs={gt`Pick one`}
          label={m(KIN_ENGINE_MAIL_COPY.eachOneBecomes)}
          shown={kinds.find((one) => one.kind === kind)?.one ?? null}
          current={kind}
          choices={kinds.map((one) => ({ value: one.kind, label: one.one }))}
          disabled={acts.busy}
          onPick={(next) => {
            if (next !== null) mail.setKind(next);
          }}
        />
      </ListSection>
      {shown === null ? (
        <Button
          fullWidth
          tone="primary"
          label={m(KIN_ENGINE_MAIL_COPY.showItsMail)}
          loading={acts.busy}
          disabled={blocked || mail.plan.address === "" || kind === ""}
          onPress={look}
        />
      ) : (
        <>
          <Fields target={target} mail={mail} disabled={acts.busy} />
          <Button
            fullWidth
            tone={mail.current ? "secondary" : "primary"}
            label={m(KIN_ENGINE_MAIL_COPY.tryItOnItsMail)}
            loading={acts.busy}
            disabled={blocked || !mail.reading}
            onPress={look}
          />
          <Tried mail={mail} samples={shown.samples} />
          <View className="gap-3">
            <Button
              fullWidth
              tone="primary"
              label={gt({ context: "button, starts making records from mail" })`Turn on`}
              disabled={blocked || !mail.ready}
              onPress={askOn}
            />
            <Button
              fullWidth
              tone="secondary"
              label={m(KIN_ENGINE_MAIL_COPY.saveForLater)}
              disabled={blocked || !mail.ready}
              onPress={() => void mail.keep(false).then(said)}
            />
            {mail.ready ? null : (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {m(KIN_ENGINE_MAIL_COPY.tryFirst)}
              </Text>
            )}
          </View>
        </>
      )}
    </KinWorkFrame>
  );
}

/** The address, and those who wrote to the company that it could be. */
function Address(props: {
  readonly mail: KinMailPlan;
  readonly senders: ReadonlyArray<string>;
  readonly disabled: boolean;
}) {
  const { mail } = props;
  const gt = useGT();
  const typed = mail.address.trim().toLowerCase();
  const like = props.senders.some((one) => one.toLowerCase() === typed)
    ? []
    : props.senders.filter((one) => one.toLowerCase().includes(typed));
  const more = like.length - SENDERS_SHOWN;
  return (
    <>
      <KinWorkTextField
        label={gt`Sender's address`}
        value={mail.address}
        keyboard="email"
        maxLength={254}
        disabled={props.disabled}
        onChangeText={mail.setAddress}
      />
      {like.slice(0, SENDERS_SHOWN).map((one) => (
        <ListActionRow
          key={one}
          icon="envelope"
          tone="accent"
          label={one}
          disabled={props.disabled}
          onPress={() => mail.setAddress(one)}
        />
      ))}
      {more > 0 ? (
        <ListRowLayout
          label={gt`${{ count: more }} more. Type part of the address to find one.`}
          disabled
        />
      ) : null}
    </>
  );
}

function Fields(props: {
  readonly target: KinWorkTarget;
  readonly mail: KinMailPlan;
  readonly disabled: boolean;
}) {
  const { mail, disabled } = props;
  const gt = useGT();
  const m = useMessages();
  const { asks, written, setWritten } = mail;
  const needs = gt`Choose`;
  const marks = { ".": gt`Dot (1,234.50)`, ",": gt`Comma (1.234,50)` };
  const dates = {
    dmy: m(KIN_ENGINE_MAIL_COPY.dayFirst),
    mdy: m(KIN_ENGINE_MAIL_COPY.monthFirst),
    ymd: gt`Year first (YYYY-MM-DD)`,
  };
  return (
    <ListSection title={m(KIN_ENGINE_MAIL_COPY.whereEachFieldComesFrom)}>
      {mail.fields.map((field) => (
        <FieldRead
          key={field.name}
          field={field}
          read={mail.reads[field.name] ?? null}
          disabled={disabled}
          onRead={(next) => mail.read(field.name, next)}
        />
      ))}
      {mail.gone.map(({ field }) => (
        <ListActionRow
          key={field}
          icon="xmark"
          tone="danger"
          label={gt`Remove it`}
          description={gt`“${{ field }}” is no longer in this Space.`}
          disabled={disabled}
          onPress={() => mail.read(field, null)}
        />
      ))}
      {asks.currency ? (
        <CurrencyRow
          target={props.target}
          needs={needs}
          current={written.currency ?? null}
          disabled={disabled}
          onPick={(currency) => setWritten({ currency })}
        />
      ) : null}
      {asks.decimalMark ? (
        <KinListPickRow
          labelFirst
          needs={needs}
          label={gt`Decimal mark`}
          shown={written.decimalMark === undefined ? null : marks[written.decimalMark]}
          current={written.decimalMark ?? null}
          choices={[
            { value: ".", label: marks["."] },
            { value: ",", label: marks[","] },
          ]}
          disabled={disabled}
          onPick={(mark) => setWritten({ decimalMark: mark === "," ? "," : "." })}
        />
      ) : null}
      {asks.dateFormat ? (
        <KinListPickRow
          labelFirst
          needs={needs}
          label={gt`Date format`}
          shown={written.dateFormat === undefined ? null : dates[written.dateFormat]}
          current={written.dateFormat ?? null}
          choices={[
            { value: "dmy", label: dates.dmy },
            { value: "mdy", label: dates.mdy },
          ]}
          disabled={disabled}
          onPick={(format) => setWritten({ dateFormat: format === "mdy" ? "mdy" : "dmy" })}
        />
      ) : null}
    </ListSection>
  );
}

const OTHER = "other";

/** The company's own currency first; any other by its code, since a menu can't hold them all. */
function CurrencyRow(props: {
  readonly target: KinWorkTarget;
  readonly needs: string;
  readonly current: string | null;
  readonly disabled: boolean;
  readonly onPick: (currency: string) => void;
}) {
  const { current } = props;
  const gt = useGT();
  const m = useMessages();
  const home = useKinHomeCurrency(props.target);
  const other = () =>
    Dialog.prompt({
      title: gt`Another currency`,
      message: gt`Its three-letter code, such as USD.`,
      initialValue: "",
      confirmText: gt`Choose`,
      onConfirm: (typed) => {
        const code = typed.trim().toUpperCase();
        if (KIN_MAIL_CURRENCIES.includes(code)) return props.onPick(code);
        Dialog.alert(gt`No currency has the code “${{ code }}”`);
      },
    });
  const codes = new Set([home, current].flatMap((one) => (one == null ? [] : [one])));
  return (
    <KinListPickRow
      labelFirst
      needs={props.needs}
      label={m(KIN_ENGINE_MAIL_COPY.currencyWhenUnsaid)}
      shown={current}
      current={current}
      choices={[
        ...[...codes].map((code) => ({ value: code, label: kinCurrencyName(code) })),
        { value: OTHER, label: gt`Another currency…` },
      ]}
      disabled={props.disabled}
      onPick={(code) => (code === OTHER ? other() : code === null ? undefined : props.onPick(code))}
    />
  );
}

interface ReadProps<R extends KinEngineFeedRead | null> {
  readonly field: KinMailField;
  readonly read: R;
  readonly disabled: boolean;
  readonly onRead: (read: KinEngineFeedRead | null) => void;
}
type ReadOf<Tag extends KinEngineFeedRead["_tag"]> = Extract<
  KinEngineFeedRead,
  { readonly _tag: Tag }
>;

/** One field: left empty, always the same, a part of the mail, or a value picked by its words. */
function FieldRead(props: ReadProps<KinEngineFeedRead | null>) {
  const { field, read, disabled, onRead } = props;
  const gt = useGT();
  const m = useMessages();
  const { label } = field;
  const how: KinMailHow = read?._tag ?? "none";
  const hows: Record<KinMailHow, string> = {
    none: gt`Leave empty`,
    from: m(KIN_ENGINE_MAIL_COPY.readFromTheMail),
    words: m(KIN_ENGINE_MAIL_COPY.chooseByWords),
    always: m(KIN_ENGINE_MAIL_COPY.alwaysTheSame),
  };
  return (
    <>
      <KinListPickRow
        labelFirst
        needs={hows.none}
        label={field.need && !field.hasStart ? gt`${{ label }} (needed)` : label}
        shown={hows[how]}
        current={how}
        choices={KIN_MAIL_HOWS.map((one) => ({ value: one, label: hows[one] }))}
        disabled={disabled}
        onPick={(next) => {
          const found = KIN_MAIL_HOWS.find((one) => one === next);
          if (found !== undefined) onRead(kinMailReadOf(found));
        }}
      />
      {read === null ? null : (
        <View className="pl-4">
          {read._tag === "always" ? (
            <Meaning
              field={field}
              name={gt`Value of ${{ label }}`}
              value={read.value}
              disabled={disabled}
              onValue={(value) => onRead({ _tag: "always", value })}
            />
          ) : read._tag === "from" ? (
            <FromMail {...props} read={read} />
          ) : (
            <ByWords {...props} read={read} />
          )}
        </View>
      )}
    </>
  );
}

function PartOf(props: {
  readonly part: KinEngineFeedPart;
  readonly disabled: boolean;
  readonly onPart: (part: KinEngineFeedPart) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const parts: Record<KinEngineFeedPart, string> = {
    text: m(KIN_ENGINE_MAIL_COPY.textOfTheMail),
    subject: gt({ context: "part of a mail" })`Subject`,
    sender: gt`Sender's name`,
    address: gt`Sender's address`,
    received: m(KIN_ENGINE_MAIL_COPY.dateItCame),
  };
  return (
    <KinListPickRow
      labelFirst
      needs={parts.text}
      label={gt`Part of the mail`}
      shown={parts[props.part]}
      current={props.part}
      choices={KIN_MAIL_PARTS.map((one) => ({ value: one, label: parts[one] }))}
      disabled={props.disabled}
      onPick={(next) => {
        const found = KIN_MAIL_PARTS.find((one) => one === next);
        if (found !== undefined) props.onPart(found);
      }}
    />
  );
}

function FromMail({ field, read, disabled, onRead }: ReadProps<ReadOf<"from">>) {
  const gt = useGT();
  const m = useMessages();
  return (
    <>
      <PartOf part={read.part} disabled={disabled} onPart={(part) => onRead({ ...read, part })} />
      <KinWorkTextField
        label={gt`Words before ${{ label: field.label }}`}
        placeholder={m(KIN_ENGINE_MAIL_COPY.comesAfter)}
        value={read.after ?? ""}
        keyboard="plain"
        maxLength={120}
        disabled={disabled}
        onChangeText={(after) => onRead({ ...read, after })}
      />
      <KinWorkTextField
        label={gt`Words after ${{ label: field.label }}`}
        placeholder={m(KIN_ENGINE_MAIL_COPY.endsBefore)}
        value={read.before ?? ""}
        keyboard="plain"
        maxLength={120}
        disabled={disabled}
        onChangeText={(before) => onRead({ ...read, before })}
      />
    </>
  );
}

function ByWords({ field, read, disabled, onRead }: ReadProps<ReadOf<"words">>) {
  const gt = useGT();
  const m = useMessages();
  const { pick } = read;
  const put = (at: number, next: Partial<(typeof pick)[number]>) =>
    onRead({ ...read, pick: pick.map((old, place) => (place === at ? { ...old, ...next } : old)) });
  return (
    <>
      <PartOf part={read.part} disabled={disabled} onPart={(part) => onRead({ ...read, part })} />
      {pick.map(({ has, means }, at) => (
        // oxlint-disable-next-line react/no-array-index-key -- a line is its place until it is written.
        <View key={at}>
          <KinWorkTextField
            label={m(KIN_ENGINE_MAIL_COPY.whenItSays)}
            value={has}
            keyboard="plain"
            maxLength={120}
            disabled={disabled}
            {...(pick.length === 1
              ? {}
              : {
                  remove: {
                    label: gt`Remove line ${{ line: at + 1 }}`,
                    onPress: () =>
                      onRead({ ...read, pick: pick.filter((_, place) => place !== at) }),
                  },
                })}
            onChangeText={(text) => put(at, { has: text })}
          />
          <Meaning
            field={field}
            name={gt`${{ label: field.label }} is`}
            value={means}
            disabled={disabled}
            onValue={(value) => put(at, { means: value })}
          />
        </View>
      ))}
      {pick.length >= KIN_MAIL_WORDS_MOST ? (
        <ListRowLayout
          label={gt`${{ most: KIN_MAIL_WORDS_MOST }} lines is the most there can be.`}
          disabled
        />
      ) : (
        <ListActionRow
          icon="plus"
          tone="accent"
          label={gt`Add words`}
          disabled={disabled}
          onPress={() => onRead({ ...read, pick: [...pick, { has: "", means: "" }] })}
        />
      )}
    </>
  );
}

/** A value written by hand, or picked when the field only takes some. */
function Meaning(props: {
  readonly field: KinMailField;
  readonly name: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onValue: (value: string) => void;
}) {
  const gt = useGT();
  const { choices } = props.field;
  return choices === undefined ? (
    <KinWorkTextField
      label={props.name}
      value={props.value}
      maxLength={400}
      disabled={props.disabled}
      onChangeText={props.onValue}
    />
  ) : (
    <KinListPickRow
      labelFirst
      needs={gt`Pick one`}
      label={props.name}
      shown={props.value === "" ? null : props.value}
      current={props.value === "" ? null : props.value}
      choices={choices.map((one) => ({ value: one.label, label: one.label }))}
      disabled={props.disabled}
      onPick={(next) => props.onValue(next ?? "")}
    />
  );
}

/** The sender's newest mail beside what each would become, or why it would wait. */
function Tried(props: {
  readonly mail: KinMailPlan;
  readonly samples: ReadonlyArray<KinEngineFeedSample>;
}) {
  const { mail, samples } = props;
  const m = useMessages();
  const read = mail.current && mail.reading;
  return (
    <View className="gap-5">
      <ListSection title={m(KIN_ENGINE_MAIL_COPY.newestAsRead)}>
        {!mail.current && mail.reading ? (
          <ListRowLayout label={m(KIN_ENGINE_MAIL_COPY.changedTryAgain)} />
        ) : null}
        {read
          ? mail.shown?.problems.map(({ say }) => (
              <ListRowLayout key={say} icon="exclamationmark.triangle" label={say} />
            ))
          : null}
        {samples.length === 0 ? (
          <ListRowLayout label={m(KIN_ENGINE_MAIL_COPY.noMailToTry)} />
        ) : null}
        {samples.map((sample, at) => (
          // oxlint-disable-next-line react/no-array-index-key -- two mails can be word for word the same.
          <Sample key={at} sample={sample} fields={mail.fields} read={read} />
        ))}
      </ListSection>
    </View>
  );
}

function Sample(props: {
  readonly sample: KinEngineFeedSample;
  readonly fields: ReadonlyArray<KinMailField>;
  readonly read: boolean;
}) {
  const { sample, read } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const filled = props.fields.filter((field) => (sample.values[field.name] ?? "") !== "");
  return (
    <>
      <KinFoldRow
        title={sample.subject || gt`(no subject)`}
        summary={kinMailCame(sample.received, locale)}
      >
        <View className="px-4 pb-3">
          <Text textRole="footnote" selectable className="text-foreground">
            {sample.text}
          </Text>
        </View>
      </KinFoldRow>
      {!read ? null : (
        <View className="pl-4">
          {filled.map((field) => (
            <View key={field.name} className="gap-1 px-4 py-2">
              <Text textRole="footnote" className="text-foreground-muted">
                {field.label}
              </Text>
              <Text textRole="body" selectable className="text-foreground">
                {sample.values[field.name]}
              </Text>
            </View>
          ))}
          {sample.problems.map(({ field, label, say }) => (
            <ListRowLayout
              key={`${field ?? ""}:${say}`}
              icon="exclamationmark.triangle"
              label={label === undefined ? say : `${label}: ${say}`}
            />
          ))}
          {sample.same.map((record) => (
            <ListRowLayout
              key={record.id}
              icon="exclamationmark.triangle"
              label={m(KIN_ENGINE_MAIL_COPY.looksLike(record.title))}
            />
          ))}
        </View>
      )}
    </>
  );
}
