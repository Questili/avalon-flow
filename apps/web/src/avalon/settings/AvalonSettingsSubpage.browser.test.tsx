import { createBrowserHistory } from "@tanstack/react-router";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { closeAvalonSettings, openAvalonSettings } from "../avalonSettingsAddress";
import { AvalonSettingsSubpage, AvalonSettingsTrail } from "./AvalonSettingsSubpage";

// Settings' header slots, as the modal gives them, and a mailbox page that opens one of its rules.
function MailboxThenRule() {
  const [back, setBack] = useState<HTMLElement | null>(null);
  const [trail, setTrail] = useState<HTMLElement | null>(null);
  const [rule, setRule] = useState(false);
  return (
    <>
      <div ref={setBack} />
      <ol ref={setTrail} />
      <AvalonSettingsTrail value={{ back, trail, scroller: null }}>
        {rule ? (
          <AvalonSettingsSubpage
            title="Mail rule"
            backTo="accounts@ambermill.example"
            onBack={() => setRule(false)}
          >
            <button type="button">Run now</button>
          </AvalonSettingsSubpage>
        ) : (
          <AvalonSettingsSubpage
            title="accounts@ambermill.example"
            backTo="Connections"
            onBack={() => {}}
          >
            <ul>
              <li>
                <button type="button" onClick={() => setRule(true)}>
                  Open rule: From junipercold.example
                </button>
              </li>
            </ul>
          </AvalonSettingsSubpage>
        )}
      </AvalonSettingsTrail>
    </>
  );
}

describe("AvalonSettingsSubpage: where focus goes on a drill-in", () => {
  it("puts focus on the rule page's name when a rule opens from its mailbox, not on the body", async () => {
    await using _screen = await render(<MailboxThenRule />);
    await userEvent.click(
      page.getByRole("button", { name: "Open rule: From junipercold.example" }),
    );
    await expect.element(page.getByText("Mail rule", { exact: true })).toHaveFocus();
    await userEvent.click(page.getByRole("button", { name: "Back to accounts@ambermill.example" }));
    await expect
      .element(page.getByText("accounts@ambermill.example", { exact: true }))
      .toHaveFocus();
  });
});

describe("Settings' subpages in the browser's own history", () => {
  // The browser goes back on its own time and joins entries made together, unlike a test router's.
  it("goes up one level on Back, and Close leaves past a subpage", async () => {
    using stack = new DisposableStack();
    const history = createBrowserHistory();
    stack.defer(() => history.destroy());
    const before = window.location.href;
    stack.defer(() => window.history.replaceState(null, "", before));
    const here = () => `${window.location.pathname}${window.location.search}`;
    history.push("/avalon");
    history.flush();

    openAvalonSettings(history, "connections", { open: "mail-rules" });
    history.flush();
    expect(here()).toBe("/avalon?settings=connections&open=mail-rules");
    history.back();
    await vi.waitFor(() => expect(here()).toBe("/avalon?settings=connections"));

    openAvalonSettings(history, "team", { open: "person:zoya" });
    history.flush();
    expect(here()).toBe("/avalon?settings=team&open=person%3Azoya");
    closeAvalonSettings(history);
    await vi.waitFor(() => expect(here()).toBe("/avalon"));
  });
});
