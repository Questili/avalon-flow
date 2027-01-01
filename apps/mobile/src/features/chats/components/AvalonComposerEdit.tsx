import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonMessageEdit } from "@t3tools/client-runtime/avalon/avalonOutbox";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type RefObject } from "react";
import { View } from "react-native";

import { ComposerEditor, type ComposerEditorSelection } from "../../../components/ComposerEditor";
import { ComposerSurface } from "../../../components/ComposerSurface";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { IconButton } from "../../../components/ui/IconButton";
import type { ComposerEditorHandle } from "../../../native/T3ComposerEditor.types";
import { useAvalonEditorSize } from "./useAvalonEditorSize";
import { useAvalonTextStacks } from "./avalonTextGrows";

/** A posted message of the viewer's own that the composer is changing in place of writing a new one. */
export interface AvalonComposerEditing {
  readonly messageId: string;
  /** Its words as posted. */
  readonly body: string;
  readonly saving: boolean;
  /** Why the last save failed; the changed words stay in the box. */
  readonly error: string | null;
  readonly onSave: (body: string) => void;
  /** Whether its words now differ from the posted ones. */
  readonly onTyped: (typed: boolean) => void;
  readonly onCancel: () => void;
}

/**
 * The composer while it edits a posted message: Cancel, the same text box, Save. Its words are its
 * own and never the chat's draft, which the composer still holds for when this ends.
 */
export function AvalonComposerEdit(props: {
  readonly editing: AvalonComposerEditing;
  readonly bottomInset: number;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly onFocusChange?: ((focused: boolean) => void) | undefined;
}) {
  const { editing, editorRef } = props;
  const gt = useGT();
  const m = useMessages();
  const size = useAvalonEditorSize();
  const stacks = useAvalonTextStacks();
  const [text, setText] = useState(editing.body);
  const [selection, setSelection] = useState<ComposerEditorSelection>({
    start: editing.body.length,
    end: editing.body.length,
  });
  // The newest words, for a save that first waits for the native field to hand over its last keys.
  const latest = useRef(editing.body);
  const flushing = useRef(false);
  const edit = avalonMessageEdit(editing.body, text);
  const error = edit.tooLong ?? editing.error;
  const save = async () => {
    if (editing.saving || flushing.current) return;
    flushing.current = true;
    await (editorRef.current?.flushPendingInput() ?? Promise.resolve()).finally(() => {
      flushing.current = false;
    });
    const { words, savable } = avalonMessageEdit(editing.body, latest.current);
    if (savable) editing.onSave(words);
  };
  const cancel = (
    <IconButton
      variant="tonal"
      icon="xmark"
      accessibilityLabel={gt`Cancel editing`}
      disabled={editing.saving}
      onPress={editing.onCancel}
    />
  );
  const box = (
    <View className="min-w-0 flex-1">
      <ComposerSurface
        animateLayout={false}
        style={{
          borderRadius: 24,
          borderCurve: "circular",
          overflow: "hidden",
          paddingVertical: 2,
        }}
      >
        <View className="min-h-11 justify-center px-4 py-1">
          <ComposerEditor
            ref={editorRef}
            draftKey={null}
            pasteContext={false}
            inlineTokens={false}
            multiline
            autoFocus
            value={text}
            placeholder={m(AVALON_CHAT_COPY.editMessage)}
            readOnly={editing.saving}
            selection={selection}
            onSelectionChange={setSelection}
            onSubmit={() => void save()}
            onChangeText={(next) => {
              latest.current = next;
              setText(next);
              editing.onTyped(next.trim() !== editing.body.trim());
            }}
            onFocus={() => props.onFocusChange?.(true)}
            onBlur={() => props.onFocusChange?.(false)}
            {...size}
          />
        </View>
      </ComposerSurface>
    </View>
  );
  const done = editing.saving ? (
    <View
      accessible
      accessibilityLabel={gt`Saving…`}
      accessibilityState={{ busy: true }}
      className="size-12 items-center justify-center rounded-full bg-secondary"
    >
      <AppActivityIndicator />
    </View>
  ) : (
    <IconButton
      variant="primary"
      icon="checkmark"
      accessibilityLabel={gt`Save`}
      disabled={!edit.savable}
      onPress={() => void save()}
    />
  );
  return (
    <View className="gap-2 px-3 pt-1.5" style={{ paddingBottom: props.bottomInset }}>
      {error === null ? null : (
        <View className="rounded-2xl bg-screen px-3.5 py-2">
          <Text
            textRole="footnote"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-danger-foreground"
          >
            {error}
          </Text>
        </View>
      )}
      {stacks ? (
        <>
          <View className="flex-row">{box}</View>
          <View className="flex-row items-end justify-between">
            {cancel}
            {done}
          </View>
        </>
      ) : (
        <View className="flex-row items-end gap-2">
          {cancel}
          {box}
          {done}
        </View>
      )}
    </View>
  );
}
