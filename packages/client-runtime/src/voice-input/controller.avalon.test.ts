import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  resetVoiceInputGlobalsForTests,
  VoiceInputController,
  type VoiceInputControllerDependencies,
} from "./controller.ts";
import { VoiceTranscriptionError, type PreparedVoiceTranscription } from "./transcription.ts";

const URI = "file:///voice.m4a";
const lost = () =>
  new VoiceTranscriptionError({ code: "transcription-failed", message: "Offline." });

function setup(
  transcribe: PreparedVoiceTranscription["transcribe"],
  overrides: Partial<VoiceInputControllerDependencies> = {},
) {
  const commits: Array<string> = [];
  const deleted: Array<string> = [];
  const record = vi.fn();
  const prepare = vi.fn(async (): Promise<PreparedVoiceTranscription> => ({
    locale: "en-US",
    // The phone's transcribers all start alongside capture, then read the file.
    start: async () => null,
    transcribe,
  }));
  const controller = new VoiceInputController({
    recorder: {
      uri: URI,
      prepareToRecordAsync: async () => {},
      record,
      stop: async () => {},
    },
    getTranscriber: () => ({ prepare }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: (uri) => deleted.push(uri),
    readDraft: () => ({ ownerKey: "chat", text: "", selection: { start: 0, end: 0 } }),
    commitDraft: (text) => commits.push(text),
    onStateChange: () => {},
    keepsInterruptedRecording: () => true,
    ...overrides,
  });
  return { controller, commits, deleted, record, prepare };
}

describe("a recording its composer keeps through an interruption", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it("becomes text when the app leaves the screen", async () => {
    const { controller, commits, deleted } = setup(async () => "send the quote");
    await controller.start();
    await controller.appMovedToBackground();
    expect(commits).toEqual(["send the quote"]);
    expect(controller.currentState.phase).toBe("idle");
    expect(deleted).toEqual([URI]);
  });

  it("becomes text from the file a recorder error leaves", async () => {
    const { controller, commits } = setup(async () => "call Ben");
    await controller.start();
    await controller.handleRecorderStatus({
      isFinished: true,
      hasError: true,
      error: "Audio route changed",
      url: URI,
    });
    expect(commits).toEqual(["call Ben"]);
  });

  it("is held when it can't be read yet, and read again with a fresh transcriber", async () => {
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce("send the quote");
    const { controller, commits, deleted, record, prepare } = setup(transcribe);
    await controller.start();
    await controller.appMovedToBackground();
    expect(controller.currentState).toMatchObject({ phase: "error", errorCode: "interrupted" });
    expect(controller.holdsInterruptedRecording).toBe(true);
    expect(deleted).toEqual([]);

    await controller.start();
    expect(commits).toEqual(["send the quote"]);
    expect(record).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(deleted).toEqual([URI]);
    expect(controller.holdsInterruptedRecording).toBe(false);
  });

  it("is held when the transcriber goes away while it works", async () => {
    const reading = Promise.withResolvers<string>();
    const entered = Promise.withResolvers<void>();
    const { controller, deleted } = setup(() => {
      entered.resolve();
      return reading.promise;
    });
    await controller.start();
    const stopping = controller.stop();
    await entered.promise;
    controller.transcriberChanged();
    reading.reject(lost());
    await stopping;
    expect(controller.holdsInterruptedRecording).toBe(true);
    expect(deleted).toEqual([]);
  });

  it.each(["recording", "held", "reading again"] as const)(
    "is deleted when the person cancels (%s)",
    async (when) => {
      const { controller, commits, deleted } = setup(async () => {
        throw lost();
      });
      await controller.start();
      if (when !== "recording") await controller.appMovedToBackground();
      const again = when === "reading again" ? controller.start() : undefined;
      controller.cancel();
      await again;
      await vi.waitFor(() => expect(deleted).toEqual([URI]));
      expect(controller.holdsInterruptedRecording).toBe(false);
      expect(controller.currentState.phase).toBe("idle");
      expect(commits).toEqual([]);
    },
  );
});
