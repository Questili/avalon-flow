import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";
import {
  AVALON_AGENT_PAGE,
  avalonInstructionsCount,
  avalonInstructionsDetail,
  avalonInstructionsEmpty,
  avalonInstructionsLabel,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_AGENT_INSTRUCTIONS_MAX } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { Textarea } from "../components/ui/textarea";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonAgentSection, AvalonAgentText } from "./AvalonLeadAccess";

/**
 * The signed-in person's own instructions for one agent, on its page for owners and teammates
 * alike. The host reads and writes only the caller's own.
 */
export function AvalonAgentInstructions(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly name: string;
  readonly retired?: boolean;
}) {
  const m = useMessages();
  const { environmentId, orgId, agentId, name } = props;
  const result = useAtomValue(
    avalonClient.instructions({ environmentId, input: { orgId, agentId } }),
  );
  const loaded = Option.getOrNull(AsyncResult.value(result));
  const save = useAtomCommand(avalonClient.instructionsSet, { reportFailure: false });
  const canSave = useAtomValue(avalonClient.instructionsSet.permissionAtom(environmentId));
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const body = loaded?.body ?? "";
  const over = draft !== null && draft.trim().length > AVALON_AGENT_INSTRUCTIONS_MAX;
  const discard = useAvalonFormDiscard(
    draft !== null && draft.trim() !== body.trim(),
    () => {
      setDraft(null);
      setProblem(null);
    },
    { saving: busy },
  );

  const write = async (text: string) => {
    setBusy(true);
    const outcome = await save({ environmentId, input: { orgId, agentId, body: text } });
    setBusy(false);
    if (AsyncResult.isFailure(outcome)) {
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_AGENT_PAGE.instructionsFailed,
          undefined,
          m,
        ),
      );
      return;
    }
    setProblem(null);
    setDraft(null);
  };

  if (loaded === null && AsyncResult.isFailure(result)) return null;
  const editable = canSave && props.retired !== true;
  return (
    <AvalonAgentSection
      title={AVALON_AGENT_PAGE.instructions}
      action={
        editable && draft === null && loaded !== null ? (
          <div className="flex gap-1">
            <Button size="xs" variant="ghost" onClick={() => setDraft(body)}>
              {AVALON_AGENT_PAGE.editCharacter}
            </Button>
            {body === "" ? null : (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void write("")}>
                {AVALON_AGENT_PAGE.clearInstructions}
              </Button>
            )}
          </div>
        ) : null
      }
    >
      <p className="text-xs text-muted-foreground">{avalonInstructionsDetail(name)}</p>
      {loaded === null ? (
        <div
          className="flex flex-col gap-2"
          role="status"
          aria-label={AVALON_AGENT_PAGE.instructionsLoading}
        >
          <Skeleton className="h-3.5 w-3/5" />
        </div>
      ) : draft !== null ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!over) void write(draft);
          }}
        >
          <Textarea
            aria-label={avalonInstructionsLabel(name)}
            rows={6}
            value={draft}
            disabled={busy}
            aria-invalid={over}
            onChange={(event) => setDraft(event.target.value)}
          />
          <p
            className={
              over ? "text-xs text-destructive-foreground" : "text-xs text-muted-foreground"
            }
          >
            {avalonInstructionsCount(draft.trim().length, AVALON_AGENT_INSTRUCTIONS_MAX)}
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || over}>
              {AVALON_AGENT_PAGE.saveInstructions}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={discard.close}
            >
              {AVALON_AGENT_PAGE.cancel}
            </Button>
          </div>
        </form>
      ) : body === "" ? (
        <p className="text-sm text-muted-foreground">{avalonInstructionsEmpty(name)}</p>
      ) : (
        <AvalonAgentText>
          <p className="whitespace-pre-line">{body}</p>
        </AvalonAgentText>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      {discard.ask}
    </AvalonAgentSection>
  );
}
