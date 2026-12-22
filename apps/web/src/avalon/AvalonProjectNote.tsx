import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_PROJECT_NOTE,
  AVALON_TASK_RECORD,
} from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_RECORD_COMMENT_MAX,
  type AvalonProjectNote,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { PencilIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { AvalonWorkSection } from "./AvalonWorkParts";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * A project's one "Note for every task": words its tasks show at the top of their Activity. The
 * owner level writes, rewrites or clears it here; everyone else who opens the project reads it.
 */
export function AvalonProjectNoteSection(
  props: AvalonWorkTarget & {
    readonly projectKey: AvalonRecordKey;
    readonly note: AvalonProjectNote | null;
    readonly canEdit: boolean;
    readonly onChanged: () => void;
  },
) {
  const m = useMessages();
  const save = useAtomCommand(avalonClient.workProjectNote, { reportFailure: false });
  const { canEdit } = props;
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One id per wording until the host takes it, so a retry after a dropped answer writes once.
  const request = useRef<{ readonly body: string; readonly id: string } | null>(null);
  const fieldId = useId();
  if (props.note === null && !canEdit) return null;
  const tooLong = draft !== null && draft.trim().length > AVALON_RECORD_COMMENT_MAX;

  const write = async (body: string) => {
    const words = body.trim();
    const id = request.current?.body === words ? request.current.id : randomUUID();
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
    <AvalonWorkSection
      title={AVALON_PROJECT_NOTE.title}
      action={
        !canEdit || draft !== null ? null : (
          <Button
            size="xs"
            variant="ghost"
            aria-label={`${AVALON_PROJECT_NOTE.edit} ${AVALON_PROJECT_NOTE.title}`}
            onClick={() => setDraft(props.note?.body ?? "")}
          >
            <PencilIcon />
            {AVALON_PROJECT_NOTE.edit}
          </Button>
        )
      }
    >
      {draft === null ? (
        <>
          <p
            className={
              props.note === null
                ? "text-sm text-muted-foreground"
                : "whitespace-pre-wrap wrap-break-word text-sm text-foreground"
            }
          >
            {props.note?.body ?? AVALON_PROJECT_NOTE.empty}
          </p>
          {props.note?.afterReading === undefined ? null : (
            <p className="text-xs text-muted-foreground">
              {m(AVALON_FILES.savedAfterReading(props.note.afterReading))}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{AVALON_PROJECT_NOTE.hint}</p>
        </>
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!tooLong) void write(draft);
          }}
        >
          <label htmlFor={fieldId} className="sr-only">
            {AVALON_PROJECT_NOTE.title}
          </label>
          <Textarea
            id={fieldId}
            autoFocus
            value={draft}
            placeholder={AVALON_PROJECT_NOTE.placeholder}
            onChange={(event) => setDraft(event.target.value)}
          />
          {tooLong || problem !== null ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {tooLong ? AVALON_TASK_RECORD.noteTooLong(AVALON_RECORD_COMMENT_MAX) : problem}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" size="xs" disabled={busy || tooLong} aria-busy={busy}>
              {AVALON_PROJECT_NOTE.save}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setProblem(null);
              }}
            >
              {AVALON_PROJECT_NOTE.cancel}
            </Button>
            {props.note === null ? null : (
              <Button
                type="button"
                size="xs"
                variant="ghost-destructive"
                disabled={busy}
                onClick={() => void write("")}
              >
                {AVALON_PROJECT_NOTE.clear}
              </Button>
            )}
          </div>
        </form>
      )}
    </AvalonWorkSection>
  );
}
