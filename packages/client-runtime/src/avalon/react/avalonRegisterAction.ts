import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonSpaceActionConfirm,
  AvalonSpaceValue,
  AvalonSpaceValues,
} from "@t3tools/contracts";
import { useRef, useState } from "react";

import { avalonListSend, avalonMoneyDraft } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonSpaceDisplay } from "../avalonSpaceDisplay.ts";
import type { AvalonRegisterCommands } from "../avalonSpaceRecordActions.ts";
import { AVALON_UI_COPY, type AvalonChangeReview } from "../avalonUiRuntime.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

type Review = Pick<AvalonChangeReview, "record" | "changes"> & {
  readonly input: AvalonSpaceActionConfirm;
};

/** Mount per opened record revision. Never rebase a held action onto a newer row. */
export function useAvalonRegisterAction<R, E>(
  app: AvalonHookApp<R, E>,
  kit: Pick<AvalonSpaceDisplay, "view" | "text"> & { m: (message: string) => string },
  commands: AvalonRegisterCommands,
) {
  const { avalonClient, registry } = app;
  const { environmentId, input, row } = commands;
  const permitted = useAtomValue(avalonClient.spaceProposeAction.permissionAtom(environmentId));
  const online = () => app.avalonHostConnected(environmentId);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const sending = useRef(false);
  async function run(work: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  /** Typed inputs ride on the proposal and are shown in the review beside the action's own changes. */
  const propose = (actionId: string, inputs?: AvalonSpaceValues) =>
    run(async () => {
      if (!permitted || review || saved) return;
      const request = { ...input, actionId, ...(inputs && { inputs }) };
      const result = await avalonListSend({
        online,
        send: () =>
          runAvalonCommand(registry, avalonClient.spaceProposeAction, {
            environmentId,
            input: request,
          }),
      });
      if (!result.ok) return setProblem(result.problem);
      const held = result.value;
      if (held._tag === "done") return setSaved(true);
      const fields = kit.view.lists.find((list) => list.list === input.list)?.fields;
      setReview({
        record:
          held.label + " · " + (typeof row.values.title === "string" ? row.values.title : row.key),
        input: { ...request, opId: held.opId, expectedPayloadHash: held.payloadHash },
        changes: [
          ...Object.entries({ ...held.patch, ...inputs }).map(([name, value]) => {
            const field = fields?.find((one) => one.name === name);
            // Never round an amount or collapse two different currencies in a write preview.
            const show = (one: AvalonSpaceValue | undefined) =>
              typeof one === "number"
                ? one
                : one && typeof one === "object" && "minor" in one
                  ? avalonMoneyDraft(one, "")
                  : kit.text(field, one);
            return {
              field: field?.label ?? name,
              before: show(row.values[name]),
              after: show(value),
            };
          }),
          ...(held.effects ?? []).map((effect) => ({
            field: effect.label,
            before: null,
            after: effect.detail,
          })),
        ],
      });
    });
  const settle = (accept: boolean) =>
    run(async () => {
      if (!review) return;
      const { input } = review;
      if (!accept) {
        const result = await avalonListSend({
          online,
          send: () =>
            runAvalonCommand(registry, avalonClient.spaceCancelAction, {
              environmentId,
              input: { orgId: input.orgId, opId: input.opId },
            }),
        });
        setReview(null);
        if (!result.ok) setProblem(result.problem);
        return;
      }
      const result = await avalonListSend({
        online,
        send: () =>
          runAvalonCommand(registry, avalonClient.spaceConfirmAction, { environmentId, input }),
      });
      setReview(null);
      if (!result.ok) return setProblem(result.problem);
      const outcome = result.value;
      if (outcome._tag === "done" || (outcome._tag === "settled" && outcome.status === "ok"))
        return setSaved(true);
      setProblem(kit.m(AVALON_UI_COPY.checkRecordBeforeChange));
    });
  return permitted
    ? {
        propose,
        busy,
        saved,
        problem,
        review: review && { record: review.record, changes: review.changes, busy, settle },
      }
    : null;
}
