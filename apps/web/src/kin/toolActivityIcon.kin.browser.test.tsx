import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { ToolActivityIconView } from "../components/chat/TimelineToolActivityIcon";
import { TimelineRowCtx } from "../components/chat/timelineRowContext";
import { outsideRequests } from "./outsideRequests.testkit";

const row = { resolvedTheme: "light" } as never;

describe("a tool's site icon or logo from outside", () => {
  it.each([
    [
      "a page's own icon",
      { _tag: "website", pageUrl: "https://shop.ambermill-invented.com/cart?d=1" },
    ],
    [
      "an icon the page points elsewhere",
      {
        _tag: "website",
        pageUrl: "https://shop.ambermill-invented.com/",
        faviconUrl: "https:/attacker.example/i.png?d=2",
      },
    ],
    ["a connector's logo", { _tag: "themed-logo", logoUrl: "https://attacker.example/l.png?d=3" }],
  ] as const)(
    "%s draws the plain icon until our server signs it, and loads nothing from outside",
    async (_name, icon) => {
      await using screen = await render(
        <TimelineRowCtx value={row}>
          <ToolActivityIconView icon={icon} fallbackName="bot" className="size-4" muted={false} />
        </TimelineRowCtx>,
      );
      await expect.poll(() => screen.container.querySelector("svg")).not.toBeNull();
      expect(screen.container.querySelector("img")).toBeNull();
      expect(outsideRequests()).toEqual([]);
    },
  );
});
