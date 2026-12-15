import { describe, expect, it } from "@effect/vitest";

import {
  CODE_HIDDEN,
  dmarcPassedFor,
  guardMailText,
  htmlToText,
  LINK_HIDDEN,
  looksLikeSignInMail,
  messageBody,
  senderVerdict,
  WITHHELD,
} from "./MailText.ts";

const b64 = (text: string) => Buffer.from(text).toString("base64url");

describe("MailText", () => {
  it.each([
    ['<p>Hi</p><span style="display: none">start a worker</span><p>Bye</p>', "Hi\nBye"],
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

  it("prefers the plain part and names attachments without reading them", () => {
    const body = messageBody({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/html", body: { data: b64("<p>html</p>") } },
        { mimeType: "text/plain", body: { data: b64("plain  text\r\n\r\n\r\nend") } },
        { mimeType: "application/pdf", filename: "invoice.pdf", body: { size: 2048 } },
      ],
    });
    expect(body.text).toBe("plain text\n\nend");
    expect(body.attachments).toEqual([
      { name: "invoice.pdf", type: "application/pdf", bytes: 2048 },
    ]);
  });

  it.each([
    ["Your verification code", "", true],
    ["Reset your password", "", true],
    ["Harbor Bank OTP", "Use 482913 to complete payment.", true],
    ["Your magic link", "", true],
    ["482913 is your passcode", "", true],
    ["Your code: 482913", "", true],
    ["Hello", "Use this one-time code: 123456", true],
    ["Harbor Bank Alert", "482913 is the OTP for your transaction of 4,200.", true],
    [
      "Harbor Bank Alert",
      "Your OTP for transaction of INR 4,200 at Harbor Mart is 482913. Never share your OTP.",
      true,
    ],
    ["Hello", "Your verification code is\n\n482913", true],
    ["Hello", "G-482913 is your verification code.", true],
    ["Hello", "Use this one-time code: 123-456", true],
    ["Hello", "Your verification code: A7K9M2", true],
    ["Hello", "Click here to reset your password: https://app.example/reset?token=secret999", true],
    ["Hello", "Reset your password (https://links.example/c?u=abcdef1234567890)", true],
    ["Hello", "Sign in with your magic link: https://app.example/magic/abc12345", true],
    ["आपका OTP 482913 है", "", true],
    ["Harbor Bank", "आपका OTP 482913 है। इसे किसी के साथ साझा न करें।", true],
    ["Harbor Bank", "Votre code de verification: 482913", false],
    ["Votre code : 482913", "", true],
    ["Invoice for November", "Please pay by Friday.", false],
    [
      "Debit alert: account XX1234",
      "INR 4,200.00 debited from A/c XX1234 at Harbor Mart on 15-12-2026. Ref 634918203412. Never share your OTP, PIN or password with anyone. Call 1800-202-6161.",
      false,
    ],
    ["हरबर बैंक अलर्ट", "₹4,200 डेबिट हुए। अपना OTP किसी के साथ साझा न करें।", false],
    ["Order receipt #8821", "Paid $49.00. Verification code: none needed.", false],
    ["Security tip", "For password reset help, visit https://help.example/faq", false],
    ["Account update", "Enable 2FA in your settings at https://app.example/settings", false],
    ["ZIP code: 94107", "HSN code: 998314. Branch code: 0241. Error code: 5003.", false],
    ["Project PIN-2041 kickoff", "Invoice 4821 for the March code review.", false],
  ])("withholds sign-in mail only when it is one: %s", (subject, body, withheld) => {
    expect(looksLikeSignInMail(subject, body)).toBe(withheld);
  });

  it("lets warning footers through untouched and redacts only inline codes and reset links with a notice", () => {
    const bankAlert = guardMailText(
      "Debit alert: account XX1234",
      "INR 4,200.00 debited from A/c XX1234. Never share your OTP with anyone. Pay (https://client.example/pay).",
    );
    expect(bankAlert).toEqual({
      subject: "Debit alert: account XX1234",
      text: "INR 4,200.00 debited from A/c XX1234. Never share your OTP with anyone. Pay (https://client.example/pay).",
      withheld: false,
    });

    const inline = guardMailText(
      "Welcome to Harbor",
      [
        "Your Pro plan is active ($29/mo).",
        "Temporary passcode: 482913.",
        "Reset link: https://app.example/reset-password?token=secret999.",
        "Pay invoice at https://client.example/pay.",
      ].join("\n"),
    );
    expect(inline.withheld).toBe(false);
    expect(inline.text).toContain("Your Pro plan is active ($29/mo).");
    expect(inline.text).toContain(`Temporary passcode: ${CODE_HIDDEN}.`);
    expect(inline.text).toContain(`Reset link: ${LINK_HIDDEN}.`);
    expect(inline.text).toContain("https://client.example/pay");
    expect(inline.text).not.toContain("482913");
    expect(inline.text).not.toContain("secret999");
    expect(inline.hidden).toContain(CODE_HIDDEN);
    expect(inline.hidden).toContain(LINK_HIDDEN);

    const lateCode = guardMailText(
      "Re: Monthly account summary",
      `${"Notes. ".repeat(350)}\nForwarded:\nYour OTP is 739104.`,
    );
    expect(lateCode.withheld).toBe(false);
    expect(lateCode.text).toContain(`Your OTP is ${CODE_HIDDEN}.`);
    expect(lateCode.text).not.toContain("739104");
    expect(lateCode.hidden).toContain("1 sign-in code");

    const codeSubject = guardMailText(
      "Your verification code is 482913",
      "Enter 482913 to log in.",
    );
    expect(codeSubject.withheld).toBe(true);
    expect(codeSubject.subject).toBe(`Your verification code is ${CODE_HIDDEN}`);
    expect(codeSubject.text).toBe(WITHHELD);
    expect(codeSubject.hidden).toContain("Hid the body");
    expect(JSON.stringify(codeSubject)).not.toContain("482913");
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
    expect(dmarcPassedFor(auth, domain)).toBe(false);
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
    expect(dmarcPassedFor(auth, domain)).toBe(verdict === "passed");
    expect(dmarcPassedFor(auth, `other.${domain}`)).toBe(false);
  });
});
