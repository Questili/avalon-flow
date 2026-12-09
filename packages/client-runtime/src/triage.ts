import { mFallback, type M } from "gt-i18n";

import { errorDisplayMessage, type Marked } from "./errors/translatable.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "./state/runtime.ts";

export const TRIAGE_CLI_COMMAND = "npx t3 triage";

const DEFAULT_PREPARE_FAILURE_MESSAGE = "The server could not prepare it.";
const DEFAULT_OPEN_SCRATCH_FAILURE_MESSAGE = "This machine cannot start threads without a project.";
const DEFAULT_BEFORE_OPEN_DRAFT_FAILURE_MESSAGE = "Drafts could not be loaded.";
const DEFAULT_OPEN_DRAFT_FAILURE_MESSAGE = "An error occurred.";

export interface ExecuteStartTriageOptions<TPrepared, TScratch> {
  readonly prepareTriage: () => Promise<AtomCommandResult<TPrepared, unknown>>;
  readonly openScratch: () => Promise<AtomCommandResult<TScratch, unknown>>;
  readonly isRouteChanged: () => boolean;
  readonly openDraft: (result: {
    readonly prepared: TPrepared;
    readonly scratch: TScratch;
  }) => void | Promise<unknown>;
  readonly beforeOpenDraft?: (() => Promise<void>) | undefined;
  readonly onFailure: (message: string) => void;
  readonly resolveMessage?: M | undefined;
  readonly prepareFailureMessage?: Marked | string | undefined;
  readonly openScratchFailureMessage?: Marked | string | undefined;
  readonly beforeOpenDraftFailureMessage?: Marked | string | undefined;
  readonly openDraftFailureMessage?: Marked | string | undefined;
}

export type ExecuteStartTriageOutcome =
  | { readonly status: "opened" }
  | { readonly status: "aborted" }
  | { readonly status: "interrupted" }
  | {
      readonly status: "failed";
      readonly step: "prepare" | "openScratch" | "beforeOpenDraft" | "openDraft";
      readonly message: string;
    };

function resolveFailureMessage(error: unknown, resolve: M, fallback: Marked | string): string {
  return (
    errorDisplayMessage(error, resolve) ??
    (typeof fallback === "string" ? fallback : resolve(fallback))
  );
}

/**
 * Runs the cross-client triage flow: prepare the triage session on the server before opening
 * the scratch project, aborting draft navigation whenever the user leaves the route mid-flight.
 */
export async function executeStartTriage<TPrepared, TScratch>(
  options: ExecuteStartTriageOptions<TPrepared, TScratch>,
): Promise<ExecuteStartTriageOutcome> {
  const resolve = options.resolveMessage ?? mFallback;

  if (options.isRouteChanged()) {
    return { status: "aborted" };
  }

  const prepared = await options.prepareTriage();
  if (prepared._tag === "Failure") {
    if (isAtomCommandInterrupted(prepared)) {
      return { status: "interrupted" };
    }
    const message = resolveFailureMessage(
      squashAtomCommandFailure(prepared),
      resolve,
      options.prepareFailureMessage ?? DEFAULT_PREPARE_FAILURE_MESSAGE,
    );
    options.onFailure(message);
    return { status: "failed", step: "prepare", message };
  }

  if (options.isRouteChanged()) {
    return { status: "aborted" };
  }

  const scratch = await options.openScratch();
  if (scratch._tag === "Failure") {
    if (isAtomCommandInterrupted(scratch)) {
      return { status: "interrupted" };
    }
    const message = resolveFailureMessage(
      squashAtomCommandFailure(scratch),
      resolve,
      options.openScratchFailureMessage ?? DEFAULT_OPEN_SCRATCH_FAILURE_MESSAGE,
    );
    options.onFailure(message);
    return { status: "failed", step: "openScratch", message };
  }

  if (options.isRouteChanged()) {
    return { status: "aborted" };
  }

  if (options.beforeOpenDraft !== undefined) {
    try {
      await options.beforeOpenDraft();
    } catch (error) {
      const message = resolveFailureMessage(
        error,
        resolve,
        options.beforeOpenDraftFailureMessage ?? DEFAULT_BEFORE_OPEN_DRAFT_FAILURE_MESSAGE,
      );
      options.onFailure(message);
      return { status: "failed", step: "beforeOpenDraft", message };
    }
    if (options.isRouteChanged()) {
      return { status: "aborted" };
    }
  }

  try {
    await options.openDraft({
      prepared: prepared.value,
      scratch: scratch.value,
    });
    return { status: "opened" };
  } catch (error) {
    const message = resolveFailureMessage(
      error,
      resolve,
      options.openDraftFailureMessage ?? DEFAULT_OPEN_DRAFT_FAILURE_MESSAGE,
    );
    options.onFailure(message);
    return { status: "failed", step: "openDraft", message };
  }
}
