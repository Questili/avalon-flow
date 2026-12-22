import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, AvalonAccessMeResult, AvalonShell } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";

import { avalonAccessMeAtom, refreshAvalonAccessMe } from "../avalonAccess.ts";
import { avalonListSend, type AvalonListOutcome } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { isAvalonChatError } from "../avalonWork.ts";
import { squashAtomCommandFailure } from "../../state/runtime.ts";
import {
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionOn,
  avalonShellChanged,
  type AvalonSectionChange,
  type AvalonSectionId,
} from "../avalonShell.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const noMe = Atom.make<AvalonAccessMeResult | null>(null);

/** The company's sections, as `avalon.access.me` says them, and the owner level's switch. */
export function makeAvalonShellHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry, runtime, useAtomCommand, avalonHostConnected } = app;

  /** The shell: null until the host has said who this is, undefined from a host older than it. */
  function useAvalonShell(environmentId: EnvironmentId | null): AvalonShell | null | undefined {
    const me = useAtomValue(
      environmentId === null ? noMe : avalonAccessMeAtom(runtime, environmentId),
    );
    return me === null ? null : me.shell;
  }

  /** `avalonSectionOn` for this viewer's company: on until the host says otherwise. */
  function useAvalonSectionOn(environmentId: EnvironmentId | null, id: AvalonSectionId): boolean {
    return avalonSectionOn(useAvalonShell(environmentId), id);
  }

  /** Avalon's words about Clients in this company's name for it (`avalonSectionNamed`). */
  function useAvalonSectionNamed(environmentId: EnvironmentId | null): (text: string) => string {
    const shell = useAvalonShell(environmentId);
    return (text) => avalonSectionNamed(shell, text);
  }

  /** One of Avalon's copy objects in this company's name for Clients (`avalonSectionNamedWords`). */
  function useAvalonSectionWords<Words extends object>(
    environmentId: EnvironmentId | null,
    words: Words,
  ): Words {
    return avalonSectionNamedWords(useAvalonShell(environmentId), words);
  }

  /** Whether this viewer may switch sections: the owner level, as the host gates the call. */
  function useAvalonSectionCanSet(environmentId: EnvironmentId): boolean {
    return useAtomValue(avalonClient.shellSet.permissionAtom(environmentId));
  }

  /**
   * Changes one section from the shell as read: its switch or its name. A save, or a host saying it
   * changed since, reads `avalon.access.me` again so every screen shows the company as it now is. The
   * host's own words stand for a refusal and for a change made elsewhere.
   */
  function useAvalonSectionSet(target: AvalonScreenTarget) {
    const set = useAtomCommand(avalonClient.shellSet, { reportFailure: false });
    return async (
      shell: AvalonShell,
      change: AvalonSectionChange,
    ): Promise<AvalonListOutcome<AvalonShell>> => {
      let said: string | null = null;
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(target.environmentId),
        send: async () => {
          const result = await set({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, ...avalonShellChanged(shell, change) },
          });
          if (result._tag === "Failure") {
            const error = squashAtomCommandFailure(result);
            if (isAvalonChatError(error) && error.reason === "conflict")
              said = error.message.trim();
          }
          return result;
        },
      });
      if (outcome.ok || outcome.changed)
        refreshAvalonAccessMe(runtime, registry, target.environmentId);
      return !outcome.ok && outcome.changed && said !== null && said !== ""
        ? { ...outcome, problem: said }
        : outcome;
    };
  }

  return {
    useAvalonShell,
    useAvalonSectionOn,
    useAvalonSectionNamed,
    useAvalonSectionWords,
    useAvalonSectionCanSet,
    useAvalonSectionSet,
  };
}

/**
 * The shell as a settings screen holds it: the host's, or a save's answer until `avalon.access.me`
 * reads it back, so a switch never flicks back. Null while the host hasn't said; undefined from an
 * older host. `onSwitched` runs after a saved switch, as held follow-ups depend on it.
 */
export function useAvalonHeldShell(
  shell: AvalonShell | null | undefined,
  set: (from: AvalonShell, change: AvalonSectionChange) => Promise<AvalonListOutcome<AvalonShell>>,
) {
  const [saved, setSaved] = useState<AvalonShell | null>(null);
  const held =
    shell === undefined
      ? undefined
      : shell === null || (saved !== null && saved.rev > shell.rev)
        ? saved
        : shell;
  return {
    held,
    /** Saves one change; the host's words on failure, null once saved. */
    change: async (from: AvalonShell, change: AvalonSectionChange): Promise<string | null> => {
      const outcome = await set(from, change);
      if (outcome.ok) {
        setSaved(outcome.value);
        return null;
      }
      // Changed elsewhere: the host's answer is read again, so drop ours.
      if (outcome.changed) setSaved(null);
      return outcome.problem;
    },
  };
}

export type AvalonHeldShell = ReturnType<typeof useAvalonHeldShell>;
