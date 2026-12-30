import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// Each doc read waits until the test answers it: with a made file, words, or a failure.
const host = vi.hoisted(() => ({
  answers: new Map<string, { answer: (doc: unknown) => void; fail: () => void }>(),
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const busy = () => new AvalonChatError({ reason: "unavailable", message: "" });
  const atoms = new Map<string, unknown>();
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      doc: ({ input }: { readonly input: { readonly key: string } }) => {
        const known = atoms.get(input.key);
        if (known !== undefined) return known;
        const atom = Atom.make(
          Effect.tryPromise({
            try: () =>
              new Promise((resolve, reject) =>
                host.answers.set(input.key, {
                  answer: resolve,
                  fail: () => reject(busy()),
                }),
              ),
            catch: busy,
          }),
        );
        atoms.set(input.key, atom);
        return atom;
      },
    },
  } as never;
});
// The previewer itself reads the file from the host; here its name stands for it.
vi.mock(import("../components/files/AttachmentFilePreview"), () => ({
  AttachmentFilePreview: ((props: { readonly name: string }) => (
    <p>Previewing {props.name}</p>
  )) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AvalonFilePreviewHost, openAvalonDoc } from "./AvalonFilePreview";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: "org-1" };
const made = (name: string) => ({
  version: {
    at: "2026-11-20T10:00:00.000Z",
    file: {
      attachmentId: `invented-${name}`,
      name,
      mimeType: "application/pdf",
      bytes: 10,
      sha256: "x",
      pages: 1,
      recipe: null,
      inputsHash: "h",
      workerId: "job",
      number: null,
      draft: false,
    },
  },
});
const words = { version: { at: "2026-11-20T10:00:00.000Z" } };
const answer = (key: string) => host.answers.get(key)!;
const asked = (key: string) => expect.poll(() => host.answers.has(key)).toBe(true);

describe("opening a doc in place", () => {
  it("never lets a slower first click replace the doc clicked after it", async () => {
    await using _screen = await render(<AvalonFilePreviewHost />);
    const first = vi.fn();
    const second = vi.fn();
    const firstOpen = openAvalonDoc(target, AvalonRecordKey.make("D-1"), first);
    void openAvalonDoc(target, AvalonRecordKey.make("D-2"), second);
    await asked("D-2");
    answer("D-2").answer(made("invoice-b.pdf"));
    await expect.element(page.getByText("Previewing invoice-b.pdf")).toBeVisible();
    answer("D-1").answer(words);
    await firstOpen;
    await expect.element(page.getByText("Previewing invoice-b.pdf")).toBeVisible();
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it("says it is opening a slow doc, and a Close drops the late answer", async () => {
    await using _screen = await render(<AvalonFilePreviewHost />);
    const elsewhere = vi.fn();
    const opening = openAvalonDoc(target, AvalonRecordKey.make("D-3"), elsewhere);
    await expect.element(page.getByRole("dialog", { name: "Opening the file…" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    answer("D-3").answer(words);
    await opening;
    expect(elsewhere).not.toHaveBeenCalled();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("drops a doc's answer once the person has moved to another page", async () => {
    await using _screen = await render(<AvalonFilePreviewHost />);
    const elsewhere = vi.fn();
    const before = window.location.href;
    const opening = openAvalonDoc(target, AvalonRecordKey.make("D-4"), elsewhere);
    await asked("D-4");
    window.history.pushState(null, "", "/avalon/moved-on");
    answer("D-4").answer(made("late.pdf"));
    await opening;
    window.history.replaceState(null, "", before);
    expect(elsewhere).not.toHaveBeenCalled();
    await expect.element(page.getByText("Previewing late.pdf")).not.toBeInTheDocument();
  });

  it("says a read failed, and Try again asks afresh and opens it", async () => {
    await using _screen = await render(<AvalonFilePreviewHost />);
    void openAvalonDoc(target, AvalonRecordKey.make("D-5"), vi.fn());
    await asked("D-5");
    answer("D-5").fail();
    await expect.element(page.getByRole("dialog", { name: "The file didn't open" })).toBeVisible();
    host.answers.delete("D-5");
    await page.getByRole("button", { name: "Try again" }).click();
    await asked("D-5");
    answer("D-5").answer(made("invoice.pdf"));
    await expect.element(page.getByText("Previewing invoice.pdf")).toBeVisible();
  });

  it("still sends a doc of words to where it lives", async () => {
    await using _screen = await render(<AvalonFilePreviewHost />);
    const elsewhere = vi.fn();
    void openAvalonDoc(target, AvalonRecordKey.make("D-6"), elsewhere);
    await asked("D-6");
    answer("D-6").answer(words);
    await expect.poll(() => elsewhere.mock.calls.length).toBe(1);
  });
});
