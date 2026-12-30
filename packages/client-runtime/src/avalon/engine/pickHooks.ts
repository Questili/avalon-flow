import type { AvalonEngineListBlock } from "@t3tools/contracts/avalonEngine";
import { useEffect, useEffectEvent, useState } from "react";

import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import { avalonPicked, type AvalonPicked } from "./picks.ts";

const TYPING_MS = 250;

/** A picker's words and what the host finds for them. Another `at` reads the same words again. */
export function useAvalonPicks(
  read: (
    search: string,
  ) => Promise<
    { readonly ok: true; readonly value: AvalonEngineListBlock } | { readonly ok: false }
  >,
  at: string,
) {
  const [text, setText] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<{
    readonly asked: string;
    readonly search: string;
    readonly picked: AvalonPicked | null;
  } | null>(null);
  const search = text.trim();
  const asked = `${at}\n${attempt}`;
  const ask = useEffectEvent(read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host as the person types, and drops an answer to older words
  useEffect(() => {
    let current = true;
    const cancel = avalonSchedule(
      () =>
        void ask(search).then((result) => {
          if (current)
            setFound({ asked, search, picked: result.ok ? avalonPicked(result.value) : null });
        }),
      search === "" ? 0 : TYPING_MS,
    );
    return () => {
      current = false;
      cancel();
    };
  }, [asked, search]);
  const picked = found?.picked;
  return {
    text,
    setText,
    /** Undefined while they are read, null when that failed. */
    options: found === null ? undefined : (picked?.options ?? null),
    more: picked?.more ?? false,
    /** Only once the host has answered for these very words, so nobody adds what is already there. */
    add: found?.search === search ? (picked?.add ?? null) : null,
    none: found?.search === search ? (picked?.none ?? null) : null,
    retry: () => {
      setFound(null);
      setAttempt((n) => n + 1);
    },
  };
}
