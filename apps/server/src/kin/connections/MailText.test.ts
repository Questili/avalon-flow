import { describe, expect, it } from "@effect/vitest";

import {
  CODE_HIDDEN,
  dmarcPassedFor,
  guardMailText,
  htmlToText,
  LINK_HIDDEN,
  looksLikeSignInMail,
  messageBody,
  senderCheck,
  senderCheckSummary,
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
    ["Your code:\u00A0482913", "", true],
    ["482913\u00A0is your code", "", true],
    ["Votre code\u202F: 482913", "", true],
    ["Your PIN:\u00A04829", "", true],
    ["Hello", "Use this one-time code: 123456", true],
    ["Harbor Bank Alert", "482913 is the OTP for your transaction of 4,200.", true],
    [
      "Harbor Bank Alert",
      "Your OTP for transaction of INR 4,200 at Harbor Mart is 482913. Never share your OTP.",
      true,
    ],
    ["Hello", "Your verification code is\n\n482913", true],
    ["Hello", "482913\n\nUse the verification code above to sign in.", true],
    ["Hello", "Here's your verification code. It expires in 10 minutes.\n482913", true],
    [
      "Hello",
      htmlToText(
        "<p>Your verification code</p><table><tr><td>4</td><td>8</td><td>2</td><td>9</td><td>1</td><td>3</td></tr></table>",
      ),
      true,
    ],
    ["Hello", "G-482913 is your verification code.", true],
    ["Hello", "Use this one-time code: 123-456", true],
    ["Hello", "Your verification code is 48 29 13", true],
    ["Hello", "Your verification code: A7K9M2", true],
    ["Hello", "Your verification code: k7qx2p", true],
    ["Hello", "Your one-time code: QWERTY", true],
    ["Hello", "Your verification code: 4829130491", true],
    ["Hello", "Your OTP is ４８２９１３", true],
    ["Hello", "Your OTP is ٤٨٢٩١٣", true],
    ["Hello", "आपका OTP ४८२९१३ है", true],
    ["Hello", "Your OTP is 48\u200B2913", true],
    ["Hello", "Your verification code:\u00A0482913", true],
    ["Hello", "Enter 482913 to sign in.", true],
    ["Hello", "Your temporary password is TempPass!9821", true],
    ["Hello", "Save your recovery codes:\n1234-5678\n9012-3456", true],
    ["Hello", "Click here to reset your password: https://app.example/reset?token=secret999", true],
    ["Hello", "Reset your password (https://links.example/c?u=abcdef1234567890)", true],
    [
      "Hello",
      `We received a request to reset your password. ${"Please follow the link carefully to keep your account safe. ".repeat(3)}https://click.example/ls/click?upn=secretTracker999`,
      true,
    ],
    [
      "Hello",
      "You requested a password reset. Click the button below. https://acme.example/account/new?k=secretKey123",
      true,
    ],
    ["Hello", "Reset your password at www.acme.example/reset-password?token=wwwSecret1", true],
    ["Hello", "Tap to sign in: myapp://magic-login?token=deepSecret2", true],
    ["Hello", "Sign in with your magic link: https://app.example/magic/abc12345", true],
    ["आपका OTP 482913 है", "", true],
    ["Harbor Bank", "आपका OTP 482913 है। इसे किसी के साथ साझा न करें।", true],
    ["Harbor Bank", "Votre code de verification: 482913", true],
    ["Harbor Bank", "Votre code de vérification est 482913", true],
    ["Harbor Bank", "Tu código de verificación es 482913", true],
    ["Harbor Bank", "Ihr Bestätigungscode ist 482913", true],
    ["Votre code : 482913", "", true],
    ["Alert", "Do not share this OTP 482913 with anyone.", true],
    ["Order receipt #8821", "Paid $49.00. Verification code: none needed.", false],
    ["Invoice for November", "Please pay by Friday.", false],
    [
      "Debit alert: account XX1234",
      "INR 4,200.00 debited from A/c XX1234 at Harbor Mart on 15-12-2026. Ref 634918203412. Never share your OTP, PIN or password with anyone. Call 1800-202-6161.",
      false,
    ],
    [
      "Debit alert: account XX1234",
      "INR 4,200.00 debited. Harbor Bank will never ask for your OTP. Your OTP should not be shared with anyone.",
      false,
    ],
    ["हरबर बैंक अलर्ट", "₹4,200 डेबिट हुए। अपना OTP किसी के साथ साझा न करें।", false],
    ["Security tip", "For password reset help, visit https://help.example/faq", false],
    ["Account update", "Enable 2FA in your settings at https://app.example/settings", false],
    ["ZIP code: 94107", "HSN code: 998314. Branch code: 0241. Error code: 5003.", false],
    ["Project PIN-2041 kickoff", "Invoice 4821 for the March code review.", false],
    ["code 4829.pdf", "Attached is the document.", false],
    ["PIN 560001 delivery update", "Delivering to Bengaluru, PIN 560001.", false],
  ])(
    "withholds sign-in mail fail-closed while allowing warning footers: %s",
    (subject, body, withheld) => {
      expect(looksLikeSignInMail(subject, body)).toBe(withheld);
    },
  );

  it("keeps ordinary non-sign-in codes and postal PINs readable without over-hiding", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["Delivery update", "Delivering to Indiranagar, Bengaluru, PIN 560001."],
      ["Delivery update", "Address: Bengaluru, PIN code: 560001."],
      ["Shipment update", "Tracking code: 482913."],
      ["Hotel confirmation", "Your booking code is K7QX2P."],
      ["Check-in info", "Your door code is 4829."],
      ["Package arriving", "Share delivery code 4829 with the courier."],
      ["Weekend sale", "Use code 4829 for 10% off your order."],
      ["Policy", "Updated Code of conduct 2026 attached."],
      ["Calendar invite", "Join with Meeting ID: 842 9137 4821."],
      ["code 4829.pdf", "Attached is the PDF file."],
      ["PIN 560001 delivery update", "Out for delivery to PIN 560001."],
    ];
    for (const [subject, body] of cases) {
      expect(guardMailText(subject, body)).toEqual({
        subject,
        text: body,
        withheld: false,
        bodyCodes: 0,
        bodyLinks: 0,
      });
    }
  });

  it("blocks all blind sign-in leak shapes and keeps all ordinary business keep rows readable", () => {
    const blindLeaks: ReadonlyArray<readonly [string, string, ReadonlyArray<string>, boolean]> = [
      ["Hello", "Use 482913 to finish signing in to Acme.", ["482913"], true],
      ["Acme", "Code: 482-913\nThis code expires in 10 minutes.", ["482-913"], false],
      ["Hi", "482913 is your Acme code. Don't share it.", ["482913"], false],
      ["Apple", "Your Apple ID Code is: 482913. Don't share it with anyone.", ["482913"], false],
      [
        "WhatsApp",
        "Your WhatsApp code: 482-913\nYou can also tap on this link to verify your phone: v.whatsapp.com/482913",
        ["482-913", "v.whatsapp.com/482913"],
        true,
      ],
      ["Acme", "Enter this code to sign in\u00A0: ４８２９１３", ["４８２９１３"], true],
      [
        "Acme",
        "Finish signing in by opening https://acme.example/session/Zx81kQpLm29a",
        ["Zx81kQpLm29a"],
        true,
      ],
      ["Your Acme login", "Hi, here it is: 482913", ["482913"], true],
      ["Alert", "Do not share this OTP 482913 with anyone.", ["482913"], true],
    ];
    for (const [subject, body, secrets, expectWithheld] of blindLeaks) {
      const guarded = guardMailText(subject, body);
      expect(guarded.withheld).toBe(expectWithheld);
      for (const secret of secrets) {
        expect(guarded.subject).not.toContain(secret);
        expect(guarded.text).not.toContain(secret);
      }
      expect(guarded.hidden).toBeDefined();
    }

    const keepRows: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]> = [
      [
        "Debit alert",
        "Dear Customer, INR 4,200.00 has been debited from A/c XX4821 on 15-12-26 to SWIGGY. Avl bal INR 1,20,000. Never share your OTP, PIN or CVV with anyone. Bank never asks for it.",
        ["4,200.00", "XX4821", "15-12-26", "1,20,000"],
      ],
      [
        "Credit alert",
        "Rs.47,200.00 credited to A/c XX4821 by NEFT from ORBIT DENTAL on 15-Dec-26. Ref no 482913771. Please do not share your OTP/PIN/CVV with anyone.",
        ["47,200.00", "XX4821", "482913771"],
      ],
      [
        "Debit",
        "INR 500 debited from A/c XX4821. कृपया अपना OTP किसी से साझा न करें।",
        ["500", "XX4821"],
      ],
      [
        "Your order",
        "Your order ships to PIN 560001. Tracking code: 482913XY.",
        ["560001", "482913XY"],
      ],
      [
        "Invoice INV-482913",
        "Invoice INV-482913 for INR 47,200 is due on 20 Dec. Reference code 99812.",
        ["INV-482913", "47,200", "20 Dec", "99812"],
      ],
      [
        "Statement",
        "For security, we will never ask for your password or verification code over email. Your statement for November is attached. Total due: INR 12,500.",
        ["November", "12,500"],
      ],
      [
        "Payment",
        "Thanks for the payment of 482913 rupees against order 7781.",
        ["482913", "7781"],
      ],
      [
        "Policy",
        "Password policy update: from January all staff passwords must be 12 characters.",
        ["12 characters"],
      ],
      ["Call", "Meeting moved to 4:30. Dial-in code 482913#.", ["4:30", "482913#"]],
      [
        "GST",
        "GSTIN 29ABCDE1234F1Z5, HSN code 998314, amount 12,500, TDS 1,250.",
        ["29ABCDE1234F1Z5", "998314", "12,500", "1,250"],
      ],
    ];
    for (const [subject, body, figures] of keepRows) {
      const guarded = guardMailText(subject, body);
      expect(guarded.withheld).toBe(false);
      expect(guarded.bodyCodes).toBe(0);
      expect(guarded.bodyLinks).toBe(0);
      for (const figure of figures) expect(guarded.text).toContain(figure);
    }
  });

  it("withholds across the generated Signal A x Signal B x position matrix (2,016 cases)", () => {
    const stems = [
      "sign in",
      "signing in",
      "signed in",
      "log in",
      "logging in",
      "login",
      "verify",
      "verifying",
      "verification",
      "authenticate",
      "authentication",
      "one-time",
      "OTP",
      "passcode",
      "password",
      "2FA",
      "connexion",
      "vérification",
      "mot de passe",
      "iniciar sesión",
      "verificación",
      "contraseña",
      "anmelden",
      "Bestätigungscode",
      "Passwort",
      "ओटीपी",
      "सत्यापन",
      "पासवर्ड",
    ];
    const shapes: ReadonlyArray<readonly [string, string]> = [
      ["4829", "4829"],
      ["482913", "482913"],
      ["4829130491", "4829130491"],
      ["482-913", "482-913"],
      ["482 913", "482 913"],
      ["48 29 13", "48 29 13"],
      ["4 8 2 9 1 3", "4 8 2 9 1 3"],
      ["G-482913", "482913"],
      ["４８２９１３", "４８２９１３"],
      ["٤٨٢٩١٣", "٤٨٢٩١٣"],
      ["४८२९१३", "४८२९१३"],
      ["48\u200B2913", "2913"],
      ["k7qx2p", "k7qx2p"],
      ["Zx81kQpLm29a", "Zx81kQpLm29a"],
      ["ABCD-1234", "ABCD-1234"],
      ["XYZ-QRS", "XYZ-QRS"],
      ["https://acme.example/session/Zx81kQpLm29a", "Zx81kQpLm29a"],
      ["v.whatsapp.com/482913", "482913"],
    ];
    let checked = 0;
    for (const stem of stems) {
      for (const [token, secret] of shapes) {
        const positions: ReadonlyArray<readonly [string, string]> = [
          ["Acme", `${token}\nUse this for ${stem}.`],
          ["Acme", `Use this for ${stem}: ${token}`],
          ["Acme", `Use this for ${stem}\n${token}`],
          [`Your ${stem}`, `Hi, here it is:\n${token}`],
        ];
        for (const [subject, body] of positions) {
          checked += 1;
          const guarded = guardMailText(subject, body);
          expect(guarded.withheld).toBe(true);
          expect(guarded.subject).not.toContain(secret);
          expect(guarded.text).not.toContain(secret);
        }
      }
    }
    expect(checked).toBe(stems.length * shapes.length * 4);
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
      bodyCodes: 0,
      bodyLinks: 0,
    });

    const inline = guardMailText(
      "Welcome to Harbor",
      [
        "Your Pro plan is active ($29/mo).",
        "Access code: 482913.",
        "Reset link: https://app.example/reset?token=secret999.",
        "Also www.acme.example/reset?token=wwwSecret2.",
        "Bracket link: https://acme.example/reset?filter[token]=bracketSecret1.",
        "Deep link: myapp://reset?token=deepSecret1.",
        "Pay invoice at https://client.example/pay.",
      ].join("\n"),
    );
    expect(inline.withheld).toBe(false);
    expect(inline.text).toContain("Your Pro plan is active ($29/mo).");
    expect(inline.text).toContain(`Access code: ${CODE_HIDDEN}.`);
    expect(inline.text).toContain(`Reset link: ${LINK_HIDDEN}.`);
    expect(inline.text).toContain(`Also ${LINK_HIDDEN}.`);
    expect(inline.text).toContain(`Bracket link: ${LINK_HIDDEN}.`);
    expect(inline.text).toContain(`Deep link: ${LINK_HIDDEN}.`);
    expect(inline.text).toContain("https://client.example/pay");
    for (const secret of ["482913", "secret999", "wwwSecret2", "bracketSecret1", "deepSecret1"])
      expect(inline.text).not.toContain(secret);
    expect(inline.hidden).toContain("a code that may be a sign-in code");
    expect(inline.hidden).toContain(CODE_HIDDEN);
    expect(inline.hidden).toContain(LINK_HIDDEN);

    const pad = "Notes. ".repeat(350);
    const lateCases: ReadonlyArray<readonly [string, string]> = [
      [`${pad}\nForwarded:\nYour OTP is 739104.`, "739104"],
      [`${pad}\nYour verification code is 48 29 13.`, "48 29 13"],
      [`${pad}\nYour verification code is 4 8 2 9 1 3.`, "4 8 2 9 1 3"],
      [`${pad}\nYour verification code: k7qx2p.`, "k7qx2p"],
      [`${pad}\nYour one-time code: QWERTY.`, "QWERTY"],
      [`${pad}\nYour verification code: 4829130491.`, "4829130491"],
      [`${pad}\nYour OTP is ４８２９１３.`, "４８２９１３"],
      [`${pad}\nYour OTP is ٤٨٢٩١٣.`, "٤٨٢٩١٣"],
      [`${pad}\nआपका OTP ४८२९१३ है.`, "४८२९१३"],
      [`${pad}\nYour OTP is 48\u200B2913.`, "48\u200B2913"],
      [`${pad}\nYour verification code:\u00A0482913.`, "482913"],
      [`${pad}\nEnter 482913 to sign in.`, "482913"],
      [`${pad}\nUse 482913 to finish signing in to Acme.`, "482913"],
      [`${pad}\n482913 is your Acme code. Don't share it.`, "482913"],
      [`${pad}\nYour Apple ID Code is: 482913. Don't share it with anyone.`, "482913"],
      [`${pad}\nEnter this code to sign in\u00A0: ４８２９１３`, "４８２９１３"],
      [`${pad}\nDo not share this OTP 482913 with anyone.`, "482913"],
      [`${pad}\nRecovery codes:\n1234-5678\n9012-3456\n`, "9012-3456"],
      [`${pad}\nVotre code de vérification est 482913.`, "482913"],
      [`${pad}\nTu código de verificación es 482913.`, "482913"],
      [`${pad}\nIhr Bestätigungscode ist 482913.`, "482913"],
      [`${pad}\nYour temporary password is TempPass!9821.`, "TempPass!9821"],
    ];
    for (const [body, secret] of lateCases) {
      const guarded = guardMailText("Re: Monthly account summary", body);
      expect(guarded.withheld).toBe(false);
      expect(guarded.text).not.toContain(secret);
      expect(guarded.text).toContain(CODE_HIDDEN);
      expect(guarded.hidden).toMatch(/that may be (?:a )?sign-in codes?/);
    }

    const lateLinkCases: ReadonlyArray<readonly [string, string]> = [
      [
        `${pad}\nFinish signing in by opening https://acme.example/session/Zx81kQpLm29a`,
        "Zx81kQpLm29a",
      ],
      [
        `${pad}\nTap this link to verify your phone: v.whatsapp.com/482913`,
        "v.whatsapp.com/482913",
      ],
    ];
    for (const [body, secret] of lateLinkCases) {
      const guarded = guardMailText("Re: Monthly account summary", body);
      expect(guarded.withheld).toBe(false);
      expect(guarded.text).not.toContain(secret);
      expect(guarded.text).toContain(LINK_HIDDEN);
    }

    const codeSubject = guardMailText(
      "Your verification code is 482913",
      "Enter 482913 to log in.",
    );
    expect(codeSubject.withheld).toBe(true);
    expect(codeSubject.subject).toBe(`Your verification code is ${CODE_HIDDEN}`);
    expect(codeSubject.text).toBe(WITHHELD);
    expect(codeSubject.text).toContain("open the mail in their own mail app");
    expect(codeSubject.hidden).toContain("Hid the body");
    expect(codeSubject.hidden).toContain("open the mail in their own mail app");
    expect(JSON.stringify(codeSubject)).not.toContain("482913");

    for (const [subject, secret] of [
      ["Your code:\u00A0482913", "482913"],
      ["482913\u00A0is your code", "482913"],
      ["Votre code\u202F: 482913", "482913"],
      ["Your PIN:\u00A04829", "4829"],
    ] as const) {
      const guarded = guardMailText(subject, "Body");
      expect(guarded.withheld).toBe(true);
      expect(guarded.subject).toContain(CODE_HIDDEN);
      expect(guarded.subject).not.toContain(secret);
    }
  });

  it("handles a 1 MB hostile body with thousands of reset links and codes in linear time", () => {
    const pad = "Monthly summary line without auth words.\n".repeat(60);
    const chunk = "See https://example.com/reset?t=abcdef12 and code 123456. ";
    const body = pad + chunk.repeat(Math.ceil(1_000_000 / chunk.length));
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- guards against quadratic span scans on large mail bodies.
    const started = performance.now();
    const guarded = guardMailText("Weekly report", body);
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- guards against quadratic span scans on large mail bodies.
    const elapsed = performance.now() - started;
    expect(guarded.withheld).toBe(false);
    expect(guarded.bodyLinks).toBeGreaterThan(10_000);
    expect(guarded.bodyCodes).toBeGreaterThan(10_000);
    expect(guarded.text).not.toContain("abcdef12");
    expect(guarded.text).not.toContain("123456");
    expect(elapsed).toBeLessThan(5_000);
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
