import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import {
  KIN_MANY_ALL,
  KIN_MANY_COPY,
  KIN_MANY_NONE,
  kinHeldLine,
  kinManyCount,
  kinManyNames,
  kinManySays,
  kinManyUndoSaid,
  makeKinEngineMany,
  useKinHeld,
  useKinMany,
  useKinManyForm,
  type KinMany,
  type KinManyChosen,
  type KinManySaved,
  type KinManyWay,
} from "@t3tools/client-runtime/kin/engine/many";
import { kinPickNear } from "@t3tools/client-runtime/kin/engine/picks";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import type { KinEngineManyPick } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { IconButton } from "../../../components/ui/IconButton";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { kinHaptics } from "../kinHaptics";
import { kinHookApp } from "../state/kinHookApp";
import { useKinHostAt } from "../state/useKinHost";
import { useKinCompanyCountry, useKinHomeCurrency } from "../state/useKinMoney";
import { useKinWorkDirectory, useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineFormField } from "./EngineFormFields";
import { engineLocale } from "./enginePage";
import { kinEngineFileChoices, sayKinEngineDone, useKinEngineChoices } from "./useKinEngine";

export const { manyCalls, stepNow, useMayChangeMany } = makeKinEngineMany(kinHookApp);

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;
/** On iOS a sheet's button loses its first tap to the closing keyboard with "handled". */
const TYPING = {
  keyboardShouldPersistTaps: "always",
  keyboardDismissMode: "on-drag",
  automaticallyAdjustKeyboardInsets: true,
} as const;

/** Says what was saved, with the one Undo that takes all of it back. */
export function useSaid(target: KinWorkTarget, after: () => void) {
  const m = useMessages();
  return (text: string, saved: KinManySaved) => {
    const { undo } = saved;
    kinHaptics.success();
    after();
    const back = async () => {
      if (undo === null) return;
      const said = kinManyUndoSaid(await undo(), m);
      after();
      sayKinEngineDone(target, said ?? m(KIN_MANY_COPY.putBack), null);
    };
    sayKinEngineDone(target, text, undo === null ? null : () => void back());
  };
}

/** Over the foot of a page while records of one of its lists are being chosen. */
export function EngineManyBar(props: {
  readonly chosen: KinManyChosen;
  /** Everything the list holds as it is narrowed now, on screen or not. */
  readonly total: number;
  readonly bottom: number;
  readonly onChoose: (chosen: KinManyChosen) => void;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { chosen, total } = props;
  const count = kinManyCount(chosen, total);
  const all = count === total;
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
                {m(KIN_MANY_COPY.chosen(count))}
              </Text>
            </View>
            <Button
              tone="text"
              size="compact"
              label={m(all ? KIN_MANY_COPY.selectNone : KIN_MANY_COPY.selectAll(total))}
              onPress={() => props.onChoose(all ? KIN_MANY_NONE : KIN_MANY_ALL)}
            />
          </View>
          <Button
            fullWidth
            tone="primary"
            label={m(KIN_MANY_COPY.change)}
            disabled={count === 0}
            onPress={props.onChange}
          />
        </View>
      </GlassSurface>
    </View>
  );
}

/** What a change would do, before it is saved: how many change, and which can't and why. */
function ManySays(props: {
  readonly many: Pick<KinMany, "check" | "checking">;
  readonly does: Parameters<typeof kinManySays>[1];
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
        {m(KIN_MANY_COPY.checking)}
      </Text>
    ) : null;
  const [lead, ...rest] = kinManySays(check, props.does, m);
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
            {`${m(KIN_MANY_COPY.cant(stay.count))} ${stay.say}`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {kinManyNames(stay, m)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** One change to all the chosen records: which one, its value, and what it would do. */
export function EngineManySheet(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly pick: KinEngineManyPick;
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
  const online = kinHostLink(useKinHostAt(environmentId)) === "connected";
  const currency = useKinHomeCurrency(target) ?? undefined;
  const country = useKinCompanyCountry(target);
  const { zone } = useKinWorkZone(target);
  const choices = useKinEngineChoices(target, props.space);
  const say = useSaid(target, props.onChanged);
  const form = useKinManyForm({
    orgId,
    pick,
    online,
    calls: manyCalls(environmentId),
    newId: kinHookApp.newId,
    context: { currency, m },
    onSaved: (saved) => {
      const said = form.way?.does === "remove" ? KIN_MANY_COPY.removed : KIN_MANY_COPY.saved;
      props.onSaved();
      say(m(said(saved.changes)), saved);
    },
  });
  const [choosing, setChoosing] = useState(true);
  const { check, options, way, ways } = form;
  const what = options?.ok === true ? options.value : null;
  const row = (one: KinManyWay) => (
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
  const saves = way?.does === "remove" ? KIN_MANY_COPY.remove : KIN_MANY_COPY.save;
  return (
    <Sheet
      title={m(
        what === null
          ? KIN_MANY_COPY.loadingTitle
          : KIN_MANY_COPY.title(
              what.count,
              (what.count === 1 ? what.one : what.many).toLocaleLowerCase(),
            ),
      )}
      dismissDisabled={form.saving}
      onClose={props.onClose}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT} {...TYPING}>
        {online ? null : <Notice message={m(KIN_ENGINE_PAGE_COPY.needsAConnection)} />}
        {options?.ok === false ? <Notice tone="danger" message={options.problem} /> : null}
        {form.problem === null ? null : <Notice tone="danger" message={form.problem} />}
        {what !== null && ways.length === 0 ? <Notice message={m(KIN_MANY_COPY.nothing)} /> : null}
        {choosing || way === null ? (
          <>
            {acts.length === 0 ? null : (
              <ListSection title={m(KIN_MANY_COPY.actions)}>{acts.map(row)}</ListSection>
            )}
            {fields.length === 0 ? null : (
              <ListSection title={m(KIN_MANY_COPY.fields)}>{fields.map(row)}</ListSection>
            )}
          </>
        ) : (
          <>
            <ListSection>
              <ListRow
                label={m(KIN_MANY_COPY.what)}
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
                  note={null}
                  currency={currency}
                  country={country}
                  disabled={form.saving}
                  autoFocus={false}
                  context={{
                    now: props.now,
                    zone: zone ?? undefined,
                    locale: engineLocale(locale),
                    m,
                  }}
                  // Adding a record belongs to that record's own form, not to a change to many.
                  choices={async (asked, text) => {
                    const near = kinPickNear(way.asks, form.draft, asked.name);
                    const found = await choices(asked, text, near);
                    return found === null ? null : { ...found, add: null };
                  }}
                  onAdd={() => undefined}
                  files={kinEngineFileChoices(target)}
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
              label={m(saves(check?.changes ?? what?.count ?? 0))}
              loading={form.saving}
              disabled={!online || check === null || check.changes === 0}
              onPress={() => void form.save()}
            />
          </>
        )}
      </SheetScrollView>
    </Sheet>
  );
}

/** What someone still looks after, in every Space the reader can open, and handing it all over. */
export function EngineHeldSection(props: {
  readonly target: KinWorkTarget;
  readonly person: string;
  /** Null for the reader's own. */
  readonly name: string | null;
}) {
  const { name, person, target } = props;
  const gt = useGT();
  const m = useMessages();
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const may = useMayChangeMany(target.environmentId);
  const [giving, setGiving] = useState(false);
  // These pages have no toast, and the section would leave with what it held, so it says it here.
  const [done, setDone] = useState<{
    readonly text: string;
    readonly undo: KinManySaved["undo"];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const { held, reread } = useKinHeld(manyCalls(target.environmentId), target.orgId, person);
  const back = async (undo: NonNullable<KinManySaved["undo"]>) => {
    setBusy(true);
    const said = kinManyUndoSaid(await undo(), m);
    setBusy(false);
    setDone({ text: said ?? m(KIN_MANY_COPY.putBack), undo: null });
    reread();
  };
  const line = held === null ? null : kinHeldLine(held, name, m);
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
            label={m(KIN_MANY_COPY.handOver)}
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
            kinHaptics.success();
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
  readonly target: KinWorkTarget;
  readonly person: string;
  readonly online: boolean;
  readonly line: string;
  readonly onSaved: (text: string, saved: KinManySaved) => void;
  readonly onClose: () => void;
}) {
  const { person, target } = props;
  const m = useMessages();
  const { people } = useKinWorkDirectory(target, true);
  const [to, setTo] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const many = useKinMany({
    orgId: target.orgId,
    pick: { _tag: "person", person },
    change: to === null ? null : { _tag: "give", to: to.id },
    online: props.online,
    calls: manyCalls(target.environmentId),
    newId: kinHookApp.newId,
    onSaved: (saved) => {
      props.onClose();
      props.onSaved(m(KIN_MANY_COPY.given(saved.changes, to?.name ?? "")), saved);
    },
  });
  const { check } = many;
  return (
    <Sheet title={m(KIN_MANY_COPY.handOver)} dismissDisabled={many.saving} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        <Text textRole="body" className="px-4 text-foreground">
          {props.line}
        </Text>
        {many.problem === null ? null : <Notice tone="danger" message={many.problem} />}
        <ListSection title={m(KIN_MANY_COPY.whoTakes)}>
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
          label={check === null ? m(KIN_MANY_COPY.handOver) : m(KIN_MANY_COPY.give(check.changes))}
          loading={many.saving}
          disabled={!props.online || check === null || check.changes === 0}
          onPress={() => void many.save()}
        />
      </SheetScrollView>
    </Sheet>
  );
}
