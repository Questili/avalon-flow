import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_PROJECT_NOTE,
  AVALON_TASK_RECORD,
} from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import { useMessages } from "gt-react-native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_RECORD_COMMENT_MAX,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonProjectNote,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useRef, useState } from "react";
import { TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListSection } from "../../../components/ui/ListSection";
import { uuidv4 } from "../../../lib/uuid";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { useAvalonAskBeforeDiscard } from "./AvalonWorkPieces";

/**
 * A project's one "Note for every task": its tasks show it at the top of their Activity. The
 * owner level writes, rewrites or clears it here; everyone else who opens the project reads it.
 */
export function AvalonProjectNoteSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly projectKey: AvalonRecordKey;
  readonly note: AvalonProjectNote | null;
  readonly canEdit: boolean;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const save = useAtomCommand(avalonClient.workProjectNote, { reportFailure: false });
  const [draft, setDraft] = useState<string | null>(null);
  useAvalonAskBeforeDiscard(draft !== null && draft.trim() !== (props.note?.body ?? "").trim());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One id per wording until the host takes it, so a retry after a dropped answer writes once.
  const request = useRef<{ readonly body: string; readonly id: string } | null>(null);
  if (props.note === null && !props.canEdit) return null;
  const tooLong = draft !== null && draft.trim().length > AVALON_RECORD_COMMENT_MAX;

  const write = async (body: string) => {
    const words = body.trim();
    const id = request.current?.body === words ? request.current.id : uuidv4();
    request.current = { body: words, id };
    setBusy(true);
    setProblem(null);
    const outcome = await save({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, key: props.projectKey, clientRequestId: id, body: words },
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome))
      return setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_PROJECT_NOTE.notSaved,
          undefined,
          m,
        ),
      );
    request.current = null;
    setDraft(null);
    props.onChanged();
  };

  return (
    <ListSection
      title={AVALON_PROJECT_NOTE.title}
      footer={AVALON_PROJECT_NOTE.hint}
      {...(!props.canEdit || draft !== null
        ? {}
        : {
            trailing: (
              <Button
                tone="text"
                size="compact"
                label={AVALON_PROJECT_NOTE.edit}
                accessibilityLabel={`${AVALON_PROJECT_NOTE.edit} ${AVALON_PROJECT_NOTE.title}`}
                onPress={() => setDraft(props.note?.body ?? "")}
              />
            ),
          })}
    >
      <View className="gap-2.5 px-4 py-3.5">
        {draft === null ? (
          <>
            <Text
              textRole="body"
              selectable
              className={props.note === null ? "text-foreground-muted" : "text-foreground"}
            >
              {props.note?.body ?? AVALON_PROJECT_NOTE.empty}
            </Text>
            {props.note?.afterReading === undefined ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {m(AVALON_FILES.savedAfterReading(props.note.afterReading))}
              </Text>
            )}
          </>
        ) : (
          <>
            <View className="items-start">
              <Button
                tone="text"
                size="compact"
                label={AVALON_PROJECT_NOTE.cancel}
                disabled={busy}
                onPress={() => {
                  setDraft(null);
                  setProblem(null);
                }}
              />
            </View>
            <TextInput
              accessibilityLabel={AVALON_PROJECT_NOTE.title}
              value={draft}
              editable={!busy}
              multiline
              autoFocus
              onChangeText={setDraft}
              placeholder={AVALON_PROJECT_NOTE.placeholder}
              placeholderTextColorClassName="accent-placeholder"
              className="min-h-20 font-sans text-base text-foreground"
            />
            {tooLong || problem !== null ? (
              <Text
                textRole="caption"
                accessibilityLiveRegion="polite"
                className="text-danger-foreground"
              >
                {tooLong ? AVALON_TASK_RECORD.noteTooLong(AVALON_RECORD_COMMENT_MAX) : problem}
              </Text>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              <Button
                tone="primary"
                size="compact"
                label={AVALON_PROJECT_NOTE.save}
                loading={busy}
                disabled={busy || tooLong}
                onPress={() => void write(draft)}
              />
              {props.note === null ? null : (
                <Button
                  tone="danger"
                  size="compact"
                  label={AVALON_PROJECT_NOTE.clear}
                  disabled={busy}
                  onPress={() => void write("")}
                />
              )}
            </View>
          </>
        )}
      </View>
    </ListSection>
  );
}
