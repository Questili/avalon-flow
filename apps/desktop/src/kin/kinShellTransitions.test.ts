import { assert, describe, it } from "@effect/vitest";

import { kinShellDownloadName, kinTeamHome, readKinDesktopLink } from "./kinDesktopLink.ts";
import { makeKinShellTransitions } from "./kinShellTransitions.ts";

const ARJUN = "https://kin.ambermill.example";
const OTHER = "https://kin.other.example";
const INVITE_ROUTE = "/api/kin/invite/accept";

describe("makeKinShellTransitions", () => {
  it("drops a launch check that comes back after the person moved on", () => {
    const owner = makeKinShellTransitions(ARJUN);
    const launch = owner.begin();
    const join = owner.startJoin(OTHER, "/kin/invite", INVITE_ROUTE);
    assert.isFalse(owner.isCurrent(launch));
    assert.isFalse(owner.signedOut(launch, ARJUN));
    assert.strictEqual(owner.remembered(), ARJUN);
    assert.strictEqual(owner.hostOrigin(), OTHER);
    assert.isNotNull(owner.joined(join.generation));
  });

  it("keeps the old team until a new link works, then clears it", () => {
    const owner = makeKinShellTransitions(ARJUN);
    const spent = owner.startJoin(OTHER, "/kin/invite", INVITE_ROUTE);
    assert.deepStrictEqual(owner.failed(spent.generation), { origin: OTHER, previous: ARJUN });
    assert.strictEqual(owner.remembered(), ARJUN);
    assert.strictEqual(owner.hostOrigin(), ARJUN);
    assert.isNull(owner.joined(spent.generation));

    const working = owner.startJoin(OTHER, "/kin/invite", INVITE_ROUTE);
    owner.committed(working.generation, new URL("/kin/invite", OTHER));
    owner.committed(working.generation, new URL(kinTeamHome(OTHER)));
    assert.isTrue(owner.attempt()?.committed);
    assert.isNull(owner.downloadOrigin());
    assert.deepStrictEqual(owner.joined(working.generation), { origin: OTHER, clear: ARJUN });
    assert.strictEqual(owner.remembered(), OTHER);
  });

  it("resumes downloads when Open chats leaves an unused same-team invite", () => {
    const owner = makeKinShellTransitions(ARJUN);
    owner.begin();
    const link = readKinDesktopLink(`${ARJUN}/kin/invite#org-1.invite-1.s3cret`);
    if (link._tag !== "Link") return assert.fail("expected a join link");
    const invite = new URL(link.url);
    const join = owner.startJoin(link.origin, invite.pathname, INVITE_ROUTE);
    const home = new URL(kinTeamHome(ARJUN));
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
    assert.strictEqual(kinShellDownloadName(owner.downloadOrigin(), ARJUN, file), "Brief.pdf");
    assert.isNull(
      kinShellDownloadName(owner.downloadOrigin(), ARJUN, {
        ...file,
        getURLChain: () => [`${OTHER}/files/1`],
      }),
    );
    owner.forget();
    assert.isNull(kinShellDownloadName(owner.downloadOrigin(), ARJUN, file));
    const again = owner.startJoin(ARJUN, invite.pathname, INVITE_ROUTE);
    owner.committed(again.generation, invite);
    assert.isNull(owner.downloadOrigin());
    owner.joined(again.generation);
    assert.strictEqual(kinShellDownloadName(owner.downloadOrigin(), ARJUN, file), "Brief.pdf");
  });

  it("ignores an answer for a link the person has since left", () => {
    const owner = makeKinShellTransitions(null);
    const first = owner.startJoin(ARJUN, "/pair", "/api/auth/browser-session");
    owner.begin();
    assert.isNull(owner.joined(first.generation));
    assert.isNull(owner.failed(first.generation));
    assert.strictEqual(owner.remembered(), null);
  });

  it("forgets the team when the person signs out, and drops what was pending", () => {
    const owner = makeKinShellTransitions(ARJUN);
    const pending = owner.startJoin(OTHER, "/kin/invite", INVITE_ROUTE);
    assert.strictEqual(owner.forget(), ARJUN);
    assert.strictEqual(owner.remembered(), null);
    assert.strictEqual(owner.hostOrigin(), null);
    assert.isNull(owner.joined(pending.generation));
    assert.strictEqual(makeKinShellTransitions(null).forget(), null);
  });

  it("signs out only the team the launch check asked about", () => {
    const owner = makeKinShellTransitions(ARJUN);
    const launch = owner.begin();
    assert.isTrue(owner.signedOut(launch, ARJUN));
    assert.strictEqual(owner.remembered(), null);
  });
});
