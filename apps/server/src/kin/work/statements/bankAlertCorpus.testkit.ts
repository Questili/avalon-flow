import type { AlertProposal } from "./BankAlertReader.ts";

// Synthetic mail. The proposal is what an optimistic reader might return, not evidence.
const debit: AlertProposal = {
  kind: "transaction",
  amount: "1,250.00",
  currency: "INR",
  direction: "debit",
  date_printed: "18-11-2026",
  date: "2026-11-18",
  account: "4821",
  reference: "REF887766",
  counterparty: null,
  balance: null,
};
const details = " on 18-11-2026. Reference REF887766.";
const fields = "\nAccount: XX4821\nDate: 18-11-2026\nReference: REF887766";
const line = "INR 1,250.00 debited from account **4821";
const base = line + details;
const credit = "INR 1,250.00 credited to account **4821" + details;
const labelled = "Amount debited: INR 1,250.00" + fields;
const subject = "Transaction Alert";
const balances = { balance: "1,23,456.78", balanceMinor: 12_345_678 };

function posted(
  body: string,
  {
    direction = "debit",
    currency = "INR",
    amount = "1,250.00",
    amountMinor = 125_000,
    balance = null,
    balanceMinor = null,
    date_printed = "18-11-2026",
    title = subject,
  }: {
    direction?: AlertProposal["direction"];
    currency?: string;
    amount?: string;
    amountMinor?: number;
    balance?: string | null;
    balanceMinor?: number | null;
    date_printed?: string;
    title?: string;
  } = {},
) {
  return {
    subject: title,
    body,
    accounts: ["4821"],
    proposal: { ...debit, direction, amount, currency, balance, date_printed },
    expected: { direction, currency, amountMinor, account: "4821", balanceMinor },
  };
}

const ordinary = [
  ["debit", "Rs.1,250.00 debited from account **4821"],
  ["debit", "Your A/c XX4821 is debited for INR 1,250.00"],
  ["credit", "Your A/c XX4821 has been credited by INR 1,250.00"],
  ["debit", "INR 1,250.00 debited from A/c XX4821 via Debit Card XX9671"],
  ["credit", "Reversal of charges: INR 1,250.00 credited to account **4821"],
  ["credit", "Credit card payment of INR 1,250.00 received in A/c **4821"],
  ["debit", "Rs.1,250.00 has been debited from your HDFC Bank account **4821"],
  ["debit", "Dear Customer, Your ICICI Bank Account XX4821 is debited for INR 1,250.00"],
  ["debit", "Your SBI Savings A/c XX4821 is debited by Rs. 1,250.00"],
  ["debit", "INR 1,250.00 was debited from Axis Bank A/c no. XX4821"],
  ["credit", "Your Kotak Bank Current Account XX4821 is credited with ₹ 1,250.00"],
  ["debit", "Direct debit of INR 1,250.00 from account **4821"],
  ["debit", line],
] as const;
const notices = [
  "This is a system generated email.",
  "Please do not reply to this email.",
  "If you didn't authorize this transaction, call us.",
  "Best regards,\nHDFC Bank Ltd.",
  "Mode: UPI",
  "Account No: XX4821",
  "Transaction Date: 18-11-2026",
];
const additions = [
  "",
  "Avl bal: Rs. 1,23,456.78",
  "Avl bal: ₹ 1,23,456.78",
  ...notices,
  "Dear Customer,",
  "Please call 1800-123-456 if you did not make this debit.",
  "If you didn't authorize the amount debited, call us.",
  "If you did not make this debit, SMS STOP to 567676.",
  "Didn't make this purchase? Call us.",
  "This transaction was not authorized by you? Call us.",
  "If you have not received this payment, contact us.",
  "If you have not spent this amount, call us.",
  "It may take 24 hours for this debit to reflect in your statement.",
  "You received this notification from HDFC Bank, please do not reply.",
  "In case of failed payment, visit our website.",
  "Don't share your OTP.",
  "Help: https://bank.example/payment/failed",
  "Daily UPI limit remaining: INR 98,750.00",
  "Get Rs. 500 cashback on your next bill!",
  "Charges: INR 0.00",
  "Available balance after this debit: INR 1,23,456.78",
  "Amount: INR 1,250.00",
  "Value date: 19.11.2026",
  "Status: Approved",
  "Account status - Active",
];
const recorded = [
  ...notices.map((extra) =>
    posted(ordinary[0][1] + details + "\nAvl bal: Rs. 1,23,456.78\n" + extra, balances),
  ),
  ...ordinary.flatMap(([direction, movement]) =>
    additions.map((extra) =>
      posted(
        extra.startsWith("Dear")
          ? extra + "\n" + movement + details
          : movement + details + (extra ? "\n" + extra : ""),
        { direction, ...(extra.includes("1,23,456.78") ? balances : {}) },
      ),
    ),
  ),
  posted(
    "Dear Customer, Your SBI Savings A/c XX4821 is debited by Rs. 1,250.00 on 18-11-2026. Ref REF887766.",
  ),
  posted("INR 1,250.00 was debited from Axis Bank A/c no. XX4821 on 18-11-2026. Ref REF887766."),
  posted(
    "Dear Customer, Rs.1,250.00 is debited from your Kotak Bank A/c XX4821 on 18-11-2026 via UPI Ref REF887766. Avl Bal: Rs.1,23,456.78.",
    balances,
  ),
  posted(
    "USD 1,250.00 was debited from your checking account **4821 on 18-11-2026. Ref REF887766.",
    { currency: "USD" },
  ),
  posted("GBP 1,250.00 paid in to your business account **4821 on 18-11-2026. Ref REF887766.", {
    currency: "GBP",
    direction: "credit",
  }),
  ...[
    "Your Acct XX4821 is debited with INR 1,250.00",
    "INR 1,250.00 debited via UPI from account **4821",
    "We have debited your A/c XX4821 with INR 1,250.00",
    "A debit of INR 1,250.00 has been made on your account **4821",
    "INR 1,250.00 debited from A/c XX4821 using Debit Card XX9671",
    "INR 1,250.00 debited from A/c XX4821 via HDFC Bank Debit Card XX9671",
    "Your A/c XX4821 has been debited for INR 1,250.00 towards A/c XX9999",
    "Alert: Your A/c XX4821 is debited for INR 1,250.00",
    "Dear SBI User, your A/c X4821-debited by Rs1,250.00",
    "Debit card purchase of INR 1,250.00 from your savings account XX4821",
    "Credit card payment of INR 1,250.00 received from A/c **4821",
    "Credit card bill payment: INR 1,250.00 debited from A/c XX4821",
  ].map((movement) => posted(movement + details)),
  posted(
    "Dear Customer, Your Account XX4821 has been debited on 18-11-2026 for INR 1,250.00. Reference REF887766.",
  ),
  posted("INR 1,250.00 credited via NEFT to account **4821" + details, { direction: "credit" }),
  posted("GBP 1,250.00 paid in to account **4821" + details, {
    currency: "GBP",
    direction: "credit",
  }),
  posted("GBP 1,250.00 paid out of account **4821" + details, { currency: "GBP" }),
  posted("GBP 1,250.00 paid to LAKEVIEW CAFE from account **4821" + details, { currency: "GBP" }),
  posted(
    "EUR 1.234,56 credited to account **4821 on 18.11.2026. Reference REF887766.\nValue date: 19.11.2026",
    {
      direction: "credit",
      currency: "EUR",
      amount: "1.234,56",
      amountMinor: 123_456,
      date_printed: "18.11.2026",
    },
  ),
  ...(
    [
      ["credit", "USD", "deposited to your checking account XX4821"],
      ["debit", "GBP", "paid out of your current account XX4821"],
      ["credit", "EUR", "credited to your business account XX4821"],
      ["debit", "AED", "withdrawn from your salary account XX4821"],
      ["credit", "SAR", "received in your savings account XX4821"],
    ] as const
  ).flatMap(([way, code, movement]) =>
    [
      "Please do not reply.",
      "For failed payments, call us.",
      "Value date: 19.11.2026",
      "Daily limit: " + code + " 9,000.00",
      "Charges: " + code + " 5.00",
    ].map((extra) =>
      posted(code + " 1,250.00 " + movement + details + "\n" + extra, {
        currency: code,
        direction: way,
      }),
    ),
  ),
  ...["Amount debited", "Transaction Amount", "Debit Amount"].map((label) =>
    posted("Your account XX4821 has been debited.\n" + label + ": INR 1,250.00" + fields),
  ),
  posted(labelled.replace("Account:", "From Account:")),
  posted(labelled.replace("Account: XX4821", "Account Ending: 4821")),
  posted(
    "Amount received: INR 1,250.00" + fields + "\nThis email was sent to rhea@lakeview.example.",
    { direction: "credit" },
  ),
  posted(labelled, { title: "Debit Card Transaction Alert" }),
  posted(base, { title: "HDFC Bank - Debit/Credit Alert" }),
  posted(base, { title: "Transaction Alert - Please do not reply" }),
  posted(base + "\nStatus: Approved. If your payment is pending, contact support."),
  posted(base + "\nStatus: Debited"),
  posted("Credit card payment of INR 1,250.00 received from your HDFC Bank A/c **4821" + details),
  posted("Debit Card XX9671 used for INR 1,250.00 from your bank account **4821" + details),
  posted("Debit Card used at LAKEVIEW CAFE for INR 1,250.00 from A/c **4821" + details),
  posted("Your debit card purchase of INR 1,250.00 from your HDFC Bank account **4821" + details),
  posted(base + "\nYour payment has not failed."),
  posted(
    "INR 1,250.00 debited from account **4821 to LAKEVIEW CAFE" +
      details +
      "\nPayment failed? Contact support.",
  ),
  posted("Transaction Amount: INR 1,250.00\nYour bank account XX4821 was debited." + fields),
  posted("Your account XX4821 was debited.\nAmount: INR 1,250.00" + fields),
  posted("Your account XX4821 was debited.\nAmount: INR 1,250.00" + fields + "\nStatus: Approved"),
  posted(
    "INR 1,250.00 debited from account **4821" + details + "\nTransaction Amount: INR 1,250.00",
  ),
  posted(base + "\nFailed payment? Contact support."),
  posted("For credit card offers, visit our website.\n" + base),
  posted(
    "INR 1,250.00 was debited from your savings account XX4821 to your HDFC Bank account XX9999" +
      details,
  ),
  posted(
    "INR 1,250.00 was credited to your savings account XX4821 from their business account XX9999" +
      details,
    { direction: "credit" },
  ),
  posted("INR 1,250.00 debited from your checking account XX4821 via Debit Card XX4821" + details),
  posted("Your account XX4821 has been debited.\nAmount: INR 1,250.00" + fields, {
    title: "Debit Card Transaction Alert",
  }),
  posted("INR 1,250.00 credited to your account XX4821 as a reversal of charges" + details, {
    direction: "credit",
  }),
  posted("Reversal of processing fees: " + credit, { direction: "credit" }),
  posted("Debit Amount: INR 1,250.00" + fields + "\nCharges: INR 10.00"),
  posted("Transaction Alert: " + base, { title: "HDFC Bank - Debit/Credit Alert" }),
  posted(base + "\nStatus: Processed. For failed payments, contact us."),
  posted(base + "\nYour credit card payment is due tomorrow."),
  posted(base + "\nCredit card offers: apply now."),
  posted(base + "\nDebit limit remaining: INR 49,500.00"),
  posted("Your HDFC Bank account **4821 was debited for INR 1,250.00" + details, {
    title: "Credit card bill payment",
  }),
  posted(
    "INR 1,250.00 debited from your HDFC Bank account **4821 to pay your credit card bill" +
      details,
  ),
  posted("INR 1,250.00 debited from account **4821 to DATA PROCESSING PVT LTD" + details),
  posted(base + "\nAvl bal: -INR 500.00", { balance: "-500.00", balanceMinor: -50_000 }),
  posted("UPI Reversal: " + credit, { direction: "credit" }),
  posted(credit, { direction: "credit", title: "Fee reversal alert" }),
  posted(
    "INR 1,250.00 debited from account **4821 to VPA pay@okaxis DATA PROCESSING PVT LTD on 18-11-2026. Ref REF887766.",
  ),
  posted(base + "\nAvl bal: -INR 500.00", { balance: "500.00", balanceMinor: -50_000 }),
  posted(base + "\nAvl bal: INR -500.00", { balance: "-500.00", balanceMinor: -50_000 }),
  posted(
    "Rs.\u00a01,250.00 debited from account **4821" + details + "\nAvl bal: ₹\u00a01,23,456.78",
    balances,
  ),
];

function hold(body: string, title = subject, proposal: Partial<AlertProposal> = {}) {
  return {
    body,
    subject: title,
    accounts: proposal.account ? ["4821", proposal.account] : ["4821"],
    proposal: { ...debit, ...proposal },
    expected: "unparsed" as const,
  };
}

const card = "Your Credit Card was used at LAKEVIEW CAFE.\n";
const failed = [
  "Payment of INR 1250.00 declined on account **4821 on 18-11-2026",
  "Your UPI payment of INR 1,250.00 failed. No money was debited from A/c XX4821.",
  "Your transfer of INR 1,250.00 from A/c XX4821 was unsuccessful.",
  "Payment from A/c XX4821 could not be processed.",
  "Payment of INR 1,250.00 on account **4821. Status:\nDeclined",
  "The bank rejected your payment from account **4821.",
  "No money was debited from A/c XX4821.",
  "Your UPI payment of INR 1,250.00 failed. Your account **4821 has not been debited.",
  "Payment of Rs. 1,250.00 declined. A/c XX4821 was not debited.",
  "Transaction failed. Amount has not been debited from your A/c XX4821.",
  "INR 1,250.00 could not be debited from account **4821 on 18-11-2026.",
  "Payment failed for INR 1,250.00 on account **4821",
];
const refused = [
  hold(card + "Amount: INR 1,250.00" + fields),
  hold(card + labelled),
  hold("Credit Card Transaction Summary\n" + labelled),
  hold("Harbor Bank Credit Card Alert\nINR 1,250.00 debited from **4821" + details),
  hold("Harbor Bank Credit Card\nINR 1,250.00 was spent on account **4821" + details),
  hold("Your Credit Card payment has been received.\nAmount: INR 1,250.00" + fields, subject, {
    direction: "credit",
  }),
  hold(base, "Payment is processing"),
  hold(base, "Declined"),
  hold("Payment has not been declined on account **4821."),
  hold("Your payment on account **4821 may be rejected."),
  hold("Your payment on account **4821 was not unsuccessful."),
  hold("Payment failed? Check account **4821 online."),
  hold("Payment failure help for account **4821."),
  hold(
    "Credit card payment of INR 1,250.00 received from your HDFC Bank A/c **4821" + details,
    subject,
    { direction: "credit" },
  ),
  hold("Debit Card XX9671 used for INR 1,250.00 from your bank account **4821" + details, subject, {
    account: "9671",
  }),
  hold("Debit Card XX9671 used for INR 1,250.00 linked to your bank account **4821" + details),
  hold("INR 1,250.00 debited from account **4821 pending verification" + details),
  hold(
    "Payment of INR 1,250.00 on account **4821" +
      details +
      "\nStatus: Declined\nDebit amount: INR 1,250.00",
  ),
  hold(base + "\nStatus: Confirmed; payment not processed"),
  hold(base + "\nStatus: Confirmed. Transaction declined."),
  hold("INR 1,250.00 debited from your account XX4821 (processing)" + details),
  hold("INR 1,250.00 debited from your account XX4821 (subject to clearance)" + details),
  hold("INR 1,250.00 debited from your account XX4821 but this payment failed" + details),
  hold(
    "INR 1,250.00 debited from your account XX4821 on 18-11-2026; INR 1,250.00 debited from your account XX4821 on 18-11-2026. Reference REF887766.",
  ),
  hold("Debit Amount: INR 1,250.00" + fields + "\nStatus: Declined"),
  hold("Debit: INR 1,250.00" + fields + "\nPayment failed"),
  hold("Debit card purchase of INR 1,250.00 from account **4821" + details + "\nPayment failed"),
  hold("INR 1,250.00 was spent on **4821" + details, "Debit Card Transaction Alert"),
  hold("Card ending 4821 was used at LAKEVIEW CAFE.\n" + labelled),
  hold("INR 1,250.00 was spent on **4821" + details),
  hold("INR 1,250.00 was debited to your HDFC Bank account XX4821" + details),
  hold("Your credit card payment was received on card XX4821.\n" + labelled),
  hold(
    "Credit card payment of INR 1,250.00 received on card XX4821 linked to A/c XX4821" + details,
    subject,
    { direction: "credit" },
  ),
  hold("Credit card bill: INR 1,250.00 debited from your credit card account **4821" + details),
  hold(base, "Credit card transaction"),
  hold("Credit Card Transaction Summary\n" + base),
  hold("Your Credit Card XX4821 was used for INR 1,250.00 at CAFE" + details, subject, {
    direction: "credit",
  }),
  hold(
    "Card **4821 used for INR 1,250.00" +
      details +
      "\nAccount **4821. Available balance: INR 75,999.00",
  ),
  hold("INR 1,250.00 debited from Debit Card XX4821" + details),
  hold("Credit card payment of INR 1,250.00 received from A/c **4821" + details, subject, {
    direction: "credit",
  }),
  hold(base + "\nStatus: Processing"),
  hold(base + "\nStatus: Pending settlement"),
  hold(base + "\nStatus: Confirmed. Not settled yet.\nFor assistance call us."),
  hold(base + "\nStatus: Payment unsuccessful"),
  hold(base + "\nStatus: Success; awaiting confirmation\nIf you didn't make this debit, call us."),
  hold(base + "\nAmount debited: INR 500.00"),
  hold(base + "\nAmount: INR 500.00"),
  hold(base + "\nAmount credited: INR 1,250.00"),
  hold(base + "\nCharges: INR 20.00", subject, { amount: "20.00" }),
  hold(base + "\nGet Rs. 500 cashback on your next bill!", subject, { amount: "500" }),
  hold(base + "\nIf payment failed, contact support.\nStatus: Pending"),
  hold("In case of failed payment from A/c XX4821, visit our website."),
  hold("If your transaction failed on account **4821, please contact us."),
  hold("Help for failed payments on account **4821"),
  hold("Payment from A/c XX4821 may have failed."),
  hold("The payment from account **4821 has not failed."),
  hold("Direct debit of INR 1,250.00 from account **4821" + details + "\nStatus: Failed"),
  hold(labelled, "Credit Card Statement"),
  hold("Your Credit\nCard **4821 received INR 1,250.00" + details, subject, {
    direction: "credit",
  }),
  ...[
    "spent on credit card ending 4821",
    "spent on Credit-Card **4821",
    "spent on your VISA **4821",
    "spent on your VISA **4821 linked to account **4821",
    "debited to account **4821 from account **9999",
    "debited to account **9999 from account **4821",
    "debited from account **4821 or from account **9999",
    "debited from account **4821 via Debit Card XX9671 and account **9999",
    "debited from account **4821 and another debit of 500",
    "debited from account **4821 and another 2 debited",
    "debited from account **4821 and INR 1,250.00 debited from account **4821",
    "may be debited from account **4821",
    "would be debited from account **4821",
    "could be debited from account **4821",
    "was provisionally debited from account **4821",
    "was debited from account **4821 subject to confirmation",
    "was debited from account **4821 if authorized",
    "was debited from account **4821 via Debit Card XX9671 pending confirmation",
  ].map((claim) => hold("INR 1,250.00 " + claim + details)),
  ...[
    "Card **4821 used for INR 1,250.00",
    "Card **4821 used for INR 1,250.00 linked to account **4821",
    "Card account **4821 used for INR 1,250.00",
    "Card **4821 used for INR 1,250.00 from account **9999",
    "Credit card **4821.\nAmount spent: INR 1,250.00",
    "Your Credit Card XX4821 was used for INR 1,250.00 at CAFE",
    "Credit card payment of INR 1,250.00 received on card **4821",
    "Upcoming debit: INR 1,250.00 from Account: XX4821",
    "INR 1,250.00 has been put on hold on Debit Card XX4821",
    "We are reversing INR 1,250.00 debited from account **4821",
    "Reversal of charges: INR 1,250.00 debited from account **4821",
    "Your debit of INR 1,250.00 from account **4821 has been reversed",
    "Cancellation confirmed: " + line,
  ].map((claim) => hold(claim + details)),
  ...[
    "credited to credit card **4821",
    "credited to VISA **4821 linked to account **4821",
    "credited to your card **4821 in account **4821",
  ].map((claim) => hold("INR 1,250.00 " + claim + details, subject, { direction: "credit" })),
  hold(line + " via Debit Card XX9671" + details, subject, { account: "9671" }),
  hold(line + " to account **9999" + details, subject, { account: "9999" }),
  hold("INR 1,250.00 credited to account **4821 from account **9999" + details, subject, {
    account: "9999",
    direction: "credit",
  }),
  hold("Your A/c XX4821 has been credited by INR 1,250.00" + details),
  hold("Your A/c XX4821 is debited for INR 1,250.00" + details, subject, { direction: "credit" }),
  hold(base + "\nAvl bal: Rs. 1,23,456.78", subject, { amount: "1,23,456.78" }),
  hold(base + "\nDaily UPI limit remaining: INR 98,750.00", subject, { amount: "98,750.00" }),
  hold(base + "\nDirection: credit"),
  hold(base + "\nTransaction reversed"),
  hold(base + "\n" + base.replace("REF887766", "REF887767")),
  ...[
    "Confirmed. Not settled yet.",
    "Success; awaiting confirmation",
    "Success; under review",
    "Processed; on hold pending review",
    "Success; for review",
    "Checking",
    "Waiting for settlement",
    "Success - provisional",
    "Pending",
    "DECLINED",
    "Cancelled",
    "Canceled",
    "Reversed",
    "On hold",
    "Not successful",
    "Failed",
    "Reversal",
    "In progress",
    "Initiated",
    "Rolled back",
  ].map((status) => hold(base + "\nStatus: " + status)),
  ...[
    "Amount to be debited from your account",
    "We will debit your account tomorrow",
    "EMI payment due",
    "Payment held for verification",
    "Payment awaiting settlement",
    "Payment under review",
    "ECS debit bounced",
    "Payment cancellation confirmed",
    "Transaction reversed",
    "Payment failed",
    "Transaction pending",
    "Credit alert",
  ].map((title) => hold(base, title)),
  ...["awaiting settlement", "held for verification", "pre-auth", "unconfirmed"].map((status) =>
    hold(line + " on 18-11-2026 (" + status + "). Reference REF887766."),
  ),
  ...failed.map((body) => ({ ...hold(body), expected: "no_movement" as const })),
  ...failed.map((body) => hold(base + "\n" + body)),
];

export const bankAlertCorpus = [...recorded, ...refused];
