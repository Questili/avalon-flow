import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_READ_STOPPED } from "@t3tools/contracts/avalonEngine";
import { AVALON_EXPORT_TOO_LARGE } from "@t3tools/contracts/avalonFinance";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { avalonDeviceOffline } from "./avalonDeviceNetwork.ts";

/**
 * The one mapping from a host's answer to what a person reads on any Avalon screen, web and phone
 * (`t3code/avalon-failure-words` keeps the words here). Only a request that never reached the host
 * says what to check, and offers Retry; a refusal says so plainly, and something no longer there is the screen's empty or already-handled state, not an error.
 */
export type AvalonFailure =
  /** The host refused this reader: their words, no Retry. */
  | { readonly kind: "refused"; readonly text: string; readonly retry: false }
  /** Nothing matches, or it is no longer there: show the empty or handled state. */
  | { readonly kind: "gone"; readonly text: string; readonly retry: false }
  /** The host took the request and said what is wrong with it: its words, no Retry. */
  | { readonly kind: "invalid"; readonly text: string; readonly retry: false }
  /** It changed since it was read: the latest shows, and the person decides again. */
  | { readonly kind: "changed"; readonly text: string; readonly retry: false }
  /** The host answered that Avalon can't right now: worth another go in a moment. */
  | { readonly kind: "busy"; readonly text: string; readonly retry: true }
  /** The request never got an answer: the connection. */
  | { readonly kind: "offline"; readonly text: string; readonly retry: true };

/** A Retry button's label. Show it only where `failure.retry` is true. */
export const AVALON_RETRY = msg("Try again");
/** A page that broke while drawing. Everything around it still works, so it says so. */
export const AVALON_PAGE_FAILED = msg("This page couldn’t open. Try again, or go to another page.");
/**
 * What to do about a request that got no answer, under words that already say what failed. Only a
 * device that says it is offline is certain. Online, a Wi-Fi sign-in page, a broken route and a
 * computer that is off all look the same from here, so the words hold for each and blame nobody. A
 * component uses `useAvalonConnectionHelp`, so they follow the network.
 */
export const avalonConnectionHelp = (offline = avalonDeviceOffline()) =>
  offline
    ? msg("Check your internet connection and try again.")
    : msg(
        "Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
      );
/** The same after `what`, whole, so it translates as one. */
const unanswered = (what: string, offline = avalonDeviceOffline()) =>
  offline
    ? msg`${{ what }} Check your internet connection and try again.`
    : msg`${{ what }} Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.`;
export const AVALON_BUSY = msg("Avalon Flow isn't answering right now. Try again in a moment.");
const AVALON_CHANGED = msg(
  "This changed while you were looking at it. Here is the latest, so check it and try again.",
);
/** A page with nothing held, once a connection failed or was lost: which side it is, as above. */
export const avalonOfflinePage = (offline = avalonDeviceOffline()) =>
  offline
    ? {
        title: msg("You're offline"),
        detail: msg("Check your internet connection. This comes back when you're online."),
      }
    : {
        title: msg("Can't reach Avalon Flow"),
        detail: msg(
          "This comes back by itself. If other websites open, ask whoever runs Avalon Flow's computer to check it. If they don't, check your internet connection.",
        ),
      };
/** "Last updated 9:41.": when what is shown was last read; with no time known, that it is older. */
export const avalonLastUpdated = (time: string | null, resolve: M = mSource) =>
  time === null
    ? resolve(msg("Showing the last update."))
    : resolve(msg`Last updated ${{ time }}.`);
/**
 * The line over what was last read, once the connection is gone. With a Reconnect beside it
 * (`reconnect`) it says what to do only after that failed; without one it says so at once.
 */
export function avalonOfflineLine(
  input: {
    readonly deviceOffline: boolean;
    /** When it was last read, as a time; null unknown. */
    readonly time: string | null;
    readonly reconnect: "none" | "idle" | "failed";
  },
  resolve: M = mSource,
): string {
  const { deviceOffline, reconnect } = input;
  return [
    resolve(
      reconnect === "failed"
        ? msg("Couldn't reconnect.")
        : deviceOffline
          ? msg("You're offline.")
          : msg("Can't reach Avalon Flow."),
    ),
    avalonLastUpdated(input.time, resolve),
    ...(reconnect === "idle"
      ? []
      : [
          resolve(
            deviceOffline
              ? msg("Check your internet connection.")
              : msg("If other websites open, ask whoever runs Avalon Flow's computer to check it."),
          ),
        ]),
  ].join(" ");
}
/** Said instead of sending at all while there is no connection. */
export const avalonNotSent = () =>
  avalonDeviceOffline()
    ? msg("You're offline. Try again when you're back.")
    : avalonConnectionHelp(false);

const AVALON_REFUSED_PLAIN = msg("You can't do that here.");

const isChatError = Schema.is(AvalonChatError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** The error in a Cause, a failed AsyncResult or a bare error. */
const errorOf = (cause: unknown): unknown =>
  Cause.isCause(cause)
    ? Cause.squash(cause)
    : typeof cause === "object" &&
        cause !== null &&
        "_tag" in cause &&
        cause._tag === "Failure" &&
        "cause" in cause &&
        Cause.isCause(cause.cause)
      ? Cause.squash(cause.cause)
      : cause;

/** The quoted workflow name is user text, even when it includes underscores or camel case. */
const avalonWonConflictName = (text: string) =>
  /^A Won rule is already on\. Change “(.+)” instead\.$/u.exec(text)?.[1];

/**
 * What to say about a failed request. `what` says what didn't happen, as a sentence ("Couldn't
 * load this list."); `gone` replaces the host's words for something no longer there.
 */
export interface AvalonFailureWords {
  /** For something no longer there, in this screen's terms. */
  readonly gone?: string;
  /** For a refusal, where the host's own words aren't meant for a person. */
  readonly refused?: string;
  /** For Avalon answering that it can't right now, where this screen knows why. */
  readonly busy?: string;
  /** For this device's session lacking the scope: "This device isn't allowed to change Work." */
  readonly device?: string;
}

/**
 * Whether a host's message is for a person. Machine text (`list_define`, `dueAt`, `AvalonChatError`,
 * `run()`, `a.ts:1:2`, a lone `NotFound`) isn't; a name such as GitHub or iPhone in a sentence is.
 */
const MACHINE_WORDS =
  /_|::|\(\)|\.\w+:\d+:\d+|\b[a-z]{2,}[A-Z][a-z]|\b[A-Z][a-z]+(?:[A-Z][a-z]*){2,}|[A-Za-z](?:Error|Exception|Failure)\b|^\S*[a-z][A-Z]\S*$/;
const PLACEHOLDER =
  /^(?:Chat operation not allowed|Invalid chat input|Invalid widget state|Unknown widget type|Unknown card action|Unknown option|Refused|Nope|No)\.$/;
export const avalonPersonWords = (said: string) =>
  said !== "" && !MACHINE_WORDS.test(said) && !PLACEHOLDER.test(said);

export function avalonFailure(
  cause: unknown,
  what: string,
  words: AvalonFailureWords = {},
  resolve: M = mSource,
): AvalonFailure {
  const error = errorOf(cause);
  if (isAuthorizationError(error))
    return {
      kind: "refused",
      text: error.appTooOld
        ? resolve(msg("Update this app"))
        : (words.device ?? resolve(msg("This device isn't allowed to do that."))),
      retry: false,
    };
  if (!isChatError(error))
    return {
      kind: "offline",
      text: resolve(unanswered(what)),
      retry: true,
    };
  const said = error.message.trim();
  if (error.reason === "limit" && said === AVALON_EXPORT_TOO_LARGE)
    return {
      kind: "invalid",
      text: resolve(
        msg(
          "This export is too large for one file. Ask whoever runs Avalon Flow's computer for a backup.",
        ),
      ),
      retry: false,
    };
  // It answered, so it isn't busy: this one read is what takes too long.
  if (error.reason === "unavailable" && said === AVALON_READ_STOPPED)
    return { kind: "busy", text: said, retry: true };
  const own =
    avalonPersonWords(said) ||
    (error.reason === "invalid_state" &&
      (avalonWonConflictName(said) ||
        said.endsWith(" is archived. Bring it back first.") ||
        said.endsWith(" still owns these records. Use another name here.")))
      ? said
      : null;
  switch (error.reason) {
    case "not_allowed":
      return {
        kind: "refused",
        text: words.refused ?? own ?? resolve(AVALON_REFUSED_PLAIN),
        retry: false,
      };
    case "not_found":
      return {
        kind: "gone",
        text: words.gone ?? resolve(msg("That isn't there any more.")),
        retry: false,
      };
    case "conflict":
      return { kind: "changed", text: resolve(AVALON_CHANGED), retry: false };
    case "unavailable":
    case "disabled":
      return {
        kind: "busy",
        text:
          words.busy ??
          (what === ""
            ? resolve(AVALON_BUSY)
            : resolve(
                msg`${{ what }} Avalon Flow isn't answering right now. Try again in a moment.`,
              )),
        retry: true,
      };
    default:
      return {
        kind: "invalid",
        text:
          own ??
          resolve(
            PLACEHOLDER.test(said) ? AVALON_REFUSED_PLAIN : msg`${{ what }} Check the details.`,
          ),
        retry: false,
      };
  }
}

/** A failure's text where only words fit, such as a toast: never offers a Retry it can't keep. */
export const avalonFailureText = (
  cause: unknown,
  what: string,
  words?: AvalonFailureWords,
  resolve: M = mSource,
) => avalonFailure(cause, what, words, resolve).text;

/** `what` with a Try again, for a request that never got an answer (no cause to read). */
export const avalonRetryText = (what: string, resolve: M = mSource) =>
  resolve(msg`${{ what }} Try again.`);

/** After a connected service's own failure the host passes on: the service, not this device. */
export const AVALON_SERVICE_UNREACHED = msg("Check the address, or try again in a minute.");
export const AVALON_SERVICE_SLOW = msg("Try again in a minute.");

// Reading: one answer for every screen while a read is on its way, failed or refused

/** Placeholders alone this long, so a quick read never flashes words. */
export const AVALON_READ_WORDS_MS = 1_500;
/** Then it says it is slow and offers Try again, as the phone's loads do (`AVALON_SLOW_LOAD_MS`). */
export const AVALON_READ_SLOW_MS = 10_000;

/** Every sentence a read can show, whole, so each translates as one. */
export const AVALON_READ_COPY = {
  retry: msg({ context: "button: read it again" })`Try again`,
  loading: msg("Loading…"),
  slow: msg("This is taking longer than usual."),
  /** No answer came: `what` is the screen's sentence, "Couldn't load your briefs." */
  unanswered,
  busy: (what: string) =>
    msg`${{ what }} Avalon Flow isn't answering right now. Try again in a moment.`,
  again: (what: string) => msg`${{ what }} Try again.`,
  refused: msg("You don't have access to this."),
  refusedHelp: msg("An owner can change what you see."),
  /** This device's sign-in may not read it, whoever uses it; the person's access isn't the reason. */
  device: msg("This device isn't allowed to see this."),
  gone: msg("This isn't here any more."),
};

/** A read as a screen holds it; `failed` carries the cause where the screen has one. */
export type AvalonReadState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready" }
  /** `device`: the sign-in on this device may not, not the person (`EnvironmentAuthorizationError`). */
  | { readonly _tag: "refused"; readonly device?: true }
  | { readonly _tag: "gone" }
  | { readonly _tag: "offline" }
  | { readonly _tag: "failed"; readonly cause?: unknown };

/** How long a read has been loading, as what it says: nothing yet, its words, or slow. */
export type AvalonReadPhase = "quiet" | "words" | "slow";

/** What a screen shows in place of what it couldn't read yet; null once it is read. */
export type AvalonReadView =
  /** Placeholders, then `text` once it has taken a moment; slow: words and Try again, no placeholders. */
  | {
      readonly kind: "loading";
      readonly text: string | null;
      readonly slow: boolean;
      readonly retry: boolean;
    }
  /** No answer, or the host couldn't answer now: what didn't load, and Try again. */
  | { readonly kind: "failed"; readonly text: string; readonly retry: true }
  /** Not this person's to see: said plainly, with who can change it. */
  | {
      readonly kind: "refused";
      readonly text: string;
      readonly help: string | null;
      readonly retry: false;
    }
  /** Nothing there: the screen's own empty words. */
  | { readonly kind: "gone"; readonly text: string; readonly retry: false }
  /** No connection to Avalon Flow: it comes back with the connection, nothing to press. */
  | {
      readonly kind: "offline";
      readonly title: string;
      readonly text: string;
      readonly retry: false;
    };

export interface AvalonReadWords {
  /** What didn't happen, as a sentence: "Couldn't load what needs attention." */
  readonly what: string;
  /** While it loads, once it has taken a moment: "Loading what needs attention…". */
  readonly loading?: string;
  /** Where the host's own refusal isn't meant for a person. */
  readonly refused?: string;
  /** Who can change a refusal; null where nobody can. */
  readonly help?: string | null;
  /** For nothing there, in this screen's terms. */
  readonly gone?: string;
}

/**
 * The one reading of a read for any screen, web and phone. A read never says it changed while
 * the person looked (that follows a write), so whatever the host answered that isn't a refusal or
 * nothing there is a failure to load, with Try again. Words are resolved here, whole.
 */
export function avalonReadView(
  state: AvalonReadState,
  input: {
    readonly words: AvalonReadWords;
    /** How long it has been loading (`avalonReadPhase`). */
    readonly phase: AvalonReadPhase;
    /** This device has no connection to the host. */
    readonly offline: boolean;
    /** Its own network is what's down (`useAvalonDeviceOffline`). */
    readonly deviceOffline?: boolean;
  },
  resolve: M = mSource,
): AvalonReadView | null {
  const { words } = input;
  const refused = (text: string | null): AvalonReadView => ({
    kind: "refused",
    text: text ?? words.refused ?? resolve(AVALON_READ_COPY.refused),
    help: words.help === undefined ? resolve(AVALON_READ_COPY.refusedHelp) : words.help,
    retry: false,
  });
  const page = avalonOfflinePage(input.deviceOffline);
  const offline: AvalonReadView = {
    kind: "offline",
    title: resolve(page.title),
    text: resolve(page.detail),
    retry: false,
  };
  const device: AvalonReadView = {
    kind: "refused",
    text: resolve(AVALON_READ_COPY.device),
    help: null,
    retry: false,
  };
  switch (state._tag) {
    case "ready":
      return null;
    case "refused":
      return state.device ? device : refused(null);
    case "gone":
      return { kind: "gone", text: words.gone ?? resolve(AVALON_READ_COPY.gone), retry: false };
    case "offline":
      return offline;
    case "loading":
      if (input.offline) return offline;
      if (input.phase === "quiet")
        return { kind: "loading", text: null, slow: false, retry: false };
      return input.phase === "words"
        ? {
            kind: "loading",
            text: words.loading ?? resolve(AVALON_READ_COPY.loading),
            slow: false,
            retry: false,
          }
        : { kind: "loading", text: resolve(AVALON_READ_COPY.slow), slow: true, retry: true };
    case "failed": {
      if (input.offline) return offline;
      if (isAuthorizationError(errorOf(state.cause ?? null))) return device;
      const failure = avalonFailure(state.cause ?? null, words.what);
      if (failure.kind === "refused")
        return refused(failure.text === AVALON_REFUSED_PLAIN ? null : failure.text);
      if (failure.kind === "gone")
        return { kind: "gone", text: words.gone ?? resolve(AVALON_READ_COPY.gone), retry: false };
      // The host's own reason is the real cause; a read never says it changed meanwhile.
      const own = failure.kind === "invalid" && failure.text !== `${words.what} Check the details.`;
      const text =
        failure.kind === "offline"
          ? resolve(AVALON_READ_COPY.unanswered(words.what, input.deviceOffline))
          : failure.kind === "busy"
            ? resolve(AVALON_READ_COPY.busy(words.what))
            : own
              ? `${words.what} ${failure.text}`
              : resolve(AVALON_READ_COPY.again(words.what));
      return { kind: "failed", text, retry: true };
    }
  }
}
