import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { commands } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import ChatMarkdown from "../components/ChatMarkdown";
import { HostImageUrlContext } from "../components/chat/hostImageUrl";
import { ToolActivityIconView } from "../components/chat/TimelineToolActivityIcon";
import { TimelineRowCtx } from "../components/chat/timelineRowContext";
import { AvalonMarkdown } from "./AvalonMarkdown";
import { outsideRequests } from "./outsideRequests.testkit";

// A remote environment's server, as desktop, app.t3.codes and a second machine reach it: our own
// server, on an origin that isn't the page's.
const REMOTE = "https://remote-env.ambermill-invented.ts.net";
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: (_environmentId, resource) => ({
    _tag: "Success",
    url:
      resource?._tag === "attachment"
        ? `${REMOTE}/api/assets/attachment/${resource.attachmentId}?token=t`
        : `${REMOTE}/api/assets/native-app-icon?token=t`,
    expiresAt: Number.MAX_SAFE_INTEGER,
  }),
}));

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    servePictures: (origin: string, serve: boolean) => Promise<void>;
  }
}

const ENVIRONMENT_ID = EnvironmentId.make("environment-remote");
const ownServer = (address: string) => address.startsWith(`${REMOTE}/`);
// The invented host does not resolve, so without an answer each picture fails within
// milliseconds and is swapped for its "unavailable" label before the test can look at it.
async function remoteAnswers(): Promise<AsyncDisposable> {
  await commands.servePictures(REMOTE, true);
  return { [Symbol.asyncDispose]: () => commands.servePictures(REMOTE, false) };
}

describe("what our own server serves from another origin still loads", () => {
  it.each([
    ["a coding thread", ChatMarkdown],
    ["an Avalon Flow chat", AvalonMarkdown],
  ] as const)(
    "in %s, an attachment and a workspace picture load from the environment's server",
    async (_where, Markdown) => {
      await using _remote = await remoteAnswers();
      await using _screen = await render(
        <HostImageUrlContext value={(path) => `${REMOTE}/api/assets/file?path=${path}`}>
          <Markdown
            text={"![Plan](#own:plan-1)\n\n![Diagram](/tmp/project/diagram.png)"}
            cwd="/tmp/project"
            environmentId={ENVIRONMENT_ID}
            imageAttachment={(src) => (src.startsWith("#own:") ? src.slice(5) : null)}
          />
        </HostImageUrlContext>,
      );
      const shown = (alt: string) => {
        const image = document.querySelector<HTMLImageElement>(`img[alt="${alt}"]`);
        return image?.complete && image.naturalWidth > 0 ? image.getAttribute("src") : undefined;
      };
      await vi.waitFor(() =>
        expect([shown("Plan"), shown("Diagram")]).toEqual([
          `${REMOTE}/api/assets/attachment/plan-1?token=t`,
          `${REMOTE}/api/assets/file?path=/tmp/project/diagram.png`,
        ]),
      );
      expect(outsideRequests().filter((address) => !ownServer(address))).toEqual([]);
    },
  );

  it("a native app's tool icon, signed by the environment's server, is drawn", async () => {
    await using _remote = await remoteAnswers();
    await using screen = await render(
      <TimelineRowCtx
        value={
          {
            resolvedTheme: "light",
            activeThreadEnvironmentId: ENVIRONMENT_ID,
          } as never
        }
      >
        <ToolActivityIconView
          icon={
            { _tag: "native-app", app: { bundleId: "com.apple.Notes", name: "Notes" } } as never
          }
          fallbackName="bot"
          className="size-4"
          muted={false}
        />
      </TimelineRowCtx>,
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector("img")?.getAttribute("src")).toBe(
        `${REMOTE}/api/assets/native-app-icon?token=t`,
      ),
    );
    expect(outsideRequests().filter((address) => !ownServer(address))).toEqual([]);
  });
});
