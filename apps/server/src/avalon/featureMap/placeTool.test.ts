import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import {
  findPlaces,
  AvalonPlaceToolkit,
  matchPlaceEntries,
  placeAnswer,
  placeQueryText,
  placeWords,
} from "./placeTool.ts";
import { AVALON_PLACES } from "./places.ts";

describe("avalon_place", () => {
  const settingsGear = "On the phone, Settings is the gear at the top of any tab.";
  const ownerOrCoOwner = "The owner or a co-owner does this.";

  it.each([
    "connect a mailbox",
    "connect my email",
    "connect gmail",
    "connect outlook",
    "connect mail",
  ])("points to personal then company mail (%s)", (about) => {
    const { matches } = findPlaces(about, "owner");
    expect(matches.map(({ id, say, phone }) => [id, say, phone])).toEqual([
      ["own-mailbox", "Settings › Connections › Your own mail", settingsGear],
      ["connection-add", "Settings › Connections › Company mail › Add company mail", settingsGear],
    ]);
  });

  it.each(["owner", "co_owner"] as const)("add a person points %s to Team first", (role) => {
    expect(findPlaces("add a person", role).matches[0]).toMatchObject({
      id: "invite",
      say: "Settings › Team › Add teammate",
      reach: "yes",
      phone: settingsGear,
    });
  });

  it.each(["owner", "co_owner", "lead", "member"] as const)(
    "invite someone points %s to Team, not the recipient's link",
    (role) => {
      const { matches } = findPlaces("invite someone", role);
      const mayInvite = role === "owner" || role === "co_owner";
      expect(matches[0]).toMatchObject({
        id: "invite",
        say: "Settings › Team › Add teammate",
        reach: mayInvite ? "yes" : "owner",
        ...(mayInvite ? {} : { note: ownerOrCoOwner }),
      });
      expect(matches.map(({ id }) => id)).not.toContain("join");
    },
  );

  it.each([
    ["make a new agent", "agent-create", "New › New agent"],
    ["change my name", "profile", "Settings › Profile"],
    [
      "turn on github reviews",
      "github-review-settings",
      "Settings › Connections › GitHub › Repos Avalon Flow watches",
    ],
    ["set the country", "company", "Settings › Company details"],
    ["change the country", "company", "Settings › Company details"],
    [
      "connect stripe",
      "connection-service-add",
      "Settings › Connections › Other services › Add service",
    ],
    ["add bills", "bills-add", "a chat › Attach files"],
    ["where are our invoices", "space-open", "Spaces"],
    ["add a client", "space-open", "Spaces"],
    ["turn a check-in off", "check-ins", "Scheduled › the check-in › Pause"],
    ["pause the afternoon check-in", "check-ins", "Scheduled › the check-in › Pause"],
    ["change the check-in", "check-ins", "Scheduled › the check-in › Edit"],
    ["add a check-in", "check-ins", "Scheduled › Add check-in"],
    ["create a check-in", "check-ins", "Scheduled › Add check-in"],
    ["set the daily limit", "daily-limit", "Settings › Company details › Daily limit"],
  ])("points %s to the actual control", (about, id, say) => {
    const { matches, note } = findPlaces(about, "owner");
    const first = matches[0];
    expect(note).toBe(
      "Candidates from Avalon Flow's map. Use one only when its name is what the person asked for. If none is, say you don't know where that is in Avalon Flow and do not name these.",
    );
    expect(first).toMatchObject({ id, say, reach: "yes" });
    expect(first?.phone).toBe(say.startsWith("Settings") ? settingsGear : undefined);
  });

  it("does not offer Briefs as another place to pause a check-in", () => {
    expect(
      findPlaces("pause the afternoon check-in", "member").matches.map(({ id }) => id),
    ).toEqual(["check-ins"]);
  });

  it("gives the owner the company mailbox entry when the ask is explicitly about the company", () => {
    expect(findPlaces("connect our company mailbox", "owner").matches.map(({ id }) => id)).toEqual([
      "connection-add",
    ]);
  });

  it("names only the owner for an owner-only setting", () => {
    expect(findPlaces("pair my phone", "owner").matches[0]).toMatchObject({
      id: "owner-linked-devices",
      reach: "yes",
    });
    expect(findPlaces("pair my phone", "co_owner").matches.map(({ id }) => id)).not.toContain(
      "owner-linked-devices",
    );
  });

  it("gives a co-owner what the owner level reaches", () => {
    expect(findPlaces("standing rules", "co_owner").matches[0]).toMatchObject({
      id: "standing-rules",
      say: "Settings › Standing rules",
      reach: "yes",
    });
    expect(findPlaces("export my data", "co_owner").matches[0]).toMatchObject({
      id: "company-export",
      reach: "yes",
    });
    expect(findPlaces("export my data", "member").matches[0]).toMatchObject({
      id: "company-export",
      reach: "owner",
      note: "The owner or a co-owner does this.",
    });
  });

  it.each([
    "hand a task back",
    "watched numbers",
    "turn off the Money section",
    "where are our exchange rates?",
  ])("names no screen from before Spaces (%s)", (about) => {
    expect(findPlaces(about, "owner").matches).toEqual([]);
  });

  it("does not speak generic paths as directions", () => {
    expect(findPlaces("where are my chats?", "owner").matches.map(({ say }) => say)).not.toContain(
      "Chats",
    );
    expect(findPlaces("GitHub linked issues", "owner").matches.map(({ say }) => say)).not.toContain(
      "a chat",
    );
  });

  const noPlace = {
    matches: [],
    note: "Avalon Flow's map has no place for that. A Confirm card has its own No; a card that asks someone has its own Dismiss. For anything else, say you don't know where it is in Avalon Flow; don't guess a path.",
  };

  const cardButton = {
    matches: [],
    note: "Avalon Flow's map has no place for that. If it is a button on a card, that card's own buttons do it. Don't guess a path.",
  };

  describe.each(["owner", "member"] as const)("as %s", (role) => {
    const owner = role === "owner";
    const pair = owner
      ? "Settings › Sharing & access"
      : "Settings › Devices & sign-in › Your devices › Link a device";
    const remove = owner ? pair : "Settings › Devices & sign-in › Your devices";
    const devices = owner ? "owner-linked-devices" : "linked-devices";

    it.each([
      ["remove a teammate", "team", "Settings › Team", owner ? "yes" : "owner"],
      ["take someone off the team", "team", "Settings › Team", owner ? "yes" : "owner"],
      ["delete a teammate", "team", "Settings › Team", owner ? "yes" : "owner"],
      ["pair my phone", devices, pair, "yes"],
      ["link my phone", devices, pair, "yes"],
      ["add a device", devices, pair, "yes"],
      ["remove a device", devices, remove, "yes"],
      [
        "export my data",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "download everything",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "back up our data",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "export a copy of all company data",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "copy of all our data",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "copy of our data",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "backup",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "take our data with us",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "leave avalon flow",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "offboard",
        "company-export",
        "Settings › Company details › Download everything",
        owner ? "yes" : "owner",
      ],
      [
        "remove an MCP key",
        "coding-agent-keys",
        "Settings › Devices & sign-in › Coding agent keys",
        "yes",
      ],
      [
        "remove a coding agent key",
        "coding-agent-keys",
        "Settings › Devices & sign-in › Coding agent keys",
        "yes",
      ],
      [
        "remove a teammate's MCP key",
        "teammate-coding-agent-keys",
        "Profile › Coding agent keys",
        owner ? "yes" : "owner",
      ],
      [
        "remove a teammate's coding agent key",
        "teammate-coding-agent-keys",
        "Profile › Coding agent keys",
        owner ? "yes" : "owner",
      ],
    ])("finds the right action and object for %s, with no extra rows", (ask, id, say, reach) => {
      const { matches } = findPlaces(ask, role);
      expect(matches.map(({ id, say, reach }) => [id, say, reach])).toEqual([[id, say, reach]]);
      if (id === "company-export" && !owner)
        expect(matches[0]?.note).toBe("The owner or a co-owner does this.");
      if (id === "owner-linked-devices") expect(matches[0]?.phone).toBeUndefined();
      if (id === "linked-devices")
        expect(matches[0]?.phone).toBe(
          ask === "remove a device"
            ? "On the phone: Settings › This phone › Your devices."
            : "On the phone: Settings › This phone › Your devices › Link a device.",
        );
    });

    it.each([
      "how do I stop avalon emailing me",
      "remove a teammate from the billing list",
      "remove a teammate and export my data",
      "delete the company",
    ])("does not offer an unrelated route for %s", (ask) => {
      expect(findPlaces(ask, role)).toEqual(noPlace);
    });
  });

  it.each(["flurble zazzle", "teleport to mars", "where can I find it?"])(
    "does not guess a path (%s)",
    (about) => {
      expect(findPlaces(about, "owner")).toEqual(noPlace);
    },
  );

  it.each([
    "dismiss a card",
    "Where is Dismiss",
    "Where is Dismiss on the duplicate card?",
    "Cancel the pending email card",
    "Where is the Confirm button?",
    "How do I approve this card?",
  ])("keeps the card-button guidance (%s)", (about) => {
    expect(findPlaces(about, "owner")).toEqual(cardButton);
  });

  // Guard rail (1): compare every YAML phrase and existing test phrasing against main's matcher.
  const LEGACY_SYNONYMS: Readonly<Record<string, string>> = {
    email: "mailbox",
    gmail: "mailbox",
    outlook: "mailbox",
    mail: "mailbox",
    person: "teammate",
    someone: "teammate",
    change: "set",
    make: "add",
    create: "add",
    new: "add",
    delete: "remove",
    pair: "link",
    stripe: "service",
  };
  const LEGACY_ARTICLES = new Set(["a", "an", "the", "my", "our", "your"]);
  const legacyIntentOf = (text: string) => {
    const words = (
      text
        .trim()
        .toLowerCase()
        .replace(/^(?:please\s+|(?:how|where)(?: (?:do|can|should) i| to)?\s+)+/, "")
        .replace(/\bget rid of\b/g, "remove")
        .replace(/\b(?:switch|turn) off\b/g, "pause")
        .replace(/^turn (.+) off[?!.]*$/, "pause $1")
        .replace(/\bcheck-ins?\b/g, "checkin")
        .replace(/['’]s\b/g, "")
        .match(/[\p{L}\p{N}]+/gu) ?? []
    )
      .filter((word) => !LEGACY_ARTICLES.has(word))
      .map((word) => word.replace(/(.{3}[^su])s$/, "$1"))
      .map((word) => (Object.hasOwn(LEGACY_SYNONYMS, word) ? LEGACY_SYNONYMS[word]! : word));
    return words.filter((word, index) => word !== words[index - 1]).join(" ");
  };
  const legacyByIntent = new Map<string, (typeof AVALON_PLACES)[number][]>();
  for (const place of AVALON_PLACES) {
    const synonyms = "synonyms" in place ? place.synonyms : [];
    for (const intent of new Set([place.name, ...synonyms].map(legacyIntentOf))) {
      const existing = legacyByIntent.get(intent);
      if (existing === undefined) legacyByIntent.set(intent, [place]);
      else existing.push(place);
    }
  }
  const LEGACY_GENERIC_PATHS = new Set(["", "Chats", "a chat", "a doc", "a folder", "a file"]);
  const legacyMatchIds = (about: string, role: "owner" | "co_owner" | "lead" | "member") => {
    if (
      /\bdismiss(?:ed|ing)?\b/i.test(about) ||
      (/\b(?:cards?|buttons?)\b/i.test(about) &&
        /\b(?:cancel(?:l?ed|l?ing)?|confirm(?:ed|ing)?|approv(?:e|ed|ing))\b/i.test(about))
    )
      return [];
    const candidates = (legacyByIntent.get(legacyIntentOf(about)) ?? []).filter((place) => {
      const ownerOnly = place.roles[role] === "none";
      const reach = ownerOnly ? place.roles.owner : place.roles[role];
      return (
        (reach === "both" || reach === "web") && !LEGACY_GENERIC_PATHS.has(placeWords(place.web))
      );
    });
    const own = candidates.some((place) => place.roles[role] !== "none");
    return candidates
      .filter((place) => !own || place.roles[role] !== "none")
      .slice(0, 3)
      .map((place) => place.id);
  };

  it("preserves every phrasing that matched on main across the YAML and existing test table", () => {
    const yamlPhrases = AVALON_PLACES.filter(
      ({ name }) => findPlaces(name, "owner").matches.length > 0,
    ).flatMap((place) => [place.name, ...("synonyms" in place ? place.synonyms : [])]);
    const existingPhrases = [
      "connect a mailbox",
      "connect my email",
      "connect gmail",
      "connect outlook",
      "connect mail",
      "add a person",
      "invite someone",
      "make a new agent",
      "change my name",
      "turn on github reviews",
      "set the country",
      "change the country",
      "connect stripe",
      "add bills",
      "turn a check-in off",
      "pause the afternoon check-in",
      "change the check-in",
      "add a check-in",
      "create a check-in",
      "set the daily limit",
      "connect our company mailbox",
      "pair my phone",
      "standing rules",
      "export my data",
      "remove a teammate",
      "take someone off the team",
      "delete a teammate",
      "link my phone",
      "add a device",
      "remove a device",
      "download everything",
      "back up our data",
      "export a copy of all company data",
      "copy of all our data",
      "copy of our data",
      "backup",
      "take our data with us",
      "leave avalon flow",
      "offboard",
      "remove a coding agent key",
      "remove a teammate's coding agent key",
      "pin",
      "pin space",
      "unpin",
      "reorder bar",
      "archive space",
      "restore space",
      "workflows",
      "add an agent",
    ];
    const roles = ["owner", "co_owner", "lead", "member"] as const;
    for (const phrase of new Set([...yamlPhrases, ...existingPhrases])) {
      for (const role of roles) {
        const before = legacyMatchIds(phrase, role);
        const after = findPlaces(phrase, role).matches.map((match) => match.id);
        if (before.length > 0) {
          expect(after, `${role}: ${phrase}`).toEqual(before);
        }
      }
    }
  });

  // Guard rail (2): ties return all equally fitting places rather than guessing one.
  it("returns both places when the words fit two places equally", () => {
    for (const about of ["where do I connect all my mailboxes?", "mailbox connect please"]) {
      expect(findPlaces(about, "owner").matches.map(({ id }) => id)).toEqual([
        "own-mailbox",
        "connection-add",
      ]);
    }
    const tied = matchPlaceEntries("how do I export all our invoices?", [
      { id: "first", name: "Export invoices" },
      { id: "second", name: "Invoice export" },
      { id: "other", name: "Export company data" },
    ]);
    expect(tied.map(({ id }) => id)).toEqual(["first", "second"]);
  });

  // Guard rail (3): unrelated requests return nothing (no closest-match guessing).
  it.each([
    "the weather",
    "delete my account",
    "export to Tally",
    "book a flight",
    "connect Slack",
    "connect QuickBooks",
    "where are our social accounts?",
    "a picture service and its monthly limit",
    "cancel my subscription",
    "change the language",
    "how do I call support",
    "print a report",
    "dark mode on web",
  ])("returns no place for unrelated request (%s)", (about) => {
    expect(findPlaces(about, "owner")).toEqual(noPlace);
    expect(findPlaces(about, "member")).toEqual(noPlace);
  });

  // Guard rail (4): everyday phrasings not in feature-map.yaml now find the right place.
  it.each([
    [
      "export all of our data",
      "company-export",
      "Settings › Company details › Download everything",
    ],
    ["data export please", "company-export", "Settings › Company details › Download everything"],
    [
      "where can I download all of our company's data?",
      "company-export",
      "Settings › Company details › Download everything",
    ],
    [
      "how do I get a copy of all of our data?",
      "company-export",
      "Settings › Company details › Download everything",
    ],
    [
      "please back up all our data",
      "company-export",
      "Settings › Company details › Download everything",
    ],
    ["where are our standing rules?", "standing-rules", "Settings › Standing rules"],
    [
      "where are our billing senders?",
      "billing-senders",
      "Settings › Connections › What agents do with company mail",
    ],
    [
      "where are our mail rules?",
      "mail-rules",
      "Settings › Connections › What agents do with company mail › Mail rules",
    ],
    ["how do I stop all agents?", "stop-switch", "Settings › Agents › All agents"],
    [
      "where is my github username?",
      "github-username",
      "Profile › GitHub username › GitHub username",
    ],
    ["where are company details?", "company", "Settings › Company details"],
    ["how do I delete a doc?", "doc-delete", "Files › View"],
    ["where are a doc's versions?", "doc-history", "Files › a doc › History"],
    ["where is the recovery code?", "recovery-code", "Settings › Devices & sign-in"],
    ["a space restore please", "space-archive", "Spaces › Archived › the Space › Bring it back"],
    ["check-in edit", "check-ins", "Scheduled › the check-in › Edit"],
    [
      "remove my coding agent keys",
      "coding-agent-keys",
      "Settings › Devices & sign-in › Coding agent keys",
    ],
    ["daily limit set", "daily-limit", "Settings › Company details › Daily limit"],
    [
      "turn github reviews on please",
      "github-review-settings",
      "Settings › Connections › GitHub › Repos Avalon Flow watches",
    ],
  ])("finds the right place for everyday phrasing not in the yaml (%s)", (about, id, say) => {
    const yamlPhrases = new Set(
      AVALON_PLACES.flatMap((place) => [
        place.name.toLowerCase(),
        ...("synonyms" in place ? place.synonyms.map((s) => s.toLowerCase()) : []),
      ]),
    );
    expect(yamlPhrases.has(about.toLowerCase())).toBe(false);
    expect(legacyMatchIds(about, "owner")).toEqual([]);
    expect(findPlaces(about, "owner").matches[0]).toMatchObject({ id, say });
  });

  // With no exact match, the tool lists near places and says first that none is exact.
  const firstPlace = (about: string, role: "owner" | "co_owner" | "lead" | "member") => {
    const answer = placeAnswer(about, role);
    if ("matches" in answer) return answer.matches[0]?.id;
    expect(answer.note.startsWith("None of these is an exact match")).toBe(true);
    return answer.near[0]?.id;
  };

  it.each([
    ["my phone keeps buzzing late at night", "phone-notifications"],
    ["how do I stop my phone buzzing with Avalon stuff late at night?", "phone-notifications"],
    ["stop notifications at night, quiet hours", "phone-notifications"],
    ["quiet hours", "phone-notifications"],
    ["put our logo on our invoices", "company"],
    ["where do I change the logo that shows on our invoices?", "company"],
    ["change the logo shown on invoices", "company"],
    ["letterhead", "company"],
  ])("finds the place a problem is worded by (%s)", (about, id) => {
    expect(firstPlace(about, "owner")).toBe(id);
  });

  it.each([
    "the weather",
    "book a flight",
    "teleport to mars",
    "flurble zazzle",
    "how do I call support",
    "print a report",
    "order lunch for the team",
    "what is the capital of France",
    "play some music",
    "file my taxes",
    "buy a domain",
    "delete my account",
    "connect Slack",
    "connect QuickBooks",
    "cancel my subscription",
    "change the language",
    "dark mode on web",
    "how do I stop avalon emailing me",
    "export to Tally",
  ])("an unrelated request finds nothing, or near places it says aren't exact (%s)", (about) => {
    for (const role of ["owner", "co_owner", "lead", "member"] as const) {
      const answer = placeAnswer(about, role);
      if ("matches" in answer) expect(answer).toEqual(noPlace);
      else {
        expect(answer.note.startsWith("None of these is an exact match")).toBe(true);
        expect(answer.near.length).toBeGreaterThan(0);
        expect(answer.near.length).toBeLessThanOrEqual(5);
      }
    }
  });

  it("lists no near place when no word overlaps", () => {
    for (const about of ["flurble zazzle", "teleport to mars", "where can I find it?"])
      expect(placeAnswer(about, "owner")).toEqual(noPlace);
  });

  it("names in a near list only places the person's role opens", () => {
    const opens = (id: string, role: "owner" | "co_owner" | "lead" | "member") => {
      const reach = AVALON_PLACES.find((place) => place.id === id)!.roles[role];
      return reach === "both" || reach === "web";
    };
    // Company details is the owner level's; a member is shown only the Spaces the invoices are in.
    expect(placeAnswer("put our logo on our invoices", "member")).toMatchObject({
      near: [{ id: "space-open" }],
    });
    for (const about of [
      "put our logo on our invoices",
      "stop notifications at night, quiet hours",
      "turn off the Sales agent",
      "connect Slack",
      "delete my account",
      "sign out of my old laptop",
      "how do I stop avalon emailing me",
    ])
      for (const role of ["co_owner", "lead", "member"] as const) {
        const answer = placeAnswer(about, role);
        if ("near" in answer)
          for (const { id } of answer.near)
            expect(opens(id, role), `${role}: ${about}: ${id}`).toBe(true);
      }
  });

  it.each(["Pause one agent", "Turn one agent off", "Retire an agent"])(
    "sends a lead or member to the owner level to manage an agent (%s)",
    (about) => {
      for (const role of ["owner", "co_owner"] as const)
        expect(findPlaces(about, role).matches).toEqual([
          expect.objectContaining({ id: "agent-manage", reach: "yes" }),
        ]);
      for (const role of ["lead", "member"] as const)
        expect(findPlaces(about, role).matches).toEqual([
          expect.objectContaining({ id: "agent-manage", reach: "owner", note: ownerOrCoOwner }),
        ]);
    },
  );

  it("lists managing an agent first near a longer ask to pause one", () => {
    const answer = placeAnswer("pause an agent (Books) until Friday", "owner");
    expect("near" in answer ? answer.near[0]?.id : undefined).toBe("agent-manage");
  });

  it("never lists managing an agent near a lead's or member's ask", () => {
    for (const about of [
      "retire the sales agent",
      "pause the sales agent",
      "turn off the Sales agent",
      "delete an agent",
      "resume an agent",
    ])
      for (const role of ["lead", "member"] as const) {
        const answer = placeAnswer(about, role);
        if ("near" in answer) expect(answer.near.map(({ id }) => id)).not.toContain("agent-manage");
      }
  });

  // An everyday verb or filler word alone makes no near place, nor does one common noun beside a
  // verb that destroys; a place that stops or removes needs its verb and object asked.
  it.each([
    ["how do I stop avalon emailing me", [], []],
    ["remove a teammate from the billing list", ["billing-senders"], []],
    ["remove a teammate and export my data", ["company-export"], []],
    ["change my password", [], []],
    ["delete the company", [], []],
    ["the weather", [], []],
    ["delete my account", [], []],
    ["export to Tally", [], []],
    ["book a flight", [], []],
    ["reset my password", [], []],
    ["connect Slack", [], []],
    ["connect QuickBooks", [], []],
    ["cancel my subscription", [], []],
    ["change the language", [], []],
    ["how do I call support", [], []],
    ["print a report", [], []],
    ["dark mode on web", [], []],
  ] as const)("lists near %s only what shares a telling word", (about, ownerLevel, team) => {
    for (const role of ["owner", "co_owner", "lead", "member"] as const) {
      const answer = placeAnswer(about, role);
      const near = "near" in answer ? answer.near.map(({ id }) => id) : [];
      expect(near, role).toEqual(role === "owner" || role === "co_owner" ? ownerLevel : team);
    }
  });

  it.each([
    ["how do I add a client", "space-open"],
    ["delete a reminder", "scheduled"],
  ])("still lists a near place an ask plainly names (%s)", (about, id) => {
    expect(firstPlace(about, "owner")).toBe(id);
  });

  it("answers an exact match exactly as findPlaces does", () => {
    for (const place of AVALON_PLACES)
      for (const phrase of [place.name, ...("synonyms" in place ? place.synonyms : [])])
        for (const role of ["owner", "co_owner", "lead", "member"] as const) {
          const exact = findPlaces(phrase, role);
          if (exact.matches.length > 0) expect(placeAnswer(phrase, role)).toEqual(exact);
        }
  });

  it("matches everyday data export, password, invite, and quiet-hours wordings per role", () => {
    const roles = ["owner", "co_owner", "lead", "member"] as const;
    const noPasswordSay =
      "Avalon Flow has no passwords. You get back in with a linked device or a recovery code under Settings › Devices & sign-in (teammates without a linked device ask the owner or a co-owner for a new link).";

    for (const role of roles) {
      const ownerLevel = role === "owner" || role === "co_owner";
      const ownerMatch = ownerLevel ? { reach: "yes" } : { reach: "owner", note: ownerOrCoOwner };

      for (const about of [
        "I want a copy of all our data",
        "copy of our data",
        "export our data",
        "export a copy of our data",
        "download our data",
        "download a copy of our data",
        "backup our data",
        "back up our data",
      ]) {
        expect(findPlaces(about, role).matches, `${role}: ${about}`).toEqual([
          expect.objectContaining({
            id: "company-export",
            say: "Settings › Company details › Download everything",
            phone: settingsGear,
            ...ownerMatch,
          }),
        ]);
      }

      for (const about of [
        "where do I change my password",
        "change my password",
        "reset password",
        "reset my password",
        "forgot password",
      ]) {
        expect(findPlaces(about, role).matches, `${role}: ${about}`).toEqual([
          expect.objectContaining({
            id: "recovery-code",
            say: noPasswordSay,
            phone: settingsGear,
            ...ownerMatch,
          }),
        ]);
      }

      for (const about of ["how do I add someone", "add a team member", "invite someone"]) {
        expect(findPlaces(about, role).matches, `${role}: ${about}`).toEqual([
          expect.objectContaining({
            id: "invite",
            say: "Settings › Team › Add teammate",
            phone: settingsGear,
            ...ownerMatch,
          }),
        ]);
      }

      for (const about of [
        "quiet hours",
        "stop notifications at night",
        "stop phone notifications at night",
      ]) {
        expect(findPlaces(about, role).matches, `${role}: ${about}`).toEqual([
          expect.objectContaining({
            id: "phone-notifications",
            say: "Settings › Alerts & check-ins",
            phone: settingsGear,
            reach: "yes",
          }),
        ]);
      }
    }
  });

  it("describes about and accepts query as an unadvertised alias on the avalon_place schema", () => {
    const tool = AvalonPlaceToolkit.tools.avalon_place;
    const advertised = advertisedJsonSchema(tool, { avalon: true });
    expect(advertised.properties).toHaveProperty("about.description");
    expect(
      (advertised.properties as { about: { description: string } }).about.description,
    ).toContain("80 characters");
    expect(tool.description).toContain("before saying something cannot be done here");
    expect(tool.description).toContain("export");
    expect(tool.description).toContain("download");
    expect(tool.description).toContain("backup");
    expect(advertised.properties).not.toHaveProperty("query");
    const decode = Schema.decodeUnknownSync(tool.parametersSchema);
    expect(decode({ about: "export a copy of all company data" })).toEqual({
      about: "export a copy of all company data",
    });
    expect(decode({ query: "export a copy of all company data" })).toEqual({
      query: "export a copy of all company data",
    });
    expect(placeQueryText({ query: "export a copy of all company data" })).toBe(
      "export a copy of all company data",
    );
    expect(placeQueryText({ about: "export a copy of all company data", query: "ignored" })).toBe(
      "export a copy of all company data",
    );
    expect(placeQueryText({})).toBeUndefined();
    expect(placeQueryText({ query: "   " })).toBeUndefined();
  });
});

it("answers who can read a chat and where data goes, and still finds what only sounds like it", () => {
  const note = (about: string) => {
    const said = placeAnswer(about, "member");
    return "matches" in said && said.matches.length === 0 ? said.note : undefined;
  };
  for (const about of [
    "who can read this chat",
    "is what I write private",
    "can owners see my messages",
  ])
    expect(note(about)).toContain("Nobody else can open a person's chat with an agent");
  for (const about of ["where does our data go", "where our data is stored, privacy, backup"])
    expect(note(about)).toContain("sends nobody usage data");
  for (const about of ["download all our data", "Message someone", "Who can message"])
    expect(note(about) ?? "").not.toContain("Nobody else can open");
});
