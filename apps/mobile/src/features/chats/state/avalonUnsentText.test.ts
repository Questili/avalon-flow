import type { AvalonMessageId, AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { avalonResolveUploadedAttachments } from "./avalonAttachmentFailure";
import {
  avalonRestoredDraft,
  avalonRestorePlan,
  avalonUnsentChange,
  makeAvalonPastes,
  type AvalonSentWords,
} from "./avalonUnsentText";

const sent = (text: string, at = 1_000): AvalonSentWords => ({ text, at, seen: text });

it("undoing a deletion keeps the original text and what was typed in the meantime", () => {
  const body = "  First\nsecond  ";
  expect(avalonRestoredDraft(body, "")).toBe(body);
  expect(avalonRestoredDraft(body, " New draft\n")).toBe("  First\nsecond  \n\n New draft\n");
  expect(avalonRestoredDraft(body, "  ")).toBe("  First\nsecond  \n\n  ");
});

describe("avalonUnsentChange", () => {
  // The Android walk: twenty quick sends merged drafts, sent one twice and lost letters, because
  // the field kept the sent words when its clearing was dropped.
  it("drops the sent words the field still holds just after the send, keeping what was typed", () => {
    expect(avalonUnsentChange("Rapid 8Rapid 9", sent("Rapid 8"), true, 1_200).text).toBe("Rapid 9");
  });

  it("leaves the field alone once its clearing landed", () => {
    expect(avalonUnsentChange("R", sent("Rapid 8"), true, 1_100)).toEqual({
      text: "R",
      sent: null,
    });
    expect(avalonUnsentChange("Rapid 9", null, true, 1_100).text).toBe("Rapid 9");
  });

  it("keeps the sent words typed again on their own", () => {
    expect(avalonUnsentChange("ok", sent("ok"), true, 1_100).text).toBe("ok");
  });

  it("keeps a whole word or paste that starts with the sent words once the moment has passed", () => {
    expect(avalonUnsentChange("Nothing", sent("No"), true, 1_500).text).toBe("Nothing");
    expect(avalonUnsentChange("ok great", sent("ok"), true, 3_000).text).toBe("ok great");
  });

  it("never trims on iOS, whose field hands its text over on Send", () => {
    expect(avalonUnsentChange("Nothing", sent("No"), false, 1_100).text).toBe("Nothing");
  });

  // With the keyboard's word in progress the field also dropped the trimmed value.
  it("follows a field that drops the trimmed value too, and stops when it takes one", () => {
    const first = avalonUnsentChange("Again 11A", sent("Again 11"), true, 1_100);
    expect(first.text).toBe("A");
    const second = avalonUnsentChange("Again 11Ag", first.sent, true, 1_200);
    expect(second.text).toBe("Ag");
    expect(avalonUnsentChange("Aga", second.sent, true, 1_300)).toEqual({
      text: "Aga",
      sent: null,
    });
  });

  // The round-two review: send "ha", a suggestion gives "haha", then "h" is typed.
  it("loses nothing past the first allowed trim when the field took it", () => {
    const first = avalonUnsentChange("haha", sent("ha", 0), true, 100);
    expect(first.text).toBe("ha");
    expect(avalonUnsentChange("hah", first.sent, true, 200)).toEqual({ text: "hah", sent: null });
  });

  it("trims nothing once 500 ms have passed since Send, however often it trimmed before", () => {
    const first = avalonUnsentChange("Again 11A", sent("Again 11", 0), true, 100);
    expect(first.text).toBe("A");
    expect(avalonUnsentChange("Again 11Ag", first.sent, true, 500).text).toBe("Again 11Ag");
  });

  // The review: a refused send's words put back in the box, then one more letter. The box ends
  // the watch whenever the app writes words into it, so the next change meets none.
  it("keeps a put-back draft and the letter typed after it", () => {
    expect(avalonUnsentChange("Rent for March!", null, true, 1_100).text).toBe("Rent for March!");
  });
});

describe("avalonRestorePlan", () => {
  const msgA = "msg-a" as AvalonMessageId;
  const msgB = "msg-b" as AvalonMessageId;
  const refA = {
    _tag: "doc",
    docId: "doc-1",
    title: "Plan",
    sectionId: null,
    sectionTitle: null,
  } as unknown as AvalonMessageRef;
  const refB = {
    _tag: "doc",
    docId: "doc-2",
    title: "Spec",
    sectionId: null,
    sectionTitle: null,
  } as unknown as AvalonMessageRef;
  const empty = { text: "", attachmentCount: 0, replyTo: null, pendingRef: null };

  it("replaces an empty composer with plain or structured restored content", () => {
    expect(avalonRestorePlan(empty, { replyTo: null, pendingRef: null })).toBe("replace");
    expect(avalonRestorePlan(empty, { replyTo: msgA, pendingRef: refA })).toBe("replace");
  });

  it("merges plain text into an active plain-text draft", () => {
    expect(
      avalonRestorePlan({ ...empty, text: "Still typing" }, { replyTo: null, pendingRef: null }),
    ).toBe("merge");
  });

  it("reports a conflict instead of smashing over an active draft or differing context", () => {
    expect(
      avalonRestorePlan({ ...empty, text: "Still typing" }, { replyTo: msgA, pendingRef: null }),
    ).toBe("conflict");
    expect(
      avalonRestorePlan({ ...empty, text: "Still typing" }, { replyTo: null, pendingRef: refA }),
    ).toBe("conflict");
    expect(
      avalonRestorePlan({ ...empty, replyTo: msgB }, { replyTo: null, pendingRef: null }),
    ).toBe("conflict");
    expect(
      avalonRestorePlan({ ...empty, replyTo: msgB }, { replyTo: msgA, pendingRef: null }),
    ).toBe("conflict");
    expect(
      avalonRestorePlan({ ...empty, pendingRef: refB }, { replyTo: null, pendingRef: refA }),
    ).toBe("conflict");
    expect(
      avalonRestorePlan({ ...empty, attachmentCount: 1 }, { replyTo: null, pendingRef: null }),
    ).toBe("conflict");
  });
});

describe("avalonResolveUploadedAttachments", () => {
  const fitted = [{ id: "draft-1" }, { id: "draft-2" }];

  it("distinguishes abandoned/unready uploads from unmatched references", () => {
    expect(avalonResolveUploadedAttachments({ status: "abandoned" }, fitted)).toEqual({
      _tag: "unready",
    });
    expect(
      avalonResolveUploadedAttachments(
        {
          status: "ready",
          attachments: [
            {
              type: "image",
              name: "a.jpg",
              mimeType: "image/jpeg",
              sizeBytes: 100,
              dataUrl: "data:image/jpeg;base64,AA==",
            },
          ],
          draftAttachments: [],
          pendingAttachmentIds: [],
        },
        [{ id: "draft-1" }],
      ),
    ).toEqual({ _tag: "unmatched" });
  });

  it("returns host attachment references and links each draft image when all match", () => {
    const linked: Array<readonly [string, string]> = [];
    const result = avalonResolveUploadedAttachments(
      {
        status: "ready",
        attachments: [
          { type: "image", id: "up-1", name: "a.jpg", mimeType: "image/jpeg", sizeBytes: 100 },
          { type: "file", id: "up-2", name: "b.pdf", mimeType: "application/pdf", sizeBytes: 200 },
        ],
        draftAttachments: [],
        pendingAttachmentIds: ["up-1", "up-2"],
      },
      fitted,
      (uploadedId, draftId) => linked.push([uploadedId, draftId]),
    );
    expect(result).toEqual({
      _tag: "ready",
      attachments: [
        { type: "image", id: "up-1", name: "a.jpg", mimeType: "image/jpeg", sizeBytes: 100 },
        { type: "file", id: "up-2", name: "b.pdf", mimeType: "application/pdf", sizeBytes: 200 },
      ],
    });
    expect(linked).toEqual([
      ["up-1", "draft-1"],
      ["up-2", "draft-2"],
    ]);
  });
});

describe("makeAvalonPastes", () => {
  afterEach(() => void vi.useRealTimers());

  it("waits for a picture iOS is still reading and the field's own paste, and only then", async () => {
    vi.useFakeTimers();
    const pastes = makeAvalonPastes();
    const waits = vi.fn();
    expect(await pastes.arrived(async () => true, waits)).toBe(true);
    expect(waits).not.toHaveBeenCalled();

    pastes.reading(1);
    let taken = false;
    let sent: boolean | null = null;
    void pastes
      .arrived(async () => taken, waits)
      .then((arrived) => {
        sent = arrived;
      });
    let attached = (_done: boolean) => {};
    void pastes.attach(1, new Promise<boolean>((done) => (attached = done)));
    pastes.reading(-1);
    await vi.advanceTimersByTimeAsync(300);
    attached(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent).toBeNull();
    taken = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toBe(true);
    expect(waits).toHaveBeenCalledOnce();
  });

  it("holds the message when a paste is lost, then lets the next Send go without it", async () => {
    vi.useFakeTimers();
    const flush = async () => true;
    const pastes = makeAvalonPastes();
    const outcomes: Array<boolean> = [];
    const send = () => pastes.arrived(flush, () => {}).then((arrived) => outcomes.push(arrived));

    // iOS couldn't read the picture, so none ever comes.
    pastes.reading(1);
    void send();
    await vi.advanceTimersByTimeAsync(0);
    pastes.reading(-1);
    await vi.advanceTimersByTimeAsync(100);
    await send();
    // The app couldn't attach it.
    let attached = (_done: boolean) => {};
    void pastes.attach(1, new Promise<boolean>((done) => (attached = done)));
    void send();
    attached(false);
    await vi.advanceTimersByTimeAsync(100);
    await send();
    // It never ends.
    pastes.reading(1);
    void send();
    await vi.advanceTimersByTimeAsync(11_000);
    await send();
    expect(outcomes).toEqual([false, true, false, true, false, true]);
  });
});
