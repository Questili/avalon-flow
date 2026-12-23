import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react";
import { useEffect } from "react";

import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

import { toastManager } from "../components/ui/toast";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonEngineSearchClient } from "./engine/useEngineSearch";
import { AVALON_ENGINE_PATH } from "./avalonPlaceSearch";
import { SpaceRowSkeletons } from "./space/surfaces";

const COPY = {
  gone: msg("That record isn't there any more, or it isn't shared with you."),
  failed: msg("Couldn't open that record."),
} as const;

/** Finds the Space a record lives in and opens it there; one this person can't open lands on home. */
export function AvalonRecordOpen(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly record: string;
}) {
  const { environmentId, orgId, record } = props;
  const m = useMessages();
  const navigate = useNavigate();
  const resolve = useAtomCommand(avalonEngineSearchClient.engineResolveKey, {
    reportFailure: false,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the address names a record whose Space only the host knows; its answer moves the address on
  useEffect(() => {
    let left = false;
    void resolve({ environmentId, input: { orgId, key: record } }).then((result) => {
      if (left) return;
      const params = { environmentId, orgId };
      const found = AsyncResult.isSuccess(result) ? result.value.found : null;
      if (found !== null)
        return navigate({
          to: AVALON_ENGINE_PATH,
          params: { ...params, space: found.space },
          search: { record: found.id },
          replace: true,
        });
      toastManager.add({
        type: "info",
        title: AsyncResult.isFailure(result)
          ? avalonFailureText(squashAtomCommandFailure(result), m(COPY.failed), undefined, m)
          : m(COPY.gone),
      });
      return navigate({ to: "/avalon/$environmentId/$orgId", params, replace: true });
    });
    return () => {
      left = true;
    };
  }, [resolve, environmentId, orgId, record, navigate, m]);
  return (
    <div className="mx-auto w-full max-w-5xl p-4">
      <SpaceRowSkeletons />
    </div>
  );
}
