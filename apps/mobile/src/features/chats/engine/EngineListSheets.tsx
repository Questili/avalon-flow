import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  avalonRangeRead,
  avalonRangeText,
  avalonRangeUnread,
} from "@t3tools/client-runtime/avalon/engine/viewLook";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineColumn } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineSavedView } from "@t3tools/contracts/avalonEngineViews";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import { Button } from "../../../components/ui/Button";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { AvalonDayField } from "../components/AvalonDayField";
import { AvalonWorkTextField, useAvalonSheetDiscard } from "../components/AvalonWorkPieces";
import { AvalonWorkToggleRow } from "../components/AvalonWorkToggleRow";
import { AVALON_SHEET_TYPING } from "../components/AvalonSheetTyping";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import type { EngineListState } from "./EngineLists";
import {
  engineDayAfter,
  engineFilterOf,
  engineToggled,
  engineWithFilter,
  type EngineFilter,
} from "./engineQuery";
import { EngineRecordPick, type EnginePickedRecord } from "./EngineRecordPick";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** Keeps how a list looks now under a name, or renames a view already kept. */
export function EngineViewSheet(props: {
  readonly state: EngineListState;
  readonly view: AvalonEngineSavedView | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, view } = props;
  const [name, setName] = useState(view?.name ?? "");
  const [shared, setShared] = useState(view?.shared ?? false);
  const discard = useAvalonSheetDiscard(
    name.trim() !== (view?.name ?? "").trim() || shared !== (view?.shared ?? false),
  );
  const close = () => {
    state.clearSaveProblem();
    props.onClose();
  };
  const save = async () => {
    const kept = await state.saveView({
      ...(view === null ? {} : { id: view.id }),
      name: name.trim(),
      shared: state.canShare && shared,
    });
    if (kept !== null) close();
  };
  return (
    <Sheet
      title={view === null ? gt`Save view` : gt`Update view`}
      {...discard}
      dismissDisabled={state.saving}
      onClose={close}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT} {...AVALON_SHEET_TYPING}>
        {state.saveProblem === null ? null : <Notice tone="danger" message={state.saveProblem} />}
        <ListSection>
          <AvalonWorkTextField
            label={gt`Name`}
            value={name}
            maxLength={60}
            autoFocus
            placeholder={m(AVALON_ENGINE_PAGE_COPY.viewNameExample)}
            disabled={state.saving}
            onChangeText={setName}
          />
          {state.canShare ? (
            <AvalonWorkToggleRow
              label={gt`For everyone`}
              description={m(AVALON_ENGINE_PAGE_COPY.viewForAll)}
              value={shared}
              disabled={state.saving}
              onValueChange={setShared}
            />
          ) : null}
        </ListSection>
        <Button
          fullWidth
          tone="primary"
          label={gt`Save`}
          loading={state.saving}
          disabled={state.saving || name.trim() === ""}
          onPress={() => void save()}
        />
      </SheetScrollView>
    </Sheet>
  );
}

/** The records a linked column is narrowed to. Each tick shows at once in the list behind. */
export function EngineLinkFilterSheet(props: {
  readonly state: EngineListState;
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly column: AvalonEngineColumn;
  readonly kind: string;
  /** Names of what is picked, by id. */
  readonly names: ReadonlyMap<string, string>;
  readonly onPicked: (record: EnginePickedRecord) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { column, names, state } = props;
  const ids = (engineFilterOf(state.query, column.name)?.is ?? []).filter((id) => id !== null);
  return (
    <Sheet title={column.label} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT} {...AVALON_SHEET_TYPING}>
        <EngineRecordPick
          target={props.target}
          space={props.space}
          kind={props.kind}
          label={column.label}
          picked={ids.map((id) => ({ id, name: names.get(id) ?? gt`Chosen earlier` }))}
          onPick={(one) => {
            props.onPicked(one);
            state.setQuery(engineToggled(state.query, column.name, one.id));
          }}
        />
      </SheetScrollView>
    </Sheet>
  );
}

/** Words, an amount or days a column is narrowed to, which a menu has no room to ask for. */
export function EngineFilterSheet(props: {
  readonly state: EngineListState;
  readonly column: AvalonEngineColumn;
  readonly currency: string;
  readonly now: Date;
  readonly zone: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { column, now, state, zone } = props;
  const { name, label, type } = column;
  const held = engineFilterOf(state.query, name);
  const currency = type._tag === "money" ? (held?.currency ?? props.currency) : null;
  const [text, setText] = useState(held?.contains ?? "");
  const [least, setLeast] = useState(() => avalonRangeText(held?.min, currency, locale));
  const [most, setMost] = useState(() => avalonRangeText(held?.max, currency, locale));
  const [from, setFrom] = useState(held?.from ?? null);
  const [to, setTo] = useState(held?.before === undefined ? null : engineDayAfter(held.before, -1));
  const min = avalonRangeRead(least, currency, locale);
  const max = avalonRangeRead(most, currency, locale);
  const unread = avalonRangeUnread(least, min) || avalonRangeUnread(most, max);
  const crossed =
    (min !== undefined && max !== undefined && min > max) ||
    (from !== null && to !== null && from > to);
  const filter: Omit<EngineFilter, "name"> =
    type._tag === "date"
      ? {
          ...(from === null ? {} : { from }),
          ...(to === null ? {} : { before: engineDayAfter(to, 1) }),
        }
      : type._tag === "text"
        ? text.trim() === ""
          ? {}
          : { contains: text.trim() }
        : {
            ...(min === undefined ? {} : { min }),
            ...(max === undefined ? {} : { max }),
            ...(currency === null || (min === undefined && max === undefined) ? {} : { currency }),
          };
  const apply = () => {
    state.setQuery(
      engineWithFilter(state.query, name, Object.keys(filter).length === 0 ? null : filter),
    );
    props.onClose();
  };
  return (
    <Sheet
      title={
        currency === null || currency === AVALON_NO_CURRENCY ? label : `${label} (${currency})`
      }
      onClose={props.onClose}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT} {...AVALON_SHEET_TYPING}>
        <ListSection>
          {type._tag === "date" ? (
            <>
              <AvalonDayField
                label={gt`From`}
                day={from}
                zone={zone}
                now={now}
                none={gt`Any day`}
                onPick={setFrom}
              />
              <AvalonDayField
                label={gt`To`}
                day={to}
                zone={zone}
                now={now}
                none={gt`Any day`}
                onPick={setTo}
              />
            </>
          ) : type._tag === "text" ? (
            <AvalonWorkTextField
              label={gt`Contains`}
              value={text}
              maxLength={120}
              autoFocus
              onChangeText={setText}
            />
          ) : (
            <>
              <AvalonWorkTextField
                label={gt`At least`}
                value={least}
                keyboard="numbers"
                placeholder="0"
                autoFocus
                onChangeText={setLeast}
              />
              <AvalonWorkTextField
                label={gt`At most`}
                value={most}
                keyboard="numbers"
                onChangeText={setMost}
              />
            </>
          )}
        </ListSection>
        {unread ? (
          <Notice tone="danger" message={m(AVALON_ENGINE_COPY.typeANumber)} />
        ) : crossed ? (
          <Notice tone="danger" message={gt`The first is after the second.`} />
        ) : null}
        <Button
          fullWidth
          tone="primary"
          label={gt`Show these`}
          disabled={unread || crossed}
          onPress={apply}
        />
      </SheetScrollView>
    </Sheet>
  );
}
