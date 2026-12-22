import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonUiSubscribeInput,
  AvalonUiSnapshot,
  AvalonUiNode,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import {
  avalonUiAction,
  avalonUiEdit,
  avalonUiInitial,
  avalonUiProject,
  avalonUiReduce,
  avalonUiReply,
  avalonUiSelected,
  avalonUiReviewMachine,
  type AvalonUiInteraction,
  type AvalonUiReview,
} from "../avalonUiRuntime.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

export function useAvalonUiBlock<R, E>(
  app: AvalonHookApp<R, E>,
  environmentId: EnvironmentId,
  input: AvalonUiSubscribeInput,
) {
  const { avalonClient, registry } = app;
  const source = avalonClient.uiSubscribe({ environmentId, input });
  const snapshot = useAtomValue(source);
  const canEdit = useAtomValue(avalonClient.uiPropose.permissionAtom(environmentId));
  const [status, setStatus] = useState({
    source,
    epoch: snapshot,
    review: { phase: "idle" } as AvalonUiReview,
  });
  function start(epoch: AvalonUiSnapshot | null | undefined) {
    const current = () => registry.get(source) === epoch;
    return {
      epoch,
      source,
      current,
      local: epoch?._tag === "ready" ? avalonUiInitial(epoch) : null,
      machine: avalonUiReviewMachine(current, (review) =>
        setStatus((prev) =>
          prev.source === source && prev.epoch === epoch ? { ...prev, review } : prev,
        ),
      ),
    };
  }
  const [view, setView] = useState(() => start(snapshot));
  if (view.epoch !== snapshot || view.source !== source) {
    setView(start(snapshot));
    setStatus({ source, epoch: snapshot, review: { phase: "idle" } });
    return null;
  }
  if (snapshot === undefined) return undefined;
  const { local, machine, current } = view;
  if (snapshot?._tag !== "ready" || !local) return null;
  const projection = avalonUiProject(snapshot, local);
  if (!projection) return null;
  const change = (event: AvalonUiInteraction) => {
    setView((prev) =>
      prev.local && prev.epoch === snapshot
        ? { ...prev, local: avalonUiReduce(snapshot, prev.local, event) }
        : prev,
    );
  };
  const canAct = (node: AvalonUiNode, hasReply: boolean) => {
    const action = avalonUiAction(node);
    return action?.kind === "reply"
      ? hasReply
      : !!action && canEdit && avalonUiSelected(action, local, projection) !== null;
  };
  const act = (node: AvalonUiNode, draft?: (text: string) => void) => {
    if (!current()) return;
    const action = avalonUiAction(node);
    if (!action) return;
    if (action.kind === "reply") {
      const text = avalonUiReply(snapshot, local, action);
      if (text) draft?.(text);
      return;
    }
    if (!canEdit) return;
    void machine.propose(async () => {
      const request = avalonUiEdit(input, node.id, action, local, projection, app.newId());
      if (!request) return null;
      const result = await runAvalonCommand(registry, avalonClient.uiPropose, {
        environmentId,
        input: request,
      });
      return AsyncResult.isSuccess(result) ? result.value : null;
    });
  };
  const settle = (accept: boolean) =>
    machine.settle(accept, async ({ opId, payload, payloadHash }) => {
      if (!accept)
        return AsyncResult.isSuccess(
          await runAvalonCommand(registry, avalonClient.uiCancel, {
            environmentId,
            input: { ...input, opId },
          }),
        );
      const result = await runAvalonCommand(registry, avalonClient.uiConfirm, {
        environmentId,
        input: { ...input, opId, payload, expectedPayloadHash: payloadHash },
      });
      return (
        AsyncResult.isSuccess(result) &&
        (result.value._tag === "done" ||
          (result.value._tag === "settled" && result.value.status === "ok"))
      );
    });
  return {
    snapshot,
    local,
    projection,
    change,
    act,
    review: status.review,
    settle,
    canEdit,
    canAct,
  };
}
