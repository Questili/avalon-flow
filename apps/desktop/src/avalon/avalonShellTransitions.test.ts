import { assert, describe, it } from "@effect/vitest";

import {
  avalonShellDownloadName,
  avalonTeamHome,
  readAvalonDesktopLink,
} from "./avalonDesktopLink.ts";
import { makeAvalonShellTransitions } from "./avalonShellTransitions.ts";

const ARJUN = "https://avalon.ambermill.example";
const OTHER = "https://avalon.other.example";
const INVITE_ROUTE = "/api/avalon/invite/accept";

describe("makeAvalonShellTransitions", () => {
  it("drops a launch check that comes back after the person moved on", () => {
    const owner = makeAvalonShellTransitions(ARJUN);
    const launch = owner.begin();
    const join = owner.startJoin(OTHER, "/avalon/invite", INVITE_ROUTE);
    assert.isFalse(owner.isCurrent(launch));
    assert.isFalse(owner.signedOut(launch, ARJUN));
    assert.strictEqual(owner.remembered(), ARJUN);
    assert.strictEqual(owner.hostOrigin(), OTHER);
    assert.isNotNull(owner.joined(join.generation));
  });

  it("keeps the old team until a new link works, then clears it", () => {
    const owner = makeAvalonShellTransitions(ARJUN);
    const spent = owner.startJoin(OTHER, "/avalon/invite", INVITE_ROUTE);
    assert.deepStrictEqual(owner.failed(spent.generation), { origin: OTHER, previous: ARJUN });
    assert.strictEqual(owner.remembered(), ARJUN);
    assert.strictEqual(owner.hostOrigin(), ARJUN);
    assert.isNull(owner.joined(spent.generation));

    const working = owner.startJoin(OTHER, "/avalon/invite", INVITE_ROUTE);
    owner.committed(working.generation, new URL("/avalon/invite", OTHER));
    owner.committed(working.generation, new URL(avalonTeamHome(OTHER)));
    assert.isTrue(owner.attempt()?.committed);
    assert.isNull(owner.downloadOrigin());
    assert.deepStrictEqual(owner.joined(working.generation), { origin: OTHER, clear: ARJUN });
    assert.strictEqual(owner.remembered(), OTHER);
  });

  it("resumes downloads when Open chats leaves an unused same-team invite", () => {
    const owner = makeAvalonShellTransitions(ARJUN);
    owner.begin();
    const link = readAvalonDesktopLink(`${ARJUN}/kin/invite#org-1.invite-1.s3cret`);
    if (link._tag !== "Link") return assert.fail("expected a join link");
    const invite = new URL(link.url);
    const join = owner.startJoin(link.origin, invite.pathname, INVITE_ROUTE);
    // The invite page opens the chats at the address installed apps know.
    const home = new URL("/kin", ARJUN);
    owner.committed(join.generation, home);
    assert.isNotNull(owner.attempt());
    owner.committed(join.generation, invite);
    assert.isTrue(owner.attempt()?.committed);
    owner.committed(join.generation, home);
    assert.isNull(owner.attempt());
    assert.isNull(owner.joined(join.generation));
    assert.strictEqual(owner.remembered(), ARJUN);

    const file = {
      getFilename: () => "Brief.pdf",
      getInitiatorOrigin: () => ARJUN,
      getURLChain: () => [`${ARJUN}/files/1`],
    };
    assert.strictEqual(avalonShellDownloadName(owner.downloadOrigin(), ARJUN, file), "Brief.pdf");
    assert.isNull(
      avalonShellDownloadName(owner.downloadOrigin(), ARJUN, {
        ...file,
        getURLChain: () => [`${OTHER}/files/1`],
      }),
    );
    owner.forget();
    assert.isNull(avalonShellDownloadName(owner.downloadOrigin(), ARJUN, file));
    const again = owner.startJoin(ARJUN, invite.pathname, INVITE_ROUTE);
    owner.committed(again.generation, invite);
    assert.isNull(owner.downloadOrigin());
    owner.joined(again.generation);
    assert.strictEqual(avalonShellDownloadName(owner.downloadOrigin(), ARJUN, file), "Brief.pdf");
  });

  it("ignores an answer for a link the person has since left", () => {
    const owner = makeAvalonShellTransitions(null);
    const first = owner.startJoin(ARJUN, "/pair", "/api/auth/browser-session");
    owner.begin();
    assert.isNull(owner.joined(first.generation));
    assert.isNull(owner.failed(first.generation));
    assert.strictEqual(owner.remembered(), null);
  });

  it("forgets the team when the person signs out, and drops what was pending", () => {
    const owner = makeAvalonShellTransitions(ARJUN);
    const pending = owner.startJoin(OTHER, "/avalon/invite", INVITE_ROUTE);
    assert.strictEqual(owner.forget(), ARJUN);
    assert.strictEqual(owner.remembered(), null);
    assert.strictEqual(owner.hostOrigin(), null);
    assert.isNull(owner.joined(pending.generation));
    assert.strictEqual(makeAvalonShellTransitions(null).forget(), null);
  });

  it("remembers the team after a recovery code signs in an owner or a teammate", () => {
    const PAIR_ROUTE = "/api/auth/browser-session";
    const routes = [PAIR_ROUTE, INVITE_ROUTE];
    const owner = makeAvalonShellTransitions(null);
    const recovery = owner.startRecovery(ARJUN, "/pair", routes);
    assert.strictEqual(owner.hostOrigin(), ARJUN);
    // Nothing answers for it before its sign-in page shows, nor from another host.
    assert.isNull(owner.redeems(new URL(PAIR_ROUTE, ARJUN)));
    owner.committed(recovery.generation, new URL("/pair", ARJUN));
    assert.isNull(owner.redeems(new URL(PAIR_ROUTE, OTHER)));
    assert.isNull(owner.redeems(new URL("/api/avalon/recovery/redeem", ARJUN)));
    // A teammate's code goes on to their join page, whose answer still counts.
    owner.committed(recovery.generation, new URL("/avalon/invite", ARJUN));
    assert.strictEqual(owner.redeems(new URL(INVITE_ROUTE, ARJUN))?.kind, "recovery");
    assert.deepStrictEqual(owner.joined(recovery.generation), { origin: ARJUN, clear: null });
    assert.strictEqual(owner.remembered(), ARJUN);

    const again = makeAvalonShellTransitions(null);
    const own = again.startRecovery(ARJUN, "/pair", routes);
    again.committed(own.generation, new URL("/pair", ARJUN));
    assert.strictEqual(again.redeems(new URL(PAIR_ROUTE, ARJUN))?.generation, own.generation);
  });

  it("counts only a pasted device link's own sign-in route", () => {
    const owner = makeAvalonShellTransitions(null);
    const pasted = owner.startJoin(ARJUN, "/pair", "/api/auth/browser-session");
    owner.committed(pasted.generation, new URL("/pair", ARJUN));
    assert.strictEqual(owner.redeems(new URL("/api/auth/browser-session", ARJUN))?.kind, "link");
    assert.isNull(owner.redeems(new URL(INVITE_ROUTE, ARJUN)));
  });

  it("signs out only the team the launch check asked about", () => {
    const owner = makeAvalonShellTransitions(ARJUN);
    const launch = owner.begin();
    assert.isTrue(owner.signedOut(launch, ARJUN));
    assert.strictEqual(owner.remembered(), null);
  });
});
