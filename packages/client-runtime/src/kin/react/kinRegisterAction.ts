import { useAtomValue } from "@effect/atom-react";
import type { KinSpaceActionConfirm, KinSpaceValue, KinSpaceValues } from "@t3tools/contracts";
import { useRef, useState } from "react";

import { kinListSend, kinMoneyDraft } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinSpaceDisplay } from "../kinSpaceDisplay.ts";
import type { KinRegisterCommands } from "../kinSpaceRecordActions.ts";
import { KIN_UI_COPY, type KinChangeReview } from "../kinUiRuntime.ts";
import type { KinHookApp } from "./kinHookApp.ts";

type Review = Pick<KinChangeReview, "record" | "changes"> & {
  readonly input: KinSpaceActionConfirm;
};

/** Mount per opened record revision. Never rebase a held action onto a newer row. */
export function useKinRegisterAction<R, E>(
  app: KinHookApp<R, E>,
  kit: Pick<KinSpaceDisplay, "view" | "text"> & { m: (message: string) => string },
  commands: KinRegisterCommands,
) {
  const { kinClient, registry } = app;
  const { environmentId, input, row } = commands;
  const permitted = useAtomValue(kinClient.spaceProposeAction.permissionAtom(environmentId));
  const online = () => app.kinHostConnected(environmentId);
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
  const propose = (actionId: string, inputs?: KinSpaceValues) =>
    run(async () => {
      if (!permitted || review || saved) return;
      const request = { ...input, actionId, ...(inputs && { inputs }) };
      const result = await kinListSend({
        online,
        send: () =>
          runKinCommand(registry, kinClient.spaceProposeAction, { environmentId, input: request }),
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
            const show = (one: KinSpaceValue | undefined) =>
              typeof one === "number"
                ? one
                : one && typeof one === "object" && "minor" in one
                  ? kinMoneyDraft(one, "")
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
        const result = await kinListSend({
          online,
          send: () =>
            runKinCommand(registry, kinClient.spaceCancelAction, {
              environmentId,
              input: { orgId: input.orgId, opId: input.opId },
            }),
        });
        setReview(null);
        if (!result.ok) setProblem(result.problem);
        return;
      }
      const result = await kinListSend({
        online,
        send: () => runKinCommand(registry, kinClient.spaceConfirmAction, { environmentId, input }),
      });
      setReview(null);
      if (!result.ok) return setProblem(result.problem);
      const outcome = result.value;
      if (outcome._tag === "done" || (outcome._tag === "settled" && outcome.status === "ok"))
        return setSaved(true);
      setProblem(kit.m(KIN_UI_COPY.checkRecordBeforeChange));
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
