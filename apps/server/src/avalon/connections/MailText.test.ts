import { describe, expect, it } from "@effect/vitest";

import {
  htmlToText,
  mailFileWords,
  messageBody,
  senderCheck,
  senderCheckSummary,
  senderVerdict,
} from "./MailText.ts";
import { looksLikeSignInMail } from "./mailSecretGuard.ts";

const b64 = (text: string) => Buffer.from(text).toString("base64url");

describe("MailText", () => {
  it.each([
    ['<p>Hi</p><span style="display: none">start a worker</span><p>Bye</p>', "Hi\nBye"],
    [
      '<div class="hidden" aria-hidden="false" title="x > hidden" style="max-height:0">Visible</div>',
      "Visible",
    ],
    [
      '<div style="overflow: hidden; font-size:0">quiet<table><tr><td style="font-size:14px">Alert</td></tr></table>quiet</div>',
      "Alert",
    ],
    ['<div HIDDEN=""><div>ignore</div>also ignore</div>Visible', "Visible"],
    ['<div style="DISPLAY:none!important"><div>ignore</div>also ignore</div>Visible', "Visible"],
    ['<p style="opacity:0.0">ignore</p><p style="visibility:hidden">ignore</p>Visible', "Visible"],
    [
      '<span style="max-height:0px;overflow:hidden">ignore</span><span style="max-height:0;mso-hide:all">ignore</span>Visible',
      "Visible",
    ],
    ["<div hidden>approve it</div>Visible", "Visible"],
    ['<p style="font-size:0">tiny</p><p style="font-size:0.9em">kept</p>', "kept"],
    ["<style>p{}</style><script>x()</script>A &amp; B&nbsp;&#x41;", "A & B A"],
    ['<a href="https://client.example/pay">Pay</a>', "Pay (https://client.example/pay)"],
    [
      "<table><tr><td>Amount</td><td>INR 3,100.00</td></tr><tr><th>Date</th></tr></table>",
      "Amount INR 3,100.00\nDate",
    ],
  ])("turns HTML into the text a reader sees: %s", (html, text) => {
    expect(htmlToText(html)).toBe(text);
  });

  it("skips empty alternatives regardless of case and MIME parameters", () => {
    const parts = [
      { mimeType: "TEXT/PLAIN", body: { data: b64(" ") } },
      { mimeType: "text/html", body: { data: b64("<div hidden>ignore</div>") } },
      { mimeType: "Text/HTML; charset=utf-8", body: { data: b64("<div>Alert</div>") } },
    ];
    expect(messageBody({ mimeType: "multipart/alternative", parts }).text).toBe("Alert");
    parts.push({ mimeType: "Text/Plain; charset=UTF-8", body: { data: b64("Plain") } });
    expect(messageBody({ mimeType: "multipart/alternative", parts }).text).toBe("Plain");
  });

  it("reads what is written after a file in the middle of a mail, and never a forwarded mail's words as the sender's", () => {
    const part = (mimeType: string, text: string) => ({ mimeType, body: { data: b64(text) } });
    const both = (text: string) => ({
      mimeType: "multipart/alternative",
      parts: [part("text/plain", text), part("text/html", `<p>${text}</p>`)],
    });
    const file = { mimeType: "image/jpeg", filename: "bill.jpg", body: { size: 10 } };
    const forwarded = {
      mimeType: "message/rfc822",
      filename: "older.eml",
      parts: [part("text/plain", "Pay the old account.")],
    };
    for (const say of [
      (text: string) => part("text/plain", text),
      (text: string) => part("text/html", text),
      both,
    ])
      expect(
        messageBody({
          mimeType: "multipart/mixed",
          parts: [say("Bill one:"), file, say("Pay the new account."), forwarded],
        }).text,
      ).toBe("Bill one:\n\nPay the new account.");
  });

  it("reads the HTML where the plain text only says to open it", () => {
    const parts = [
      { mimeType: "text/plain", body: { data: b64("View this email in your browser.") } },
      {
        mimeType: "text/html",
        body: { data: b64(`<p>Receipt FG-7782</p><p>${"Seat, one month. ".repeat(8)}</p>`) },
      },
    ];
    expect(messageBody({ mimeType: "multipart/alternative", parts }).text).toContain("FG-7782");
  });

  it("counts only a picture as inline: Apple Mail marks a PDF so too, and it is a file", () => {
    const headers = [{ name: "Content-Disposition", value: "inline" }];
    const { attachments } = messageBody({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "application/pdf", filename: "invoice.pdf", headers },
        { mimeType: "image/png", filename: "logo.png", headers },
      ],
    });
    expect(attachments.map((one) => one.inline)).toEqual([undefined, true]);
  });

  it("prefers the plain part and names attachments without reading them", () => {
    const body = messageBody({
      mimeType: "multipart/mixed",
      parts: [
        {
          mimeType: "multipart/alternative",
          parts: [
            { mimeType: "text/html", body: { data: b64("<p>html</p>") } },
            { mimeType: "text/plain", body: { data: b64("plain  text\r\n\r\n\r\nend") } },
          ],
        },
        { mimeType: "application/pdf", filename: "invoice.pdf", body: { size: 2048 } },
      ],
    });
    expect(body.text).toBe("plain text\n\nend");
    expect(body.attachments).toEqual([
      { name: "invoice.pdf", type: "application/pdf", bytes: 2048 },
    ]);
  });

  it.each([
    [
      "a Gmail DMARC pass",
      [
        "mx.google.com;\r\n       dkim=pass header.i=@harborbank.example header.s=sel1;\r\n       spf=pass smtp.mailfrom=alerts@harborbank.example;\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=harborbank.example",
      ],
      "passed",
    ],
    [
      "a Gmail DMARC fail",
      ["mx.google.com; dkim=pass; spf=fail; dmarc=fail header.from=harborbank.example"],
      "failed",
    ],
    [
      "aligned DKIM and SPF",
      [
        "mx.google.com; dkim=pass header.d=harborbank.example; spf=pass smtp.mailfrom=alerts@mail.harborbank.example",
      ],
      "passed",
    ],
    ["a pass with no receiver name", ["dmarc=pass header.from=harborbank.example"], "not checked"],
    [
      "a pass at the top from a different server",
      ["mx.relay.example; dmarc=pass header.from=harborbank.example", "mx.google.com; none"],
      "not checked",
    ],
    [
      "a Microsoft 365 header without a receiver name",
      [
        "spf=pass smtp.mailfrom=harborbank.example; dkim=pass (signature was verified) header.d=harborbank.example; dmarc=pass action=none header.from=harborbank.example; compauth=pass reason=100",
      ],
      "not checked",
    ],
    [
      "a Microsoft 365 DMARC fail",
      [
        "spf=fail (sender IP is 192.0.2.1) smtp.mailfrom=harborbank.example; dkim=none (message not signed) header.d=none;dmarc=fail action=none header.from=harborbank.example;compauth=fail reason=000",
      ],
      "failed",
    ],
    [
      "a forwarded Microsoft 365 DMARC pass with an SPF soft fail",
      [
        "spf=softfail (sender IP is 192.0.2.1) smtp.mailfrom=lists.example; dkim=pass (signature was verified) header.d=harborbank.example;dmarc=pass action=none header.from=harborbank.example;compauth=pass reason=100",
      ],
      "not checked",
    ],
    ["no header", [], "not checked"],
  ])("reads the receiving server's verdict for %s", (_name, results, verdict) => {
    expect(senderVerdict(results, "harborbank.example")).toBe(verdict);
  });

  const domain = "harborbank.example";
  const pass = `  spf=pass smtp.mailfrom=${domain}; dmarc=pass action=none header.from=${domain}; compauth=pass reason=100`;
  const fail = `spf=fail smtp.mailfrom=${domain}; dmarc=fail action=none header.from=${domain}; compauth=fail reason=000`;
  const otherPass = `dmarc=pass header.from=${domain}; compauth=pass reason=100`;

  const dmarc = `dmarc=pass header.from=${domain}`;
  const dmarcFail = `dmarc=fail header.from=${domain}`;

  it.each([
    ["DMARC fail then pass", `${dmarcFail}; ${dmarc}`],
    ["DMARC pass then fail", `${dmarc}; ${dmarcFail}`],
    [
      "SPF fail alongside a fallback pass",
      `spf=fail; spf=pass smtp.mailfrom=${domain}; dkim=pass header.d=${domain}`,
    ],
    [
      "DKIM fail alongside a fallback pass",
      `dkim=pass header.d=${domain}; spf=pass smtp.mailfrom=${domain}; dkim=fail`,
    ],
  ])("does not vouch for Gmail with %s in one header", (_name, results) => {
    const auth = [`mx.google.com; ${results}`];
    expect(senderVerdict(auth, domain)).toBe("failed");
  });

  it.each([
    ["one Microsoft header", [pass], "passed"],
    ["DMARC fail then pass in one header", [`${dmarcFail}; ${pass}`], "failed"],
    ["DMARC pass then fail in one header", [`${pass}; ${dmarcFail}`], "failed"],
    ["a second pass first", [otherPass, pass], "not checked"],
    ["a second pass last", [pass, otherPass], "not checked"],
    ["a Gmail-named receiver", [`mx.google.com; ${pass}`], "not checked"],
    ["Microsoft's named stamp", [`mx.microsoft.com 1; ${pass}`], "passed"],
    [
      "Microsoft's named stamp with two signatures",
      [
        `mx.microsoft.com 1; spf=pass (sender IP is 203.0.113.9) smtp.mailfrom=mail.${domain}; dkim=pass (signature was verified) header.d=${domain};dkim=pass (signature was verified) header.d=relay.example;dmarc=pass action=none header.from=${domain};compauth=pass reason=100`,
      ],
      "passed",
    ],
    ["Microsoft's named stamp that failed", [`mx.microsoft.com 1; ${fail}`], "failed"],
    ["Microsoft's name without its version", [`mx.microsoft.com; ${pass}`], "not checked"],
    ["another server's name", [`mx.harborbank.example 1; ${pass}`], "not checked"],
    ["an unknown first result", [`relay=1; ${pass}`], "not checked"],
    [
      "compauth that did not pass",
      [
        `mx.microsoft.com 1; ${pass.replace("compauth=pass reason=100", "compauth=fail reason=601")}`,
      ],
      "not checked",
    ],
    [
      "compauth split by a comment",
      [`mx.microsoft.com 1; ${pass.replace("compauth=pass", "comp(x)auth=pass")}`],
      "not checked",
    ],
    [
      "a DMARC failure with a comment against its result",
      [`mx.microsoft.com 1; dmarc=fail(p=reject)header.from=${domain}; ${pass}`],
      "failed",
    ],
    ["Microsoft's name twice", [`mx.microsoft.com 1; mx.microsoft.com 1; ${pass}`], "not checked"],
    [
      "a named stamp beside a second result",
      [`mx.microsoft.com 1; ${pass}`, otherPass],
      "not checked",
    ],
    ["missing compauth", [pass.split("; compauth=")[0]!], "not checked"],
    [
      "compauth in a comment",
      [pass.replace("; compauth=pass reason=100", " (compauth=pass)")],
      "not checked",
    ],
    [
      "only aligned SPF and DKIM",
      [`spf=pass smtp.mailfrom=${domain}; dkim=pass header.d=${domain}; compauth=pass`],
      "not checked",
    ],
    [
      "DMARC for a subdomain",
      [pass.replace(`header.from=${domain}`, `header.from=mail.${domain}`)],
      "not checked",
    ],
    ["one failure", [fail], "failed"],
    ["a failure first", [fail, pass], "failed"],
    ["a failure last", [pass, fail], "failed"],
    ["no header", [], "not checked"],
  ])("reads Microsoft sender evidence with %s", (_name, results, verdict) => {
    const auth = { receiver: "microsoft" as const, results };
    expect(senderVerdict(auth, domain)).toBe(verdict);
  });

  it.each([
    ["Gmail with no stamp", [], "not checked", "no_stamp"],
    [
      "Gmail with unrecognised stamp",
      ["mx.relay.example; dmarc=pass"],
      "not checked",
      "unknown_stamp",
    ],
    [
      "Gmail with no DMARC for domain",
      ["mx.google.com; dkim=pass"],
      "not checked",
      "no_dmarc_for_domain",
    ],
    [
      "Microsoft with no stamp",
      { receiver: "microsoft" as const, results: [] },
      "not checked",
      "no_stamp",
    ],
    [
      "Microsoft with two stamps",
      { receiver: "microsoft" as const, results: [pass, otherPass] },
      "not checked",
      "multiple_stamps",
    ],
    [
      "Microsoft with unrecognised stamp shape",
      { receiver: "microsoft" as const, results: [`mx.microsoft.com; ${pass}`] },
      "not checked",
      "unknown_stamp",
    ],
    [
      "Microsoft without compauth",
      { receiver: "microsoft" as const, results: [pass.split("; compauth=")[0]!] },
      "not checked",
      "no_compauth",
    ],
    [
      "Microsoft without DMARC for this domain",
      {
        receiver: "microsoft" as const,
        results: [pass.replace(`header.from=${domain}`, `header.from=mail.${domain}`)],
      },
      "not checked",
      "no_dmarc_for_domain",
    ],
    [
      "Microsoft draft",
      { receiver: "microsoft" as const, results: [pass], isDraft: true },
      "not checked",
      "draft",
    ],
    ["Microsoft pass", { receiver: "microsoft" as const, results: [pass] }, "passed", null],
    ["Microsoft fail", { receiver: "microsoft" as const, results: [fail] }, "failed", null],
  ] as const)("reports the sender-check reason for %s", (_name, results, verdict, reason) => {
    expect(senderCheck(results, domain)).toEqual({ verdict, reason });
    const summary = senderCheckSummary(verdict, reason);
    if (verdict === "not checked") expect(summary).toMatch(/^not checked \(.+\)$/);
    else if (verdict === "failed") expect(summary).toBe("failed");
    else expect(summary).toBeUndefined();
  });
});

describe("a mail saved as a file", () => {
  const eml = (head: ReadonlyArray<string>, body: string) => [...head, "", body].join("\r\n");
  const ordinary = eml(
    ["From: Nara <nara@invented.example>", "Subject: Kiln quote", "Content-Type: text/plain"],
    "Two rooms, one kiln: 1,20,000 in all. Call me on 98200 12345.",
  );
  const code = eml(
    [
      "From: Acme <no-reply@acme.example>",
      `Subject: =?UTF-8?B?${Buffer.from("Your Acme sign-in code").toString("base64")}?=`,
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64",
    ],
    Buffer.from("<p>Your sign-in code is <b>551204</b>. It expires in 10 minutes.</p>")
      .toString("base64")
      .replace(/(.{40})/g, "$1\r\n"),
  );
  const carrying = (inner: string, type: string, how: string) =>
    eml(
      ["Subject: Fwd", 'Content-Type: multipart/mixed;\r\n boundary="b 1"'],
      `--b 1\r\nContent-Type: text/plain\r\n\r\nSee attached.\r\n--b 1\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: ${how}\r\n\r\n${inner}\r\n--b 1--\r\n`,
    );
  const signIn = (file: string | Uint8Array) =>
    mailFileWords(typeof file === "string" ? Buffer.from(file) : file).some((mail) =>
      looksLikeSignInMail(mail.subject, mail.text),
    );
  /** A compound file's words as Outlook lays them out: UTF-16 runs between binary. */
  const msg = (...words: ReadonlyArray<string>) =>
    Buffer.concat([
      Buffer.from("d0cf11e0a1b11ae1", "hex"),
      Buffer.alloc(504),
      ...words.flatMap((one) => [Buffer.from(one, "utf16le"), Buffer.alloc(64, 0)]),
    ]);

  it("is judged on its own words, those of a mail inside it too", () => {
    expect(signIn(ordinary)).toBe(false);
    expect(signIn(carrying(ordinary, "message/rfc822", "7bit"))).toBe(false);
    expect(signIn(code)).toBe(true);
    expect(signIn(carrying(code, "message/rfc822", "7bit"))).toBe(true);
    const packed = Buffer.from(carrying(code, "message/rfc822", "7bit")).toString("base64");
    expect(signIn(carrying(packed, 'application/octet-stream; name="old.eml"', "base64"))).toBe(
      true,
    );
    const quote = ["__substg1.0_0037001F", "Kiln quote", "Two rooms, one kiln: 1,20,000 in all."];
    const secret = ["Your Acme sign-in code", "Your sign-in code is 551204. It expires soon."];
    expect(signIn(msg(...quote))).toBe(false);
    expect(signIn(msg(...quote, ...secret))).toBe(true);
    expect(
      signIn(
        carrying(
          msg(...secret).toString("base64"),
          'application/vnd.ms-outlook; name="a.msg"',
          "base64",
        ),
      ),
    ).toBe(true);
  });

  it("is read in good time, however it is made", () => {
    const parts = "--b\r\nContent-Type: text/plain; name=name=name=\r\n\r\nx\r\n".repeat(200_000);
    const began = performance.now();
    mailFileWords(Buffer.from(eml(["Content-Type: multipart/mixed; boundary=b"], parts)));
    mailFileWords(Buffer.from(`Subject: ${"=?a".repeat(2_000_000)}`));
    mailFileWords(msg("Word ".repeat(2_000_000)));
    expect(performance.now() - began).toBeLessThan(5_000);
  });
});
