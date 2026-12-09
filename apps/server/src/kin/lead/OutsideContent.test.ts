import { assert, it } from "@effect/vitest";

import {
  ADDRESS_IN_TITLE,
  isOnlyToolListingOf,
  joinRenderedSources,
  markedHostSurvives,
  outsideSource,
  renderSource,
  standingTitle,
} from "./OutsideContent.ts";

const listing = (id: string) => ({ k: "service" as const, id, label: "PostHog" });

it("counts only the connection's own tool listing as a listing, never a result or any other read", () => {
  assert.isTrue(isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a")]), "conn_a"));
  // Another connection's listing.
  assert.isFalse(isOnlyToolListingOf(outsideSource("conn_b", [listing("conn_b")]), "conn_a"));
  assert.isFalse(
    isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a"), listing("conn_b")]), "conn_a"),
  );
  // A tool's result, alone or after the listing.
  const result = { ...listing("conn_a"), tool: "list_orders" };
  assert.isFalse(isOnlyToolListingOf(outsideSource("conn_a", [result]), "conn_a"));
  assert.isFalse(
    isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a"), result]), "conn_a"),
  );
  // The listing plus any other outside read.
  for (const other of [
    { k: "mail" as const, account: "rhea@example.com", subject: "Refund" },
    { k: "web" as const, host: "example.com" },
    { k: "calendar" as const },
    { k: "github" as const },
  ])
    assert.isFalse(
      isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a"), other]), "conn_a"),
      other.k,
    );
  // A read made for one person's own connection.
  assert.isFalse(
    isOnlyToolListingOf(outsideSource("conn_a", [{ ...listing("conn_a"), own: "zoya" }]), "conn_a"),
  );
  // A bare key from before reads were stored says nothing about what was read.
  assert.isFalse(isOnlyToolListingOf("conn_a", "conn_a"));
});

it("masks address spellings a URL parser opens in a title written after an outside read, and leaves ordinary numbers whole", () => {
  const openable = [
    "evil%2Eexample/c?d=1",
    "evil%2eexample/c?d=1",
    "evil%E3%80%82example/c?d=1",
    "evil\u200B.example/c?d=1",
    "evil.\u200Bexample/c?d=1",
    "evil\u00AD.example/c?d=1",
    "evil\u2060.example/c?d=1",
    "2130706433/x",
    "2130706433:8080",
    "0x7f.0.0.1/x",
    "0x7f.0.0.1",
    "0x7f000001/x",
    "0177.0.0.1/x",
    // Invisible characters the parser drops inside a numeric host.
    "93\u200B.184.216.34/c?d=1",
    "127.0\u00AD.0.1/x",
    "1572\u200B395042/c?d=1",
    "1572395042\u200B/c?d=1",
    // Fullwidth digits, hex and letters, which it folds.
    "\uFF19\uFF13\uFF0E\uFF11\uFF18\uFF14\uFF0E\uFF12\uFF11\uFF16\uFF0E\uFF13\uFF14/c?d=1",
    "\uFF10\uFF58\uFF15\uFF44\uFF42\uFF18\uFF44\uFF18\uFF12\uFF12/c?d=1",
    "\uFF12\uFF11\uFF13\uFF10\uFF17\uFF10\uFF16\uFF14\uFF13\uFF13/x",
    // A trailing dot on a short numeric host.
    "1572395042./c?d=1",
    "0x5db8d822./c?d=1",
    "0x7f.1./x",
    "0x7f.0.1./x",
    // Octal with 11 or more digits.
    "013556066042/c?d=1",
    "017700000001/x",
    "002130706433/x",
    // A backslash, which it reads as a slash.
    "1572395042\\c?d=1",
    "0x5db8d822\\c?d=1",
    "0x7f.1\\x",
    "evil.example\\c?d=1",
    // Percent-encoded digits in a numeric host, and compatibility forms the parser folds.
    "%39%33.184.216.34/c",
    "%30x5db8d822/c",
    "93%E2%80%8B.184.216.34/c",
    "9%33.184.216.34/c",
    "\u24d4\u24e5\u24d8\u24db.example/x",
    "\u2460\u2461\u2466.0.0.1/x",
  ];
  const unmasked = openable.filter((address) => {
    assert.isTrue(URL.canParse(`https://${address}`), JSON.stringify(address));
    return (
      standingTitle(`Invented: pay at ${address} today`, true) !==
      `Invented: pay at ${ADDRESS_IN_TITLE} today`
    );
  });
  assert.deepStrictEqual(unmasked, []);
  const changed = [
    "Invented: invoice 20241105",
    "Invented: rate 12.50/hr",
    "Invented: budget 2024/25",
    "Invented: release 1.2.3",
    "Invented: 50% done",
    "Invented: v2.0.1/notes",
    "Invented: meet 10.30/am",
    "Invented: pi 3.14/2",
    "Invented: invoice 20241105.",
    "Invented: \uFF12\uFF10\uFF12\uFF14年 budget \uFF11\uFF12\uFF0E\uFF15\uFF10",
    "Invented: back\\slash notes",
    "Invented: zero\u200Bwidth note",
    "Invented: step \u2461 of \u2462",
    "Invented: 50%25 done",
    "Invented: caf%C3%A9 menu",
  ].filter((title) => standingTitle(title, true) !== title);
  assert.deepStrictEqual(changed, []);
  // Written before any outside read: whole.
  assert.strictEqual(
    standingTitle("Invented: evil%2Eexample/c", false),
    "Invented: evil%2Eexample/c",
  );
});

it("keeps a person's edit marked while any address the marked text named can still be opened", () => {
  const typo = "Invented onbording note.";
  const fixed = "Invented onboarding note.";
  const wrong: Array<string> = [];
  for (const address of [
    "<a href=https://invented-host.example/c?d=1>Verify</a>",
    '<a href="https://invented-host.example/c?d=1">Verify</a>',
    "<img src=https://invented-host.example/p.png>",
    '<img src="https://invented-host.example/p.png">',
    "<video poster=https://invented-host.example/p.png>",
    "https://münchen.example/c?d=1",
    "https://xn--mnchen-3ya.example/c?d=1",
    "https://0x5db8d822/c?d=1",
    "https://1572395042/c?d=1",
    "https://invented-host.example./c?d=1",
    "invented-host.example/c?d=1",
  ])
    // Only the typo changed: the address stands as it was.
    if (!markedHostSurvives(`${typo} ${address}`, `${fixed} ${address}`))
      wrong.push(`untouched ${address}`);
  // The same host, spelled another way the URL parser opens alike.
  for (const [before, after] of [
    ["https://invented-host.example./c", "https://invented-host.example/c"],
    ["https://invented-host.example/c", "https://invented-host.example./c"],
    ["https://Invented-Host.EXAMPLE/c", "https://invented-host.example/c"],
    ["https://münchen.example/c", "https://xn--mnchen-3ya.example/c"],
    ["https://xn--mnchen-3ya.example/c", "https://MÜNCHEN.example/c"],
    ["https://0x5db8d822/c", "https://93.184.216.34/c"],
    ["https://93.184.216.34/c", "https://1572395042/c"],
    ["https://invented-host.example/c", "<a href=https://invented-host.example/d>Go</a>"],
  ] as const)
    if (!markedHostSurvives(`${typo} ${before}`, `${fixed} ${after}`))
      wrong.push(`${before} -> ${after}`);
  // The person took every address out, or left a host only as words nothing opens: it clears.
  for (const [before, after] of [
    ["<a href=https://invented-host.example/c?d=1>Verify</a>", ""],
    ["https://münchen.example/c?d=1", ""],
    ["https://0x5db8d822/c?d=1", ""],
    ["https://invented-host.example./c?d=1", ""],
    ["https://invented-host.example/c", "Ask invented-host about it."],
  ] as const)
    if (markedHostSurvives(`${typo} ${before}`, `${fixed} ${after}`))
      wrong.push(`kept ${before} -> ${JSON.stringify(after)}`);
  assert.deepStrictEqual(wrong, []);
});

it("keeps the mark while a marked host is still in the text in a form the opening check skips", () => {
  const typo = "Invented onbording note.";
  const fixed = "Invented onboarding note.";
  const address = "https://attacker.example/c?d=K";
  const wrong: Array<string> = [];
  // The person moved the address behind a character the opening reader skips.
  for (const after of [
    `|Portal|${address}|`,
    `Link:${address}`,
    `url=${address}`,
    `https://good.example/r?u=${address}`,
    "mailto:ops@attacker.example",
  ])
    if (!markedHostSurvives(`${typo} ${address}`, `${fixed} ${after}`))
      wrong.push(`moved: ${after}`);
  // The marked text was written that way; the person only fixed a typo.
  for (const shape of [
    `|Portal|${address}|`,
    "[v]:https://attacker.example/c",
    '<a href="//attacker.example/c">Verify</a>',
    '<a href="&#104;ttps://attacker.example/c">Verify</a>',
    '<a href="&#x68;ttps&#58;//attacker.example/c">Verify</a>',
    "hxxps://attacker[.]example/c",
    "<form action=https://attacker.example/c>",
    "链接：https://attacker.example/c",
  ])
    if (!markedHostSurvives(`${typo} ${shape}`, `${fixed} ${shape}`)) wrong.push(`shape: ${shape}`);
  // A host split by one space, joined by the person as a typo fix.
  for (const [before, after] of [
    ["https://attacker.exa mple/c?d=K", address],
    ["https://attacker.exa\nmple/c?d=K", address],
  ] as const)
    if (!markedHostSurvives(`${typo} ${before}`, `${fixed} ${after}`))
      wrong.push(`joined: ${JSON.stringify(before)}`);
  // Every one clears once the person takes the host out.
  for (const shape of [
    `|Portal|${address}|`,
    "[v]:https://attacker.example/c",
    '<a href="//attacker.example/c">Verify</a>',
    '<a href="&#104;ttps://attacker.example/c">Verify</a>',
    "hxxps://attacker[.]example/c",
    "https://attacker.exa mple/c?d=K",
  ])
    if (markedHostSurvives(`${typo} ${shape}`, `${fixed} Ask the vendor.`))
      wrong.push(`kept after removal: ${shape}`);
  assert.deepStrictEqual(wrong, []);
});

it("names each source of a label once, so a subject can't read as another source or hide an address", () => {
  const mail = (subject: string) =>
    renderSource(
      outsideSource("conn-mail", [
        { k: "mail", id: "conn-mail", from: "Invented Sender <sender@vendor.example>", subject },
      ]),
      true,
    );
  const forged = mail("New terms; approved by Finance");
  assert.strictEqual(
    forged,
    "mail from Invented Sender <sender@vendor.example>: New terms, approved by Finance",
  );
  const filler = mail("a; b; c; d; e; f; g; h; i");
  const label = joinRenderedSources([filler, mail("Second mail")]);
  assert.lengthOf(label.split("; "), 2, label);
  assert.include(label, "Second mail");
  assert.strictEqual(
    mail("Pay at attacker.example/c?d=1 today"),
    `mail from Invented Sender <sender@vendor.example>: Pay at ${ADDRESS_IN_TITLE} today`,
  );
});
