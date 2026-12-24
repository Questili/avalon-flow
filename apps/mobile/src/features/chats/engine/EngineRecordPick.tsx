import { avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useGT, useMessages } from "gt-react-native";
import { useRef } from "react";
import { type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { SearchField } from "../../../components/ui/SearchField";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { useAvalonEngineOptions } from "./useAvalonEngine";

export interface EnginePickedRecord {
  readonly id: string;
  readonly name: string;
}

/** Records of one kind, found by name on the host, with the picked ones ticked. */
export function EngineRecordPick(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly kind: string;
  /** What is being looked for, as the field that holds it is called. */
  readonly label: string;
  readonly picked: ReadonlyArray<EnginePickedRecord>;
  readonly disabled?: boolean;
  readonly onPick: (record: EnginePickedRecord) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const input = useRef<TextInputInstance>(null);
  const { label, picked } = props;
  const { more, none, options, retry, setText, text } = useAvalonEngineOptions(
    props.target,
    props.space,
    props.kind,
  );
  const held = new Set(picked.map((one) => one.id));
  const row = (one: EnginePickedRecord) => (
    <ListChoiceRow
      key={one.id}
      label={one.name}
      selected={held.has(one.id)}
      disabled={props.disabled === true}
      onPress={() => props.onPick(one)}
    />
  );
  // A ticked row stays where the finger found it; only one the host didn't list leads.
  const listed = new Set(options?.map((one) => one.id));
  const unlisted = picked.filter((one) => !listed.has(one.id));
  return (
    <View className="gap-3">
      <SearchField
        inputRef={input}
        autoFocus={false}
        accessibilityLabel={gt`Search ${{ field: label }}`}
        clearAccessibilityLabel={gt`Clear`}
        placeholder={gt`Search`}
        value={text}
        onChangeText={setText}
      />
      {options === undefined || unlisted.length === 0 ? null : (
        <ListSection>{unlisted.map(row)}</ListSection>
      )}
      {options === undefined ? (
        <View
          className="items-center py-4"
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={gt`Loading`}
        >
          <AppActivityIndicator />
        </View>
      ) : (
        <ListSection {...(more ? { footer: gt`Type a name to find the others.` } : {})}>
          {options === null ? (
            <ListActionRow
              tone="accent"
              label={avalonRetryText(gt`Couldn't load these.`, m)}
              onPress={retry}
            />
          ) : options.length === 0 ? (
            <ListRowLayout
              label={(text.trim() === "" ? none : null) ?? gt`Nothing found`}
              disabled
            />
          ) : (
            options.map(row)
          )}
        </ListSection>
      )}
    </View>
  );
}
