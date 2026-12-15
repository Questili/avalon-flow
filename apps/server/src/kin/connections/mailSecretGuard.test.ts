import { describe, expect, it } from "@effect/vitest";

import {
  CODE_HIDDEN,
  guardMailText,
  LINK_HIDDEN,
  looksLikeSignInMail,
  WITHHELD,
} from "./mailSecretGuard.ts";
import { htmlToText } from "./MailText.ts";

describe("mailSecretGuard", () => {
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
    ["Hello", "Sign in with your magic link: https://app.example/magic/abc12345", true],
    ["आपका OTP 482913 है", "", true],
    ["Harbor Bank", "आपका OTP 482913 है। इसे किसी के साथ साझा न करें।", true],
    ["Harbor Bank", "Votre code de verification: 482913", true],
    ["Harbor Bank", "Votre code de vérification est 482913", true],
    ["Harbor Bank", "Tu código de verificación es 482913", true],
    ["Harbor Bank", "Ihr Bestätigungscode ist 482913", true],
    ["Votre code : 482913", "", true],
    ["Alert", "Do not share this OTP 482913 with anyone.", true],
    [
      "Notion",
      "Your temporary Notion login code is:\n\nqmx-tkp-rbz\n\nPaste it into the open window.",
      true,
    ],
    ["Acme security", "Authenticator setup key: JBSW Y3DP EHPK 3PXP", true],
    ["Reset your password", "Use code 771203 to reset your Acme password.", true],
    ["Change your password", "We received a request. Your reset code is 771203.", true],
    ["Your Acme login", "Hi, here it is: 482913", false],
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
    "withholds strong sign-in mail while allowing warning footers: %s",
    (subject, body, withheld) => {
      expect(looksLikeSignInMail(subject, body)).toBe(withheld);
    },
  );

  it("blocks every blind sign-in leak shape (including imperatives, lowercase grouped codes, and setup keys)", () => {
    const blindLeaks: ReadonlyArray<readonly [string, string, ReadonlyArray<string>, boolean]> = [
      ["Hello", "Use 482913 to finish signing in to Acme.", ["482913"], false],
      ["Acme", "Code: 482-913\nThis code expires in 10 minutes.", ["482-913"], false],
      ["Hi", "482913 is your Acme code. Don't share it.", ["482913"], false],
      ["Apple", "Your Apple ID Code is: 482913. Don't share it with anyone.", ["482913"], false],
      [
        "WhatsApp",
        "Your WhatsApp code: 482-913\nYou can also tap on this link to verify your phone: v.whatsapp.com/482913",
        ["482-913", "v.whatsapp.com/482913"],
        false,
      ],
      ["Acme", "Enter this code to sign in\u00A0: ４８２９１３", ["４８２９１３"], true],
      [
        "Acme",
        "Finish signing in by opening https://acme.example/session/Zx81kQpLm29a",
        ["Zx81kQpLm29a"],
        false,
      ],
      ["Your Acme login", "Hi, here it is: 482913", ["482913"], false],
      ["Alert", "Do not share this OTP 482913 with anyone.", ["482913"], true],
      ["Hello", "Enter 482913 to sign in.", ["482913"], false],
      ["Hello", "Tap to sign in: myapp://magic-login?token=deepSecret2", ["deepSecret2"], false],
      [
        "Zoom",
        "Hi Rhea,\nEnter 731204 in the Zoom app to continue.\nThis expires soon.",
        ["731204"],
        false,
      ],
      [
        "Confirm it's you",
        "We noticed a new device. Approve by entering 7312-0418 on the screen.",
        ["7312-0418"],
        false,
      ],
      [
        "Notion",
        "Your temporary Notion login code is:\n\nqmx-tkp-rbz\n\nPaste it into the open window.",
        ["qmx-tkp-rbz"],
        true,
      ],
      [
        "Acme security",
        "Authenticator setup key: JBSW Y3DP EHPK 3PXP",
        ["JBSW", "Y3DP", "EHPK", "3PXP"],
        true,
      ],
      // Set 3 hide rows + p9
      [
        "Steam Guard",
        "Here is the Steam Guard code you need to login to account rhea:\n\nK7QXP",
        ["K7QXP"],
        true,
      ],
      [
        "Your Ledgerline verification code",
        "Hello Rhea,\n\n915 062\n\nThis code is valid for 15 minutes.",
        ["915 062"],
        true,
      ],
      [
        "Sign in to Figma",
        "Click the button below to sign in.\n\nhttps://www.figma.example/email/login?t=V2hhdEFTZWNyZXQx",
        ["V2hhdEFTZWNyZXQx"],
        false,
      ],
      [
        "Security alert",
        "Your one-time password (OTP) for login is 915062. It is valid for 10 minutes. Do not share.",
        ["915062"],
        true,
      ],
      [
        "Dropbox",
        "Hi Rhea, your security code is 915062. Enter it where prompted.",
        ["915062"],
        true,
      ],
      ["Razorpay", "915062 is your OTP to log in to the Razorpay dashboard.", ["915062"], true],
      ["Kode", "Aapka login OTP 915062 hai. Kisi ko na batayein.", ["915062"], true],
      [
        "Two-step verification",
        "Use 915-062 as your two-step verification code.",
        ["915-062"],
        true,
      ],
      [
        "Confirm your new device",
        "To approve this sign-in, type 4417 on your other device.",
        ["4417"],
        false,
      ],
      [
        "Recovery codes for your account",
        "1. 8f2k-qm41\n2. z7hd-03pa\n3. m1xw-99te",
        ["8f2k-qm41", "z7hd-03pa", "m1xw-99te"],
        true,
      ],
      // Password reset loose-wording variants (r4 + 3 variants)
      [
        "Reset your Ledgerline password",
        "Hi Rhea,\nUse the link below to set a new password.\nhttps://ledgerline.example/pw/new?code=7d2c9e41ab0f\nIf you did not ask, ignore this mail.",
        ["7d2c9e41ab0f"],
        true,
      ],
      [
        "Ledgerline",
        "Hi Rhea,\nUse the link below to set a new password.\nhttps://ledgerline.example/pw/new?code=7d2c9e41ab0f\nIf you did not ask, ignore this mail.",
        ["7d2c9e41ab0f"],
        true,
      ],
      [
        "Ledgerline",
        "Choose a new password here: https://ledgerline.example/pw/new?code=7d2c9e41ab0f",
        ["7d2c9e41ab0f"],
        true,
      ],
      [
        "Password reset for Ledgerline",
        "Hi Rhea,\nhttps://ledgerline.example/pw/new?code=7d2c9e41ab0f",
        ["7d2c9e41ab0f"],
        true,
      ],
      [
        "Change your Acme account password",
        "Open https://acme.example/account/pw?t=9f31c0de77a2 to continue.",
        ["9f31c0de77a2"],
        true,
      ],
      [
        "Acme",
        "Someone requested a password reset. If it was you:\n\nhttps://acme.example/r/4b7e19c2d0aa\n\nThis link works for one hour.",
        ["4b7e19c2d0aa"],
        true,
      ],
      [
        "Ledgerline",
        "Create a new Ledgerline password here: https://ledgerline.example/welcome/0c9d8e7f6a5b",
        ["0c9d8e7f6a5b"],
        true,
      ],
      ["Reset your password", "Use code 771203 to reset your Acme password.", ["771203"], true],
      [
        "GST: verify return",
        "Please verify the GSTR-1 for return period 112026 before filing. Total taxable value 4829173.",
        ["112026", "4829173"],
        false,
      ],
      [
        "[JIRA] (AUTH-4821) Login page fails on Safari",
        "On Safari 18, Error 5023 appears when submitting.",
        ["5023"],
        false,
      ],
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
  });

  it("keeps all ordinary transactional, booking, bill, itinerary, and business mails readable", () => {
    const keepRows: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]> = [
      // Earlier 10 keep rows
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
      // Fresh transactional set (o1-o14 + extras)
      [
        "Delivery update",
        "Address: Bengaluru, PIN code: 560001. Sign in to track your order.",
        ["560001"],
      ],
      [
        "Shipment update",
        "Tracking code: 482913. Sign in at https://ship.example/login to follow it.",
        ["482913", "https://ship.example/login"],
      ],
      [
        "Invoice paid",
        "Paid INR 4,200.00. Log in to download invoice at https://billing.example/invoices/202612.",
        ["4,200.00", "202612"],
      ],
      [
        "PR #4829 merged",
        "PR #4829 merged by Alice. Sign in to view commit 825da8b7363 on GitHub.",
        ["#4829", "825da8b7363"],
      ],
      [
        "Your booking is confirmed",
        "Booking ID 73120418 for 2 nights at Hotel Lakeview, check-in 20 Dec. Log in to manage your booking. Total INR 9,800.",
        ["73120418", "9,800"],
      ],
      [
        "Flight itinerary",
        "PNR ZX81KQ. Bengaluru to Mumbai, 6E 5123, 21 Dec 07:40. Web check-in opens 48 hours before. Log in to the app to choose seats.",
        ["ZX81KQ", "5123", "07:40"],
      ],
      [
        "Electricity bill",
        "Consumer number 7312041899. Amount due Rs. 3,480 by 28-12-2026. Login to the portal to pay. Never share your password with anyone.",
        ["7312041899", "3,480", "28-12-2026"],
      ],
      [
        "Meeting notes",
        "We agreed the new password policy needs 2FA for all staff by January. Budget code 4410. Next review 14 Jan.",
        ["4410", "14 Jan"],
      ],
      [
        "Doctor appointment",
        "Token number 42. Appointment ID 731204 on 18 Dec 10:30 with Dr. Rao. Log in to reschedule.",
        ["42", "731204", "10:30"],
      ],
      ["Quote", "Your vehicle registration is 731204. Sign in to review.", ["731204"]],
      [
        "Salary credit",
        "INR 85,000 credited via NEFT UTR 9182736455. Never share your OTP with anyone.",
        ["85,000", "9182736455"],
      ],
      ["Offers", "Use coupon code SAVE2026 at checkout. Sign in to see more offers.", ["SAVE2026"]],
      [
        "GST notice",
        "GSTIN 29ABCDE1234F1Z5 return due 20 Dec. Login to the GST portal.",
        ["29ABCDE1234F1Z5"],
      ],
      ["Warehouse", "Gate code for the warehouse is 4410.", ["4410"]],
      // Ordinary non-sign-in codes and postal PINs
      ["Delivery update", "Delivering to Indiranagar, Bengaluru, PIN 560001.", ["560001"]],
      ["Hotel confirmation", "Your booking code is K7QX2P.", ["K7QX2P"]],
      ["Check-in info", "Your door code is 4829.", ["4829"]],
      ["Package arriving", "Share delivery code 4829 with the courier.", ["4829"]],
      ["Weekend sale", "Use code 4829 for 10% off your order.", ["4829"]],
      ["Policy", "Updated Code of conduct 2026 attached.", ["2026"]],
      ["Calendar invite", "Join with Meeting ID: 842 9137 4821.", ["842 9137 4821"]],
      ["code 4829.pdf", "Attached is the PDF file.", ["Attached"]],
      ["PIN 560001 delivery update", "Out for delivery to PIN 560001.", ["560001"]],
      // Meeting invites, everyday codes, and Set 3 keep rows
      [
        "Invitation: Orbit Dental review",
        "Join Zoom Meeting\nhttps://zoom.example/j/91506284123?pwd=QWxwaGFCZXRh\n\nMeeting ID: 915 0628 4123\nPasscode: 482913",
        ["91506284123", "QWxwaGFCZXRh", "482913"],
      ],
      [
        "Teams meeting",
        "Microsoft Teams meeting\nJoin: https://teams.example/l/meetup-join/19%3ameeting_abc\nMeeting ID: 291 554 718 02\nPasscode: Ab3dEf",
        ["19%3ameeting_abc", "Ab3dEf"],
      ],
      [
        "Dial-in",
        "Conference bridge 080 4567 8900, access code 4417 then #. Starts 4 pm.",
        ["080 4567 8900", "4417"],
      ],
      [
        "Webinar",
        "Your webinar registration is confirmed. Webinar ID 915-062-284. Passcode: 771203. Join 5 minutes early.",
        ["915-062-284", "771203"],
      ],
      [
        "Zoom meeting",
        "Join https://zoom.example/j/91506284123 at 3 pm. Meeting ID 915 0628 4123. Passcode is in the calendar invite.",
        ["https://zoom.example/j/91506284123", "915 0628 4123"],
      ],
      ["Locker", "Your parcel is in locker 14. Pickup code 915062, valid till Friday.", ["915062"]],
      [
        "Your Uber receipt",
        "Total INR 342.50. Trip on 15 Dec, 18:42. Trip ID 915062. Sign in to see the full receipt.",
        ["342.50", "915062"],
      ],
      [
        "Insurance renewal",
        "Policy 91506284 renews on 01-01-2027. Premium INR 14,300. Log in to renew or call 1800 123 4567.",
        ["91506284", "14,300"],
      ],
      [
        "Your statement is ready",
        "Statement for account ending 4821 is ready. Password to open the PDF is your date of birth in DDMMYYYY. Closing balance INR 2,41,900.",
        ["4821", "2,41,900"],
      ],
      [
        "Security training",
        "Reminder: the security awareness course is due Friday. It covers passwords, one-time codes and phishing. 14 of 20 staff have finished.",
        ["14 of 20"],
      ],
      [
        "Google Meet invite",
        "Join with Google Meet: https://meet.example/abc-defg-hij\nOr dial: +91 80 1234 5678 PIN: 915062#",
        ["915062"],
      ],
      [
        "Office Wi-Fi",
        "Guest Wi-Fi network: AvalonGuest. Wi-Fi password: Coffee2026.",
        ["Coffee2026"],
      ],
      [
        "Your gift card",
        "Gift card code: 9150624829, PIN: 4829. Redeem anytime.",
        ["9150624829", "4829"],
      ],
      [
        "Vendor onboarding",
        "Vendor code 918273, IFSC HDFC0001234, GSTIN 29ABCDE1234F1Z5.",
        ["918273", "HDFC0001234"],
      ],
      // Set 6 keep rows (s4, s6, and already-fine password-mention rows)
      [
        "IT notice",
        "Please change your Wi-Fi password this week. The helpdesk form is at https://it.ambermill.example/forms/20261216 and the ticket is 204817.",
        ["https://it.ambermill.example/forms/20261216", "204817"],
      ],
      [
        "Onboarding checklist",
        "Day 1: laptop, badge 4417, desk B12. Day 2: set a new password for the payroll portal when HR sends the link. Day 3: meet Dev at 10:30.",
        ["4417", "10:30"],
      ],
      [
        "Security tips",
        "Tip 3: reset your router password yearly. Read more at https://blog.example/posts/2026/router-basics.",
        ["https://blog.example/posts/2026/router-basics"],
      ],
      [
        "Invoice INV-204817",
        "Invoice INV-204817 attached. If you forgot your portal password, reset it from the login page.",
        ["INV-204817"],
      ],
    ];
    for (const [subject, body, figures] of keepRows) {
      const guarded = guardMailText(subject, body);
      expect(guarded).toEqual({
        subject,
        text: body,
        withheld: false,
        bodyCodes: 0,
        bodyLinks: 0,
      });
      for (const figure of figures) expect(guarded.text).toContain(figure);
    }
  });

  it("hides secrets across the generated adjacent context x secret shape x position matrix", () => {
    const strongContexts = [
      "verification code",
      "security code",
      "login code",
      "sign-in code",
      "one-time passcode",
      "OTP",
      "login passcode",
      "reset code",
      "magic link",
      "authenticator setup key",
      "code de vérification",
      "código de verificación",
      "Bestätigungscode",
      "ओटीपी",
    ];
    const bareVerbs = [
      "sign in",
      "signing in",
      "log in",
      "logging in",
      "login",
      "verify",
      "authenticate",
      "connexion",
      "iniciar sesión",
      "anmelden",
      "लॉगिन",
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

    let strongChecked = 0;
    for (const ctx of strongContexts) {
      for (const [token, secret] of shapes) {
        const cases: ReadonlyArray<readonly [string, string]> = [
          ["Acme", `${token} is your ${ctx}.`],
          ["Acme", `Your ${ctx}: ${token}`],
          ["Acme", `Your ${ctx}:\n${token}`],
          [`Your ${ctx}`, `Hi, here it is:\n${token}`],
        ];
        for (const [subject, body] of cases) {
          strongChecked += 1;
          const guarded = guardMailText(subject, body);
          expect(guarded.withheld).toBe(true);
          expect(guarded.subject).not.toContain(secret);
          expect(guarded.text).not.toContain(secret);
        }
      }
    }

    let bareChecked = 0;
    for (const verb of bareVerbs) {
      for (const [token, secret] of shapes) {
        const cases: ReadonlyArray<readonly [string, string, boolean]> = [
          ["Acme", `Use ${token} to ${verb}.`, false],
          ["Acme", `To ${verb}, use: ${token}`, false],
          [`Your Acme ${verb}`, `Hi, here it is:\n${token}`, false],
        ];
        for (const [subject, body, expectWithheld] of cases) {
          bareChecked += 1;
          const guarded = guardMailText(subject, body);
          expect(guarded.withheld).toBe(expectWithheld);
          expect(guarded.subject).not.toContain(secret);
          expect(guarded.text).not.toContain(secret);
        }
      }
    }

    expect(strongChecked).toBe(strongContexts.length * shapes.length * 4);
    expect(bareChecked).toBe(bareVerbs.length * shapes.length * 3);
  });

  it("never withholds ordinary and meeting mails when a bare auth verb sentence is appended (68 cases)", () => {
    const ordinaryBodies: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]> = [
      ["Delivery update", "Address: Bengaluru, PIN code: 560001.", ["560001"]],
      ["Shipment update", "Tracking code: 482913.", ["482913"]],
      [
        "Invoice paid",
        "Paid INR 4,200.00. Download at https://billing.example/invoices/202612.",
        ["4,200.00", "202612"],
      ],
      [
        "PR #4829 merged",
        "PR #4829 merged by Alice. Commit 825da8b7363 on GitHub.",
        ["#4829", "825da8b7363"],
      ],
      [
        "Your booking is confirmed",
        "Booking ID 73120418 for 2 nights at Hotel Lakeview, check-in 20 Dec. Total INR 9,800.",
        ["73120418", "9,800"],
      ],
      [
        "Flight itinerary",
        "PNR ZX81KQ. Bengaluru to Mumbai, 6E 5123, 21 Dec 07:40. Web check-in opens 48 hours before.",
        ["ZX81KQ", "5123", "07:40"],
      ],
      [
        "Electricity bill",
        "Consumer number 7312041899. Amount due Rs. 3,480 by 28-12-2026. Never share your password with anyone.",
        ["7312041899", "3,480", "28-12-2026"],
      ],
      [
        "Meeting notes",
        "We agreed the new password policy needs 2FA for all staff by January. Budget code 4410. Next review 14 Jan.",
        ["4410", "14 Jan"],
      ],
      [
        "Doctor appointment",
        "Token number 42. Appointment ID 731204 on 18 Dec 10:30 with Dr. Rao.",
        ["42", "731204", "10:30"],
      ],
      ["Quote", "Your vehicle registration is 731204.", ["731204"]],
      [
        "Salary credit",
        "INR 85,000 credited via NEFT UTR 9182736455. Never share your OTP with anyone.",
        ["85,000", "9182736455"],
      ],
      ["Warehouse", "Gate code for the warehouse is 4410.", ["4410"]],
      [
        "Invitation: Orbit Dental review",
        "Join Zoom Meeting\nhttps://zoom.example/j/91506284123?pwd=QWxwaGFCZXRh\n\nMeeting ID: 915 0628 4123\nPasscode: 482913",
        ["91506284123", "QWxwaGFCZXRh", "482913"],
      ],
      [
        "Teams meeting",
        "Microsoft Teams meeting\nJoin: https://teams.example/l/meetup-join/19%3ameeting_abc\nMeeting ID: 291 554 718 02\nPasscode: Ab3dEf",
        ["19%3ameeting_abc", "Ab3dEf"],
      ],
      [
        "Dial-in",
        "Conference bridge 080 4567 8900, access code 4417 then #. Starts 4 pm.",
        ["080 4567 8900", "4417"],
      ],
      [
        "Webinar",
        "Your webinar registration is confirmed. Webinar ID 915-062-284. Passcode: 771203. Join 5 minutes early.",
        ["915-062-284", "771203"],
      ],
      [
        "Zoom meeting",
        "Join https://zoom.example/j/91506284123 at 3 pm. Meeting ID 915 0628 4123. Passcode is in the calendar invite.",
        ["https://zoom.example/j/91506284123", "915 0628 4123"],
      ],
    ];
    const bareSentences = ["Sign in.", "Log in.", "Login to the portal.", "Verify your address."];
    let checked = 0;
    for (const [subject, body, figures] of ordinaryBodies) {
      for (const tail of bareSentences) {
        checked += 1;
        const full = /[.!?]$/.test(body) ? `${body} ${tail}` : `${body}\n${tail}`;
        const guarded = guardMailText(subject, full);
        expect(guarded.withheld).toBe(false);
        expect(guarded.bodyCodes).toBe(0);
        expect(guarded.bodyLinks).toBe(0);
        for (const figure of figures) expect(guarded.text).toContain(figure);
      }
    }
    expect(checked).toBe(68);
  });

  it("redacts inline codes, setup keys, and reset links past 2,000 chars and in subjects with notices", () => {
    const inline = guardMailText(
      "Welcome to Harbor",
      [
        "Your Pro plan is active ($29/mo).",
        "Code: 482913. This code expires in 10 minutes.",
        "Sign in: https://app.example/reset?token=secret999.",
        "Also www.acme.example/reset?token=wwwSecret2.",
        "Bracket link: https://acme.example/reset?filter[token]=bracketSecret1.",
        "Deep link: myapp://reset?token=deepSecret1.",
        "Pay invoice at https://client.example/pay.",
      ].join("\n"),
    );
    expect(inline.withheld).toBe(false);
    expect(inline.text).toContain("Your Pro plan is active ($29/mo).");
    expect(inline.text).toContain(`Code: ${CODE_HIDDEN}.`);
    expect(inline.text).toContain(`Sign in: ${LINK_HIDDEN}.`);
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
      [`${pad}\nEnter 731204 in the Zoom app to continue.`, "731204"],
      [`${pad}\nApprove by entering 7312-0418 on the screen.`, "7312-0418"],
      [`${pad}\nYour temporary Notion login code is:\n\nqmx-tkp-rbz\n`, "qmx-tkp-rbz"],
      [`${pad}\nAuthenticator setup key: JBSW Y3DP EHPK 3PXP`, "JBSW Y3DP EHPK 3PXP"],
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

  it.each([
    ["url + trailing dots (200 KB)", () => `see https://x.example/a${".".repeat(200_000)}a`],
    ["url + trailing ] (100 KB)", () => `see https://x.example/a${"]".repeat(100_000)}`],
    ["one-line sentences, no newline (1 MB)", () => "Hi there. ".repeat(100_000)],
    [
      "warning sentence with many codes and labels (1 MB)",
      () => `never share ${"4821 x ".repeat(70_000)} ${"z".repeat(40)} ${"code ".repeat(100_000)}`,
    ],
  ])("stays linear on hostile stall shape: %s", (_name, makeBody) => {
    const body = makeBody();
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- guards against quadratic backtracking/scans that previously froze the server thread for seconds.
    const started = performance.now();
    guardMailText("Hello", body);
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- guards against quadratic backtracking/scans that previously froze the server thread for seconds.
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(2_000);
  });

  it("handles a 1 MB hostile body with thousands of reset links and codes in linear time", () => {
    const pad = "Monthly summary line without auth words.\n".repeat(60);
    const chunk = "See https://example.com/reset?t=abcdef12 and OTP 123456. ";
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
});
