import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { msg } from "gt-i18n";

import { translatableError } from "./errors/translatable.ts";
import { executeStartTriage, TRIAGE_CLI_COMMAND } from "./triage.ts";

describe("triage", () => {
  it("exports the shared CLI command constant", () => {
    expect(TRIAGE_CLI_COMMAND).toBe("npx t3 triage");
  });

  it("runs prepareTriage before openScratch and opens the draft with both results", async () => {
    const order: string[] = [];
    const onFailure = vi.fn();
    const openDraft = vi.fn(() => {
      order.push("openDraft");
    });

    const outcome = await executeStartTriage({
      prepareTriage: async () => {
        order.push("prepareTriage");
        return AsyncResult.success({ prompt: "triage prompt" });
      },
      openScratch: async () => {
        order.push("openScratch");
        return AsyncResult.success({ id: "scratch-1" });
      },
      beforeOpenDraft: async () => {
        order.push("beforeOpenDraft");
      },
      isRouteChanged: () => false,
      onFailure,
      openDraft,
    });

    expect(outcome).toEqual({ status: "opened" });
    expect(order).toEqual(["prepareTriage", "openScratch", "beforeOpenDraft", "openDraft"]);
    expect(openDraft).toHaveBeenCalledWith({
      prepared: { prompt: "triage prompt" },
      scratch: { id: "scratch-1" },
    });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("skips openScratch and reports failure when prepareTriage fails", async () => {
    const openScratch = vi.fn(async () => AsyncResult.success({ id: "scratch-1" }));
    const openDraft = vi.fn();
    const onFailure = vi.fn();

    const outcome = await executeStartTriage({
      prepareTriage: async () => AsyncResult.failure(Cause.fail(new Error("Triage disabled"))),
      openScratch,
      isRouteChanged: () => false,
      onFailure,
      openDraft,
    });

    expect(outcome).toEqual({
      status: "failed",
      step: "prepare",
      message: "Triage disabled",
    });
    expect(openScratch).not.toHaveBeenCalled();
    expect(openDraft).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledWith("Triage disabled");
  });

  it("uses translated i18n messages and fallback copy for non-Error failures", async () => {
    const onFailure = vi.fn();
    const resolveMessage = (value: unknown) =>
      typeof value === "string" ? `i18n:${value}` : `i18n:${String(value)}`;

    const translatedOutcome = await executeStartTriage({
      prepareTriage: async () =>
        AsyncResult.failure(Cause.fail(translatableError(msg("Offline machine")))),
      openScratch: async () => AsyncResult.success({ id: "scratch-1" }),
      isRouteChanged: () => false,
      resolveMessage: resolveMessage as never,
      onFailure,
      openDraft: vi.fn(),
    });

    expect(translatedOutcome).toEqual({
      status: "failed",
      step: "prepare",
      message: "i18n:Offline machine",
    });

    const fallbackOutcome = await executeStartTriage({
      prepareTriage: async () => AsyncResult.success({ prompt: "ok" }),
      openScratch: async () => AsyncResult.failure(Cause.fail({ code: 500 })),
      isRouteChanged: () => false,
      onFailure,
      openDraft: vi.fn(),
    });

    expect(fallbackOutcome).toEqual({
      status: "failed",
      step: "openScratch",
      message: "This machine cannot start threads without a project.",
    });
    expect(onFailure).toHaveBeenLastCalledWith(
      "This machine cannot start threads without a project.",
    );
  });

  it("suppresses error reporting when prepareTriage or openScratch is interrupted", async () => {
    const onFailure = vi.fn();
    const openScratch = vi.fn(async () => AsyncResult.success({ id: "scratch-1" }));
    const openDraft = vi.fn();

    const prepareInterrupted = await executeStartTriage({
      prepareTriage: async () => AsyncResult.failure(Cause.interrupt(1)),
      openScratch,
      isRouteChanged: () => false,
      onFailure,
      openDraft,
    });

    expect(prepareInterrupted).toEqual({ status: "interrupted" });
    expect(openScratch).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();

    const scratchInterrupted = await executeStartTriage({
      prepareTriage: async () => AsyncResult.success({ prompt: "ok" }),
      openScratch: async () => AsyncResult.failure(Cause.interrupt(2)),
      isRouteChanged: () => false,
      onFailure,
      openDraft,
    });

    expect(scratchInterrupted).toEqual({ status: "interrupted" });
    expect(openDraft).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("aborts before prepareTriage if route already changed", async () => {
    const prepareTriage = vi.fn(async () => AsyncResult.success({ prompt: "ok" }));
    const openScratch = vi.fn(async () => AsyncResult.success({ id: "scratch-1" }));
    const openDraft = vi.fn();
    const onFailure = vi.fn();

    const outcome = await executeStartTriage({
      prepareTriage,
      openScratch,
      isRouteChanged: () => true,
      onFailure,
      openDraft,
    });

    expect(outcome).toEqual({ status: "aborted" });
    expect(prepareTriage).not.toHaveBeenCalled();
    expect(openScratch).not.toHaveBeenCalled();
    expect(openDraft).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("aborts before openScratch when route changes while prepareTriage is in flight", async () => {
    let routeChanged = false;
    const openScratch = vi.fn(async () => AsyncResult.success({ id: "scratch-1" }));
    const openDraft = vi.fn();

    const outcome = await executeStartTriage({
      prepareTriage: async () => {
        routeChanged = true;
        return AsyncResult.success({ prompt: "ok" });
      },
      openScratch,
      isRouteChanged: () => routeChanged,
      onFailure: vi.fn(),
      openDraft,
    });

    expect(outcome).toEqual({ status: "aborted" });
    expect(openScratch).not.toHaveBeenCalled();
    expect(openDraft).not.toHaveBeenCalled();
  });

  it("aborts before openDraft when route changes while openScratch or beforeOpenDraft is in flight", async () => {
    let routeChanged = false;
    const openDraft = vi.fn();

    const afterScratch = await executeStartTriage({
      prepareTriage: async () => AsyncResult.success({ prompt: "ok" }),
      openScratch: async () => {
        routeChanged = true;
        return AsyncResult.success({ id: "scratch-1" });
      },
      isRouteChanged: () => routeChanged,
      onFailure: vi.fn(),
      openDraft,
    });

    expect(afterScratch).toEqual({ status: "aborted" });
    expect(openDraft).not.toHaveBeenCalled();

    routeChanged = false;
    const afterBeforeOpenDraft = await executeStartTriage({
      prepareTriage: async () => AsyncResult.success({ prompt: "ok" }),
      openScratch: async () => AsyncResult.success({ id: "scratch-1" }),
      beforeOpenDraft: async () => {
        routeChanged = true;
      },
      isRouteChanged: () => routeChanged,
      onFailure: vi.fn(),
      openDraft,
    });

    expect(afterBeforeOpenDraft).toEqual({ status: "aborted" });
    expect(openDraft).not.toHaveBeenCalled();
  });

  it("reports failures thrown by beforeOpenDraft and openDraft", async () => {
    const onFailure = vi.fn();
    const openDraft = vi.fn();

    const beforeDraftFailure = await executeStartTriage({
      prepareTriage: async () => AsyncResult.success({ prompt: "ok" }),
      openScratch: async () => AsyncResult.success({ id: "scratch-1" }),
      beforeOpenDraft: async () => {
        throw "storage unavailable";
      },
      isRouteChanged: () => false,
      onFailure,
      openDraft,
    });

    expect(beforeDraftFailure).toEqual({
      status: "failed",
      step: "beforeOpenDraft",
      message: "Drafts could not be loaded.",
    });
    expect(openDraft).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledWith("Drafts could not be loaded.");

    const openDraftFailure = await executeStartTriage({
      prepareTriage: async () => AsyncResult.success({ prompt: "ok" }),
      openScratch: async () => AsyncResult.success({ id: "scratch-1" }),
      isRouteChanged: () => false,
      onFailure,
      openDraft: async () => {
        throw new Error("Could not navigate");
      },
    });

    expect(openDraftFailure).toEqual({
      status: "failed",
      step: "openDraft",
      message: "Could not navigate",
    });
    expect(onFailure).toHaveBeenLastCalledWith("Could not navigate");
  });
});
