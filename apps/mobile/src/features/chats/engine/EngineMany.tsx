import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_MANY_ALL,
  AVALON_MANY_COPY,
  AVALON_MANY_NONE,
  avalonHeldLine,
  avalonManyCount,
  avalonManyLetsGo,
  avalonManyNames,
  avalonManySays,
  avalonManyUndoSaid,
  makeAvalonEngineMany,
  useAvalonHeld,
  useAvalonMany,
  useAvalonManyForm,
  type AvalonMany,
  type AvalonManyChosen,
  type AvalonManySaved,
  type AvalonManyWay,
} from "@t3tools/client-runtime/avalon/engine/many";
import {
  avalonFormOddDays,
  avalonLookNow,
  avalonOddDayAsk,
  avalonOddDaySays,
} from "@t3tools/client-runtime/avalon/engine/oddDays";
import { avalonPickNear } from "@t3tools/client-runtime/avalon/engine/picks";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonEngineManyPick } from "@t3tools/contracts/avalonEngineMany";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { IconButton } from "../../../components/ui/IconButton";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { useNowMinuteMs } from "../../../lib/clock";
import { AVALON_SHEET_TYPING } from "../components/AvalonSheetTyping";
import { avalonHaptics } from "../avalonHaptics";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonHostAt } from "../state/useAvalonHost";
import {
  useAvalonClosedDays,
  useAvalonCompanyCountry,
  useAvalonHomeCurrency,
} from "../state/useAvalonMoney";
import {
  useAvalonWorkDirectory,
  useAvalonWorkZone,
  type AvalonWorkTarget,
} from "../state/useAvalonWork";
import { EngineFormField, withEngineChoices } from "./EngineFormFields";
import { engineLocale } from "./enginePage";
import {
  avalonEngineFileChoices,
  sayAvalonEngineDone,
  useAvalonEngineChoices,
} from "./useAvalonEngine";

export const { manyCalls, stepNow, useMayChangeMany } = makeAvalonEngineMany(avalonHookApp);

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** Says what was saved, with the one Undo that takes all of it back. */
export function useSaid(target: AvalonWorkTarget, space: string | undefined, after: () => void) {
  const m = useMessages();
  return (text: string, saved: AvalonManySaved) => {
    const { undo } = saved;
    avalonHaptics.success();
    after();
    sayAvalonEngineDone(
      { ...target, space },
      text,
      undo &&
        (async () => {
          const said = avalonManyUndoSaid(await undo(), m);
          after();
          return said ?? m(AVALON_MANY_COPY.putBack);
        }),
    );
  };
}

/** Over the foot of a page while records of one of its lists are being chosen. */
export function EngineManyBar(props: {
  readonly chosen: AvalonManyChosen;
  /** Everything the list holds as it is narrowed now, on screen or not. */
  readonly total: number;
  readonly bottom: number;
  /** Disabled while the displayed list does not match the active query. */
  readonly disabled?: boolean;
  readonly onChoose: (chosen: AvalonManyChosen) => void;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { chosen, total } = props;
  const disabled = props.disabled === true;
  const count = avalonManyCount(chosen, total);
  const letsGo = avalonManyLetsGo(chosen, total);
  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      className="absolute right-4 left-4 z-[100]"
      style={{ bottom: props.bottom }}
    >
      <GlassSurface>
        <View className="gap-2 px-3 pt-2 pb-3">
          <View className="flex-row flex-wrap items-center gap-2">
            <IconButton icon="xmark" accessibilityLabel={gt`Cancel`} onPress={props.onClose} />
            <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
              <Text textRole="body" className="font-t3-medium text-foreground">
                {m(AVALON_MANY_COPY.chosen(count))}
              </Text>
            </View>
            <Button
              tone="text"
              size="compact"
              label={m(letsGo ? AVALON_MANY_COPY.selectNone : AVALON_MANY_COPY.selectAll(total))}
              disabled={disabled || total === 0}
              onPress={() => props.onChoose(letsGo ? AVALON_MANY_NONE : AVALON_MANY_ALL)}
            />
          </View>
          <Button
            fullWidth
            tone="primary"
            label={m(AVALON_MANY_COPY.change)}
            disabled={disabled || count === 0}
            onPress={props.onChange}
          />
        </View>
      </GlassSurface>
    </View>
  );
}

/** What a change would do, before it is saved: how many change, and which can't and why. */
function ManySays(props: {
  readonly many: Pick<AvalonMany, "check" | "checking">;
  readonly does: Parameters<typeof avalonManySays>[1];
}) {
  const m = useMessages();
  const { check, checking } = props.many;
  if (check === null)
    return checking ? (
      <Text
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className="px-4 text-foreground-muted"
      >
        {m(AVALON_MANY_COPY.checking)}
      </Text>
    ) : null;
  const [lead, ...rest] = avalonManySays(check, props.does, m);
  return (
    <View className="gap-3 px-4" accessibilityLiveRegion="polite">
      <Text textRole="body" className="font-t3-medium text-foreground">
        {lead}
      </Text>
      {rest.map((line) => (
        <Text key={line} textRole="footnote" className="text-foreground-muted">
          {line}
        </Text>
      ))}
      {check.stays.map((stay) => (
        <View key={stay.say} className="gap-1">
          <Text textRole="body" className="text-foreground">
            {`${m(AVALON_MANY_COPY.cant(stay.count))} ${stay.say}`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {avalonManyNames(stay, m)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** One change to all the chosen records: which one, its value, and what it would do. */
export function EngineManySheet(props: {
  readonly noticeSpace: string | undefined;
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly pick: AvalonEngineManyPick;
  readonly now: number;
  /** It was saved or taken back, so the lists behind are read again. */
  readonly onChanged: () => void;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const { pick, target } = props;
  const { environmentId, orgId } = target;
  const m = useMessages();
  const locale = useLocale();
  const online = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";
  const currency = useAvalonHomeCurrency(target) ?? undefined;
  const country = useAvalonCompanyCountry(target);
  const closed = useAvalonClosedDays(target);
  const { zone } = useAvalonWorkZone(target);
  const choices = useAvalonEngineChoices(target, props.space);
  const say = useSaid(target, props.noticeSpace, props.onChanged);
  const form = useAvalonManyForm({
    orgId,
    pick,
    online,
    calls: manyCalls(environmentId),
    newId: avalonHookApp.newId,
    context: { currency, m, locale },
    onSaved: (saved) => {
      const said = form.way?.does === "remove" ? AVALON_MANY_COPY.removed : AVALON_MANY_COPY.saved;
      props.onSaved();
      say(m(said(saved.changes)), saved);
    },
  });
  const [choosing, setChoosing] = useState(true);
  const { check, options, way, ways } = form;
  const what = options?.ok === true ? options.value : null;
  const row = (one: AvalonManyWay) => (
    <ListRow
      key={one.id}
      label={one.label}
      onPress={() => {
        form.pickWay(one.id);
        setChoosing(false);
      }}
    />
  );
  const acts = ways.filter((one) => one.does !== "set");
  const fields = ways.filter((one) => one.does === "set");
  const saves = way?.does === "remove" ? AVALON_MANY_COPY.remove : AVALON_MANY_COPY.save;
  const label = m(saves(check?.changes ?? what?.count ?? 0));
  const context = { now: props.now, zone: zone ?? undefined, locale: engineLocale(locale), m };
  const dayLook = avalonLookNow(context, useNowMinuteMs());
  const odd =
    way === null
      ? new Map<string, never>()
      : avalonFormOddDays(way, {}, form.draft, new Map(), dayLook);
  /** A day that may be a slip is asked about once, as on one record's own form. */
  const agreed = useRef<string | null>(null);
  /** Two quick taps bring up one question. */
  const asking = useRef(false);
  const save = () => {
    const ask = avalonOddDayAsk(odd, agreed.current, dayLook, label, {
      count: check?.changes ?? 0,
      what: (check?.changes === 1 ? what?.one : what?.many)?.toLocaleLowerCase() ?? "",
    });
    if (ask === null) return void form.save();
    if (asking.current) return;
    asking.current = true;
    void Dialog.confirm({
      title: ask.title,
      message: ask.detail,
      confirmText: ask.action,
      cancelText: ask.cancel,
      onConfirm: () => {
        asking.current = false;
        agreed.current = ask.key;
        void form.save();
      },
      onCancel: () => {
        asking.current = false;
      },
    });
  };
  return (
    <Sheet
      title={m(
        what === null
          ? AVALON_MANY_COPY.loadingTitle
          : AVALON_MANY_COPY.title(
              what.count,
              (what.count === 1 ? what.one : what.many).toLocaleLowerCase(),
            ),
      )}
      dismissDisabled={form.saving}
      onClose={props.onClose}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT} {...AVALON_SHEET_TYPING}>
        {online ? null : <Notice message={m(AVALON_ENGINE_PAGE_COPY.needsAConnection)} />}
        {options?.ok === false ? <Notice tone="danger" message={options.problem} /> : null}
        {form.problem === null ? null : <Notice tone="danger" message={form.problem} />}
        {what !== null && ways.length === 0 ? (
          <Notice message={m(AVALON_MANY_COPY.nothing)} />
        ) : null}
        {choosing || way === null ? (
          <>
            {acts.length === 0 ? null : (
              <ListSection title={m(AVALON_MANY_COPY.actions)}>{acts.map(row)}</ListSection>
            )}
            {fields.length === 0 ? null : (
              <ListSection title={m(AVALON_MANY_COPY.fields)}>{fields.map(row)}</ListSection>
            )}
          </>
        ) : (
          <>
            <ListSection>
              <ListRow
                label={m(AVALON_MANY_COPY.what)}
                detail={way.label}
                disabled={form.saving}
                onPress={() => setChoosing(true)}
              />
              {way.asks.map((field) => (
                <EngineFormField
                  key={`${way.id}:${field.name}`}
                  boxRef={() => undefined}
                  field={field}
                  value={form.draft[field.name] ?? ""}
                  problem={form.problems[field.name]}
                  note={
                    odd.has(field.name) ? avalonOddDaySays(odd.get(field.name)!, dayLook) : null
                  }
                  currency={currency}
                  country={country}
                  closed={closed}
                  disabled={form.saving}
                  autoFocus={false}
                  context={context}
                  // Adding a record belongs to that record's own form, not to a change to many.
                  choices={withEngineChoices(choices, async (asked, text) => {
                    const near = avalonPickNear(way.asks, form.draft, asked.name);
                    const found = await choices(asked, text, near);
                    return found === null ? null : { ...found, add: null };
                  })}
                  onAdd={() => undefined}
                  files={avalonEngineFileChoices(target)}
                  uploadFile={async () => ({ ok: true, files: [] })}
                  alone
                  onUploading={() => undefined}
                  onChange={(value) => form.put(field.name, value)}
                />
              ))}
            </ListSection>
            <ManySays many={form} does={way.does} />
            <Button
              fullWidth
              tone={way.does === "remove" ? "danger" : "primary"}
              label={label}
              loading={form.saving}
              disabled={!online || check === null || check.changes === 0}
              onPress={save}
            />
          </>
        )}
      </SheetScrollView>
    </Sheet>
  );
}

/** What someone still looks after, in every Space the reader can open, and handing it all over. */
export function EngineHeldSection(props: {
  readonly target: AvalonWorkTarget;
  readonly person: string;
  /** Null for the reader's own. */
  readonly name: string | null;
}) {
  const { name, person, target } = props;
  const gt = useGT();
  const m = useMessages();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const may = useMayChangeMany(target.environmentId);
  const [giving, setGiving] = useState(false);
  // These pages have no toast, and the section would leave with what it held, so it says it here.
  const [done, setDone] = useState<{
    readonly text: string;
    readonly undo: AvalonManySaved["undo"];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const { held, reread } = useAvalonHeld(manyCalls(target.environmentId), target.orgId, person);
  const back = async (undo: NonNullable<AvalonManySaved["undo"]>) => {
    setBusy(true);
    const said = avalonManyUndoSaid(await undo(), m);
    setBusy(false);
    setDone({ text: said ?? m(AVALON_MANY_COPY.putBack), undo: null });
    reread();
  };
  const line = held === null ? null : avalonHeldLine(held, name, m);
  const undo = done?.undo ?? null;
  return (
    <>
      {done === null ? null : (
        <ListSection>
          <View className="px-4 py-3" accessibilityLiveRegion="polite">
            <Text textRole="body" className="text-foreground">
              {done.text}
            </Text>
          </View>
          {undo === null ? null : (
            <View className="border-t border-border-subtle">
              <ListActionRow
                tone="accent"
                icon="arrow.uturn.backward"
                label={gt`Undo`}
                loading={busy}
                disabled={busy || !online}
                onPress={() => void back(undo)}
              />
            </View>
          )}
        </ListSection>
      )}
      {held === null || line === null ? null : (
        <ListSection title={line} footer={held.what}>
          <ListActionRow
            tone="accent"
            icon="arrow.right"
            label={m(AVALON_MANY_COPY.handOver)}
            disabled={!may || !online}
            onPress={() => setGiving(true)}
          />
        </ListSection>
      )}
      {giving && line !== null ? (
        <GiveSheet
          target={target}
          person={person}
          online={online}
          line={line}
          onSaved={(text, saved) => {
            avalonHaptics.success();
            setDone({ text, undo: saved.undo });
            reread();
          }}
          onClose={() => setGiving(false)}
        />
      ) : null}
    </>
  );
}

function GiveSheet(props: {
  readonly target: AvalonWorkTarget;
  readonly person: string;
  readonly online: boolean;
  readonly line: string;
  readonly onSaved: (text: string, saved: AvalonManySaved) => void;
  readonly onClose: () => void;
}) {
  const { person, target } = props;
  const m = useMessages();
  const { people } = useAvalonWorkDirectory(target, true);
  const [to, setTo] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const many = useAvalonMany({
    orgId: target.orgId,
    pick: { _tag: "person", person },
    change: to === null ? null : { _tag: "give", to: to.id },
    online: props.online,
    calls: manyCalls(target.environmentId),
    newId: avalonHookApp.newId,
    onSaved: (saved) => {
      props.onClose();
      props.onSaved(m(AVALON_MANY_COPY.given(saved.changes, to?.name ?? "")), saved);
    },
  });
  const { check } = many;
  return (
    <Sheet
      title={m(AVALON_MANY_COPY.handOver)}
      dismissDisabled={many.saving}
      onClose={props.onClose}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        <Text textRole="body" className="px-4 text-foreground">
          {props.line}
        </Text>
        {many.problem === null ? null : <Notice tone="danger" message={many.problem} />}
        <ListSection title={m(AVALON_MANY_COPY.whoTakes)}>
          {(people ?? [])
            .filter((one) => one.personId !== person)
            .map((one, at) => (
              <ListChoiceRow
                key={one.personId}
                label={one.displayName}
                separated={at > 0}
                selected={to?.id === one.personId}
                disabled={many.saving}
                onPress={() => setTo({ id: one.personId, name: one.displayName })}
              />
            ))}
        </ListSection>
        {to === null ? null : <ManySays many={many} does={{ give: to.name }} />}
        <Button
          fullWidth
          tone="primary"
          label={
            check === null ? m(AVALON_MANY_COPY.handOver) : m(AVALON_MANY_COPY.give(check.changes))
          }
          loading={many.saving}
          disabled={!props.online || check === null || check.changes === 0}
          onPress={() => void many.save()}
        />
      </SheetScrollView>
    </Sheet>
  );
}
