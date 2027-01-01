import { AVALON_RECOVERY_REDEEM_ROUTE } from "@t3tools/contracts/avalonPeople";
import { EnvironmentAuthInvalidError } from "@t3tools/contracts/environmentHttp";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { SidebarProvider } from "../components/ui/sidebar";
import { __setPrimaryHttpRunnerForTests } from "../lib/runtime";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonConnectServer, AvalonSignedOutHost } from "./AvalonConnectServer";
import { AvalonRecoveryAddressEntry, AvalonRecoveryEntry } from "./AvalonRecoveryCode";

const CODE = "INVENTED-RECOVERY-CODE-1234";

/**
 * The host as the sign-in page reaches it: the redeem route answers, and the pairing exchange is
 * held open (the real handler reloads the page once it succeeds) and reports what it was sent.
 */
function teamHost(
  options: {
    readonly exchangeLost?: boolean;
    /** What it answers each time the code is asked about again. */
    readonly again?: number;
  } = {},
) {
  const attempts: string[] = [];
  const redeemed: string[] = [];
  const others: string[] = [];
  const exchanged = Promise.withResolvers<{ url: string; body: string }>();
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const body = await request.text();
    if (new URL(request.url).pathname === AVALON_RECOVERY_REDEEM_ROUTE) {
      redeemed.push(request.url);
      const asked = JSON.parse(body) as { code: string; attempt: string };
      if (asked.code !== CODE) return new Response(null, { status: 400 });
      attempts.push(asked.attempt);
      if (options.again !== undefined && attempts.length > 1)
        return new Response(null, { status: options.again });
      return Response.json({
        signIn: "pair",
        credential:
          options.exchangeLost && attempts.length > 1 ? "pairing-AGAIN" : "pairing-INVENTED",
      });
    }
    // The page may ask the host other things first (its description); only the exchange counts.
    others.push(request.url);
    if (new URL(request.url).pathname === "/api/auth/browser-session")
      exchanged.resolve({ url: request.url, body });
    return new Promise<Response>(() => {});
  });
  return {
    attempts,
    redeemed,
    others,
    exchanged: exchanged.promise,
    [Symbol.dispose]: () => spy.mockRestore(),
  };
}

/** This page served as the hosted app, for one test. */
function hostedHere() {
  vi.stubEnv("VITE_HOSTED_APP_URL", window.location.origin);
  return { [Symbol.dispose]: () => void vi.unstubAllEnvs() };
}

const OWNERS_ONLY = "Recovery codes are for owners. Teammates: ask an owner for a new invite link.";

describe("the hosted app's way to a recovery code", () => {
  it("is under Connect a server when nothing is connected, and only on the hosted app", async () => {
    const connect = (
      <AppAtomRegistryProvider>
        <AvalonConnectServer />
      </AppAtomRegistryProvider>
    );
    {
      await using screen = await render(connect);
      await expect
        .element(screen.getByRole("button", { name: "Enter pairing code" }))
        .toBeVisible();
      expect(screen.getByRole("button", { name: "Use a recovery code" }).elements()).toEqual([]);
    }
    using _hosted = hostedHere();
    await using screen = await render(connect);
    await screen.getByRole("button", { name: "Use a recovery code" }).click();
    await expect.element(screen.getByLabelText("Avalon Flow address")).toHaveValue("");
    await expect.element(screen.getByText(OWNERS_ONLY)).toBeVisible();
  });

  it("says which team signed this browser out, with both ways back and its address filled in", async () => {
    using _hosted = hostedHere();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonSignedOutHost host={{ name: "Ambermill Studio", address: "https://team.example" }} />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByText("This browser was signed out of Ambermill Studio"))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Sign in again" })).toBeVisible();
    await screen.getByRole("button", { name: "Use a recovery code" }).click();
    await expect
      .element(screen.getByLabelText("Avalon Flow address"))
      .toHaveValue("https://team.example");
    await expect.element(screen.getByText(OWNERS_ONLY)).toBeVisible();
  });

  it("offers it signed out, and a bad address shows the problem and goes nowhere", async () => {
    const before = window.location.href;
    await using screen = await render(
      <SidebarProvider>
        <HostedEmptyState />
      </SidebarProvider>,
    );
    await screen.getByRole("button", { name: "Use a recovery code" }).click();
    await expect.element(screen.getByLabelText("Recovery code")).not.toBeInTheDocument();
    await userEvent.fill(screen.getByLabelText("Avalon Flow address"), "team example");
    await screen.getByRole("button", { name: "Continue" }).click();
    await expect
      .element(screen.getByText("That isn't an address. Check it for typos."))
      .toBeVisible();
    expect(window.location.href).toBe(before);
  });

  it("opens the host's own sign-in page over https only", async () => {
    const went: string[] = [];
    await using screen = await render(<AvalonRecoveryAddressEntry go={(url) => went.push(url)} />);
    await screen.getByRole("button", { name: "Use a recovery code" }).click();
    await expect
      .element(
        screen.getByText("Enter your team's address. You'll type the code on the next page."),
      )
      .toBeVisible();
    const address = screen.getByLabelText("Avalon Flow address");
    const go = screen.getByRole("button", { name: "Continue" });
    for (const insecure of ["http://team.example", "ftp://team.example"]) {
      await userEvent.fill(address, insecure);
      await go.click();
      await expect
        .element(screen.getByText("Use the https:// address of your Avalon Flow."))
        .toBeVisible();
    }
    expect(went).toEqual([]);
    await userEvent.fill(address, "team.example/avalon");
    await go.click();
    expect(went).toEqual(["https://team.example/pair"]);
  });
});

describe("the recovery entry on a host's own sign-in page", () => {
  it("spends a code here and hands the sign-in to the usual pairing, never in a URL", async () => {
    using host = teamHost();
    const before = window.location.href;
    await using screen = await render(
      <AvalonRecoveryEntry>
        <p>Invented pairing form</p>
      </AvalonRecoveryEntry>,
    );
    await expect.element(screen.getByText("Invented pairing form")).toBeVisible();
    await screen.getByRole("button", { name: "Use a recovery code" }).click();
    const field = screen.getByLabelText("Recovery code");

    await userEvent.fill(field, "WRONG-CODE");
    await screen.getByRole("button", { name: "Sign in" }).click();
    await expect
      .element(screen.getByText("That code didn't work. Check it for typos."))
      .toBeVisible();

    await userEvent.fill(field, CODE);
    await screen.getByRole("button", { name: "Sign in" }).click();
    await expect.element(screen.getByText(/Code accepted/)).toBeVisible();
    await screen.getByRole("button", { name: "Continue" }).click();
    const exchange = await host.exchanged;
    expect(JSON.parse(exchange.body)).toMatchObject({ credential: "pairing-INVENTED" });

    const redeem = `${window.location.origin}${AVALON_RECOVERY_REDEEM_ROUTE}`;
    expect(host.redeemed).toEqual([redeem, redeem]);
    expect([...host.redeemed, ...host.others, window.location.href].join(" ")).not.toContain(CODE);
    expect(window.location.href).toBe(before);
  });

  it("finishes a sign-in whose answer was lost, and asks before one is thrown away", async () => {
    using host = teamHost({ exchangeLost: true });
    const retried = Promise.withResolvers<void>();
    let exchanges = 0;
    __setPrimaryHttpRunnerForTests(() => {
      exchanges += 1;
      // The first credential was spent by a try whose answer never came back.
      if (exchanges === 1)
        return Promise.reject(
          new EnvironmentAuthInvalidError({
            code: "auth_invalid",
            reason: "invalid_credential",
            traceId: "trace-lost",
          }),
        );
      retried.resolve();
      return new Promise(() => {});
    });
    try {
      await using screen = await render(
        <AvalonRecoveryEntry>
          <p>Invented pairing form</p>
        </AvalonRecoveryEntry>,
      );
      await screen.getByRole("button", { name: "Use a recovery code" }).click();
      await userEvent.fill(screen.getByLabelText("Recovery code"), CODE);
      await screen.getByRole("button", { name: "Sign in" }).click();
      await expect.element(screen.getByText(/stays open for 10 minutes/)).toBeVisible();

      screen.router!.history.push("/elsewhere");
      await expect.element(page.getByText("Leave without signing in?")).toBeVisible();
      await page.getByRole("button", { name: "Stay" }).click();

      await screen.getByRole("button", { name: "Continue" }).click();
      await retried.promise;
      expect(screen.getByText(/That sign-in ran out/).elements()).toEqual([]);
      // Asked again as the same device: the host gives nobody else a second sign-in.
      expect(host.attempts).toHaveLength(2);
      expect(host.attempts[0]).toMatch(/^[a-f0-9]{64}$/);
      expect(host.attempts[1]).toBe(host.attempts[0]);
    } finally {
      __setPrimaryHttpRunnerForTests();
    }
  });

  it("stays on the accepted code while the host can't say whether the sign-in is over", async () => {
    using _host = teamHost({ again: 429 });
    __setPrimaryHttpRunnerForTests(() =>
      Promise.reject(
        new EnvironmentAuthInvalidError({
          code: "auth_invalid",
          reason: "invalid_credential",
          traceId: "trace-slowed",
        }),
      ),
    );
    try {
      await using screen = await render(
        <AvalonRecoveryEntry>
          <p>Invented pairing form</p>
        </AvalonRecoveryEntry>,
      );
      await screen.getByRole("button", { name: "Use a recovery code" }).click();
      await userEvent.fill(screen.getByLabelText("Recovery code"), CODE);
      await screen.getByRole("button", { name: "Sign in" }).click();
      await screen.getByRole("button", { name: "Continue" }).click();
      await expect
        .element(screen.getByText("Too many tries. Wait a moment and try again."))
        .toBeVisible();
      await expect.element(screen.getByText(/Code accepted/)).toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    } finally {
      __setPrimaryHttpRunnerForTests();
    }
  });

  it("returns to the code entry with a translated expiry message when the pairing credential ran out", async () => {
    // The host has nothing more for the code either.
    using _host = teamHost({ again: 400 });
    __setPrimaryHttpRunnerForTests(() =>
      Promise.reject(
        new EnvironmentAuthInvalidError({
          code: "auth_invalid",
          reason: "invalid_credential",
          traceId: "trace-expired",
        }),
      ),
    );
    try {
      await using screen = await render(
        <AvalonRecoveryEntry>
          <p>Invented pairing form</p>
        </AvalonRecoveryEntry>,
        { locale: "de" },
      );
      await screen.getByRole("button", { name: /Wiederherstellungscode verwenden/ }).click();
      await userEvent.fill(screen.getByLabelText(/Wiederherstellungscode/), CODE);
      await screen.getByRole("button", { name: "Anmelden" }).click();
      await expect.element(screen.getByRole("button", { name: "Weiter" })).toBeVisible();
      await screen.getByRole("button", { name: "Weiter" }).click();
      await expect
        .element(
          screen.getByText(
            "Diese Anmeldung ist abgelaufen. Gib einen neuen Wiederherstellungscode ein oder bitte dein Team um einen Link.",
          ),
        )
        .toBeVisible();
      await expect.element(screen.getByLabelText(/Wiederherstellungscode/)).toBeVisible();
    } finally {
      __setPrimaryHttpRunnerForTests();
    }
  });
});
