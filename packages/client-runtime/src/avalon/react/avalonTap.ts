import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type M, type Msg, msg } from "gt-i18n";

import {
  type AtomCommand,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "../../state/runtime.ts";
import { avalonStillChanging } from "../avalonAccess.ts";
import { avalonFailureText } from "../avalonAnswers.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/**
 * What a press on this device says when the device itself couldn't do it. `copy` and `link` name no
 * other way, so they are said with `avalonRetryText`.
 */
export const AVALON_TAP_FAILED = {
  copy: msg("Couldn't copy it."),
  shareLink: msg("Couldn't share the link. Copy it instead."),
  shareCode: msg("Couldn't share the code. Copy it instead."),
  settings: msg("Couldn't open Settings. Open the Settings app yourself."),
  link: msg("Couldn't open that link."),
  mail: (address: string) => msg`Couldn't open a mail app. Write to ${{ address }} yourself.`,
} as const;

const STILL_CHANGING = msg(
  "Your last change is still going through. Wait a moment, then press again.",
);

/** For a press with no place of its own to say it failed: the app's one notice says so. */
export function makeAvalonTapHooks(
  app: Pick<AvalonHookApp<never, unknown>, "useAtomCommand" | "sayProblem">,
) {
  /** Runs `command`; `failed` is the sentence for what didn't happen ("Couldn't pin this chat."). */
  function useAvalonTap<A, E, W>(command: AtomCommand<W, A, E>, resolve: M) {
    const run = app.useAtomCommand(command, { reportFailure: false });
    return async (value: W, failed: string | Msg) => {
      const result = await run(value);
      if (AsyncResult.isFailure(result) && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        app.sayProblem(
          avalonStillChanging(error)
            ? resolve(STILL_CHANGING)
            : avalonFailureText(error, resolve(failed), undefined, resolve),
        );
      }
      return result;
    };
  }

  return { useAvalonTap };
}
