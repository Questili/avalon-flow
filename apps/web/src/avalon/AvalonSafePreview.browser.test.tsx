import { render } from "../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";
import { GlobalWorkerOptions } from "pdfjs-dist";
import "~/index.css";

// The real source view highlights through a worker pool; the text it is handed is what matters.
vi.mock(import("../components/files/ReadOnlySourcePreview"), () => ({
  default: ({ text }: { text: string }) => <pre>{text}</pre>,
}));

import { ToastProvider } from "~/components/ui/toast";
// The previewer chunk the wrapper loads lazily, loaded before any test opens a file.
import "../components/files/AttachmentFilePreview";
import { LazyAttachmentFilePreview } from "./AvalonLazyFilePreview";

declare global {
  interface Window {
    __avalonRan?: string;
  }
}

const SHOWN = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "text/markdown",
  "text/plain",
  "application/octet-stream",
]);
const script = (tag: string) =>
  `<script>window.top.__avalonRan = "${tag}"; window.parent.__avalonRan = "${tag}";</script>`;

// The review's inputs: a PDF named file whose type is unparseable, an uploaded page, an SVG.
const CASES = [
  { name: "invoice.pdf", mimeType: ";", body: `<!DOCTYPE html>${script("semicolon")}` },
  { name: "invoice.pdf", mimeType: ";\u0080", body: `<!DOCTYPE html>${script("high")}` },
  { name: "page.html", mimeType: "text/html", body: `<!DOCTYPE html>${script("html")}` },
  {
    name: "logo.svg",
    mimeType: "image/svg+xml",
    body: `<svg xmlns="http://www.w3.org/2000/svg">${script("svg")}</svg>`,
  },
] as const;

describe("a file someone uploaded, opened in Avalon", () => {
  it.each(CASES)("never runs what $name ($mimeType) carries", async (one) => {
    delete window.__avalonRan;
    const minted: Array<string> = [];
    const original = URL.createObjectURL.bind(URL);
    const spy = vi.spyOn(URL, "createObjectURL").mockImplementation((object) => {
      if (object instanceof Blob) minted.push(object.type);
      return original(object);
    });
    try {
      const file = new Blob([one.body], { type: one.mimeType });
      await using screen = await render(
        <ToastProvider>
          <LazyAttachmentFilePreview
            name={one.name}
            mimeType={one.mimeType}
            sizeBytes={file.size}
            file={file}
          />
        </ToastProvider>,
      );
      if (one.name.endsWith(".pdf")) {
        // Handed over as a PDF and nothing else, whatever it claimed to be.
        await vi.waitFor(() => expect(minted).toContain("application/pdf"), { timeout: 10_000 });
      } else if (one.name.endsWith(".svg")) {
        // Drawn as an image from a data: URL, as outside media shows one: nothing in it runs, and
        // no SVG blob is minted that could be opened as a page.
        await vi.waitFor(
          () =>
            expect(screen.container.querySelector("img")?.getAttribute("src")).toMatch(
              /^data:image\/svg\+xml/,
            ),
          { timeout: 10_000 },
        );
        expect(minted).not.toContain("image/svg+xml");
        expect(screen.container.querySelector("iframe, object, embed")).toBeNull();
      } else {
        // Shown as its source: the script is text on the page, in no frame.
        await vi.waitFor(() => expect(screen.container.textContent).toContain("__avalonRan"), {
          timeout: 10_000,
        });
        expect(screen.container.querySelector("iframe, object, embed")).toBeNull();
      }
      for (const type of minted)
        expect(SHOWN.has(type), `minted ${JSON.stringify(type)}`).toBe(true);
      for (const frame of screen.container.querySelectorAll("iframe")) {
        const sandbox = frame.getAttribute("sandbox");
        if (sandbox !== null) expect(sandbox).not.toContain("allow-scripts");
      }
      // Any frame the page made has loaded (or is closed to this page): nothing in it ran.
      for (const frame of screen.container.querySelectorAll("iframe"))
        await vi.waitFor(
          () =>
            expect(
              frame.contentDocument === null || frame.contentDocument.readyState === "complete",
            ).toBe(true),
          { timeout: 10_000 },
        );
      expect(window.__avalonRan).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  // Chrome here runs either build, so a phone that is behind would be the first to notice.
  it("draws PDFs with the build that older phones can run", async () => {
    await import("../components/files/pdfDocument");
    expect(GlobalWorkerOptions.workerSrc).toContain("/legacy/build/");
  });
});
