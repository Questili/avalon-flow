import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The host: this person's own mailbox, and what they asked of it.
const host = vi.hoisted(() => ({
  mailbox: null as null | { account: string; state: string; needsSignInToSend?: boolean },
  started: [] as Array<Record<string, unknown>>,
  finished: [] as Array<Record<string, unknown>>,
  removed: 0,
  removedTheirs: [] as Array<string>,
  // Every command gets no answer, as with the connection lost.
  lost: false,
  // The real sign-in windows a test opened; null keeps the others on the paste path.
  popups: null as null | Array<Window | null>,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const allowed = Atom.make(true);
  const mine = Atom.make(() =>
    AsyncResult.success({
      orgId: "org-1",
      mailbox:
        host.mailbox === null
          ? null
          : { connectionId: "conn-mine", preset: "google", ...host.mailbox },
      services: [
        { service: "google", label: "Google", ready: true },
        { service: "microsoft", label: "Microsoft", ready: false },
      ],
      signInAddress: "https://avalon.invented/oauth/return",
    }),
  );
  // A member's host sends no "connections" refresh: the screen must read its list again itself.
  const command = <I,>(label: string, run: (input: I) => unknown) => ({
    label,
    permissionAtom: () => allowed,
    run: commandRun(async (_registry: never, { input }: { readonly input: I }) =>
      host.lost
        ? AsyncResult.failure(Cause.fail(new Error("Connection lost")))
        : AsyncResult.success(run(input)),
    ),
  });
  const people = Atom.make(() =>
    AsyncResult.success({ people: [{ personId: "zoya", displayName: "Zoya" }] }),
  );
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      myMailbox: () => mine,
      people: () => people,
      myMailboxSignInStart: command("test:start", (input: Record<string, unknown>) => {
        host.started.push(input);
        return {
          signInId: "s",
          authorizationUrl: "https://accounts.invented/sign-in",
          host: "accounts.invented",
          expiresAt: 0,
        };
      }),
      myMailboxSignInFinish: command("test:finish", (input: Record<string, unknown>) => {
        host.finished.push(input);
        host.mailbox = { account: "meera@ambermill.example", state: "active" };
        return null;
      }),
      // The owner may make it the company's: the widest row, three buttons.
      mailboxMove: command("test:move", () => null),
      myMailboxRemove: command("test:remove", () => {
        host.removed++;
        host.mailbox = null;
        return null;
      }),
      connectionRemove: command("test:removeTheirs", (input: { connectionId: string }) => {
        host.removedTheirs.push(input.connectionId);
        return null;
      }),
    } as never,
  };
});
vi.mock(import("./AvalonConnectionSignIn"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    openSignInWindow: () => {
      if (host.popups === null) return null;
      const popup = real.openSignInWindow();
      host.popups.push(popup);
      return popup;
    },
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonMyMailbox, AvalonPeopleMailboxes } from "./AvalonMyMailbox";
import { AvalonOwnSubpage } from "./settings/AvalonOwnSubpage";

function setup(mailbox: (typeof host)["mailbox"]) {
  host.mailbox = mailbox;
  host.started = [];
  host.finished = [];
  host.removed = 0;
  host.removedTheirs = [];
  host.lost = false;
  host.popups = null;
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonMyMailbox environmentId={"env-1" as never} orgId={"org-1" as never} />
  </AppAtomRegistryProvider>
);

describe("Your mailbox", () => {
  it("connects your own Google mail, shows its address, and disconnects it", async () => {
    setup(null);
    await using _screen = await render(screen());
    // Microsoft isn't set up for the company: said, and its button can't be pressed.
    await expect.element(page.getByRole("button", { name: "Connect Microsoft" })).toBeDisabled();
    await userEvent.click(page.getByRole("button", { name: "Connect Google" }));
    expect(host.started).toEqual([{ orgId: "org-1", service: "google", returnTo: "web" }]);
    await userEvent.fill(
      page.getByRole("textbox"),
      "https://avalon.invented/oauth/return?state=w.x&code=y",
    );
    await userEvent.click(page.getByRole("button", { name: "Finish" }));
    await expect.element(page.getByText("meera@ambermill.example", { exact: true })).toBeVisible();
    expect(host.finished).toHaveLength(1);
    await userEvent.click(page.getByRole("button", { name: "Disconnect" }));
    const confirm = page.getByRole("alertdialog");
    await expect.element(confirm.getByText("Disconnect meera@ambermill.example?")).toBeVisible();
    await userEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    await expect.element(confirm).not.toBeInTheDocument();
    expect(host.removed).toBe(0);
    await expect.element(page.getByText("meera@ambermill.example", { exact: true })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Disconnect" }));
    await userEvent.click(
      page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }),
    );
    await expect.element(page.getByRole("button", { name: "Connect Google" })).toBeVisible();
    expect(host.removed).toBe(1);
  });

  it("finishes only from its own sign-in window answering this sign-in, then closes it", async () => {
    setup(null);
    const popups: Array<Window | null> = [];
    host.popups = popups;
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Connect Google" }));
    const popup = popups[0];
    if (popup === null || popup === undefined) throw new Error("No sign-in window opened.");
    const post = (source: Window, state: string, code: string) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://avalon.invented",
          source,
          data: {
            type: "kin-sign-in",
            response: `https://avalon.invented/oauth/return?state=${state}&code=${code}`,
          },
        }),
      );
    try {
      // Another window at the sign-in address, and this window answering another sign-in.
      post(window, "s", "elsewhere");
      post(popup, "other", "stale");
      post(popup, "s", "y");
      await expect
        .element(page.getByText("meera@ambermill.example", { exact: true }))
        .toBeVisible();
      expect(host.finished).toEqual([
        { orgId: "org-1", response: "https://avalon.invented/oauth/return?state=s&code=y" },
      ]);
      // A window that was on its way to another address reports closed a moment after close().
      await expect.poll(() => popup.closed, { timeout: 10_000 }).toBe(true);
    } finally {
      popup.close();
    }
  });

  it("asks for a sign-in again when the mailbox needs one", async () => {
    setup({ account: "meera@ambermill.example", state: "needs_sign_in" });
    await using _screen = await render(screen());
    await expect.element(page.getByText("needs signing in again", { exact: false })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Sign in again" }).last());
    // The row's own mailbox, by id: several may be connected.
    expect(host.started).toEqual([
      { orgId: "org-1", service: "google", returnTo: "web", connectionId: "conn-mine" },
    ]);
  });

  it("asks for a sign-in again when the mailbox was signed in without what sending needs", async () => {
    setup({ account: "meera@ambermill.example", state: "active", needsSignInToSend: true });
    await using _screen = await render(screen());
    await expect.element(page.getByText("needs signing in again", { exact: false })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Sign in again" }).last());
    expect(host.started).toEqual([
      { orgId: "org-1", service: "google", returnTo: "web", connectionId: "conn-mine" },
    ]);
  });

  it("says a whole sentence when the sign-in or the disconnect gets no answer", async () => {
    setup({ account: "meera@ambermill.example", state: "needs_sign_in" });
    host.lost = true;
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonOwnSubpage
          target={{ environmentId: "env-1" as never, orgId: "org-1" as never }}
          id="conn-mine"
          onBack={() => {}}
          otherwise={null}
        />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Sign in again" }).last());
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(
        "Couldn't start the sign-in. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
      );
    await userEvent.click(page.getByRole("button", { name: "Disconnect" }));
    await userEvent.click(
      page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }),
    );
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(
        "Couldn't disconnect this mailbox. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
      );
  });
});

const zoya = {
  personId: "zoya" as never,
  connectionId: "conn-zoya" as never,
  account: "zoya@ambermill.example",
  state: "active" as const,
};
const arjun = {
  ...zoya,
  personId: "arjun" as never,
  connectionId: "conn-arjun" as never,
  account: "arjun@ambermill.example",
};
const teammates = (mailboxes: ReadonlyArray<typeof zoya>, orgId = "org-1") => (
  <AppAtomRegistryProvider>
    <AvalonPeopleMailboxes
      environmentId={"env-1" as never}
      orgId={orgId as never}
      mailboxes={mailboxes}
    />
  </AppAtomRegistryProvider>
);

const disconnectFrom = async (name: string) => {
  await userEvent.click(page.getByRole("button", { name: `More for ${name}` }));
  await userEvent.click(page.getByRole("menuitem", { name: "Disconnect" }));
};

describe("Teammates' mailboxes", () => {
  it("asks before disconnecting, naming whose, and disconnects only on the yes", async () => {
    setup(null);
    await using _screen = await render(teammates([zoya]));
    await disconnectFrom("Zoya");
    const confirm = page.getByRole("alertdialog");
    await expect
      .element(confirm.getByText("Disconnect Zoya's mailbox, zoya@ambermill.example?"))
      .toBeVisible();
    expect(host.removedTheirs).toEqual([]);
    await userEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    await expect.element(confirm).not.toBeInTheDocument();
    expect(host.removedTheirs).toEqual([]);

    host.lost = true;
    await disconnectFrom("Zoya");
    await userEvent.click(confirm.getByRole("button", { name: "Disconnect" }));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(
        "Couldn't disconnect this mailbox. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
      );

    host.lost = false;
    await expect.element(confirm).not.toBeInTheDocument();
    await disconnectFrom("Zoya");
    await userEvent.click(confirm.getByRole("button", { name: "Disconnect" }));
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    expect(host.removedTheirs).toEqual(["conn-zoya"]);
  });

  it("closes the question for good when its mailbox goes or another company comes on screen", async () => {
    setup(null);
    await using view = await render(teammates([zoya, arjun]));
    const confirm = page.getByRole("alertdialog");
    const ask = async () => {
      await disconnectFrom("Zoya");
      await expect
        .element(confirm.getByText("Disconnect Zoya's mailbox", { exact: false }))
        .toBeVisible();
    };
    // Its row goes while another stays, then the last row goes: neither comes back asking.
    for (const left of [[arjun], []]) {
      await ask();
      await view.rerender(teammates(left));
      await expect.element(confirm).not.toBeInTheDocument();
      await view.rerender(teammates([zoya, arjun]));
      await expect.element(page.getByText("zoya@ambermill.example")).toBeVisible();
      expect(confirm.elements()).toHaveLength(0);
    }
    await ask();
    await view.rerender(teammates([zoya, arjun], "org-2"));
    await expect.element(confirm).not.toBeInTheDocument();
    await view.rerender(teammates([zoya, arjun]));
    expect(confirm.elements()).toHaveLength(0);
    expect(host.removedTheirs).toEqual([]);

    // One company's failure isn't said over another's list.
    host.lost = true;
    await ask();
    await userEvent.click(confirm.getByRole("button", { name: "Disconnect" }));
    await expect.element(page.getByRole("alert")).toBeVisible();
    await view.rerender(teammates([zoya, arjun], "org-2"));
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });

  it("disconnects once however fast the yes is pressed twice", async () => {
    setup(null);
    await using _screen = await render(teammates([zoya]));
    const yes = page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" });
    await disconnectFrom("Zoya");
    await userEvent.dblClick(yes);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(host.removedTheirs).toEqual(["conn-zoya"]);

    // Both presses before the screen draws again.
    await disconnectFrom("Zoya");
    const button = yes.element() as HTMLButtonElement;
    button.click();
    button.click();
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(host.removedTheirs).toEqual(["conn-zoya", "conn-zoya"]);
  });
});
