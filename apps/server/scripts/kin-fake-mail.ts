// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- a dev command's output and the mail's time.
// Delivers mail to, or lists what was sent from, a dev server's fake mailbox (KIN_VERIFY_FAKE_MAIL).
//   node scripts/kin-fake-mail.ts <stateDir>/kin-fake-mail.json deliver --to hello@invented-co.example \
//     --from "Ravi Menon <ravi@lumen.example>" --subject "Launch date" --body "Can we move it?" [--thread ft3] \
//     [--auth "mx.invented.example; dmarc=pass header.from=lumen.example"]
//   node scripts/kin-fake-mail.ts <stateDir>/kin-fake-mail.json sent
//   node scripts/kin-fake-mail.ts <stateDir>/kin-fake-mail.json fail <address> <status|off>
//   node scripts/kin-fake-mail.ts <stateDir>/kin-fake-mail.json expire hello@invented-co.example [--back]
//   node scripts/kin-fake-mail.ts <stateDir>/kin-fake-mail.json approve <authorizationUrl> hello@invented-co.example
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { type FakeMailFile, fileStore, makeFakeMail } from "../src/kin/connections/FakeMail.ts";

const mimeFor = (filePath: string) => {
  switch (NodePath.extname(filePath).toLowerCase()) {
    case ".pdf":
      return "application/pdf";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".csv":
      return "text/csv";
    case ".xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case ".eml":
      return "message/rfc822";
    case ".txt":
      return "text/plain";
    default:
      return "application/octet-stream";
  }
};

const [path, command, ...rest] = process.argv.slice(2);
if (
  path === undefined ||
  (command !== "deliver" &&
    command !== "sent" &&
    command !== "expire" &&
    command !== "approve" &&
    command !== "fail" &&
    command !== "put-event" &&
    command !== "add-account")
) {
  console.error(
    "Usage: kin-fake-mail.ts <mailbox.json> deliver --to --from --subject --body [--at ms|iso] [--file path] | sent | expire <address> [--back] | approve <authorizationUrl> <address> | fail <address> <status|off> | add-account <google|microsoft> <address> [name] | put-event --account --id --title --start --end",
  );
  process.exit(2);
}
const fake = makeFakeMail(fileStore(path));
/** A dev server's moved clock (`DevClock.ts`, beside the mailbox): mail arrives at Kin's now. */
const kinNow = () => {
  try {
    const file = NodePath.join(NodePath.dirname(path), "kin-dev-clock.json");
    const { offsetMs } = JSON.parse(NodeFS.readFileSync(file, "utf8")) as { offsetMs?: unknown };
    return Date.now() + (typeof offsetMs === "number" && Number.isFinite(offsetMs) ? offsetMs : 0);
  } catch {
    return Date.now();
  }
};
if (command === "sent") {
  console.log(JSON.stringify(fake.sent(), null, 2));
} else if (command === "expire") {
  // The account's sign-in stops working, as a revoked grant does; --back restores it.
  const address = rest.find((arg) => !arg.startsWith("--"));
  if (address === undefined) {
    console.error("expire needs the account's address.");
    process.exit(2);
  }
  const back = rest.includes("--back");
  fake.setExpired(address, !back);
  console.log(`${address}: sign-in ${back ? "works again" : "expired"}`);
} else if (command === "fail") {
  const [address, value] = rest;
  const status = value === "off" ? null : Number(value);
  if (
    address === undefined ||
    rest.length !== 2 ||
    (status !== null && (!Number.isInteger(status) || status < 400 || status > 599)) ||
    !fake.load().accounts.some((one) => one.address.toLowerCase() === address.toLowerCase())
  ) {
    console.error("fail needs a fake mailbox address and an HTTP status from 400 to 599, or off.");
    process.exit(2);
  }
  fake.failWith(address, status);
  console.log(`${address}: ${status === null ? "failure cleared" : `failing with HTTP ${status}`}`);
} else if (command === "approve") {
  // The owner signs in again at the "vendor": a working grant, and the page Kin's sign-in returns to.
  const [authorizationUrl, address] = rest;
  if (
    authorizationUrl === undefined ||
    address === undefined ||
    !fake.load().accounts.some((one) => one.address.toLowerCase() === address.toLowerCase())
  ) {
    console.error("approve needs a sign-in page and one of the fake mailbox's addresses.");
    process.exit(2);
  }
  fake.setExpired(address, false);
  console.log(fake.approve(authorizationUrl, address));
} else if (command === "add-account") {
  const [provider, address, name] = rest;
  if ((provider !== "google" && provider !== "microsoft") || address === undefined) {
    console.error("add-account needs <google|microsoft> <address> [name].");
    process.exit(2);
  }
  fake.addAccount({ provider, address, name: name ?? address });
  console.log(JSON.stringify({ provider, address }));
} else if (command === "put-event") {
  const { values } = NodeUtil.parseArgs({
    args: rest,
    options: {
      account: { type: "string" },
      id: { type: "string" },
      title: { type: "string" },
      start: { type: "string" },
      end: { type: "string" },
      location: { type: "string" },
      notes: { type: "string" },
    },
  });
  const start = values.start ? Number(values.start) || Date.parse(values.start) : Number.NaN;
  const end = values.end ? Number(values.end) || Date.parse(values.end) : Number.NaN;
  if (
    !values.account ||
    !values.id ||
    !values.title ||
    !Number.isFinite(start) ||
    !Number.isFinite(end)
  ) {
    console.error("put-event needs --account, --id, --title, --start, --end.");
    process.exit(2);
  }
  fake.putEvent({
    account: values.account,
    id: values.id,
    title: values.title,
    start,
    end,
    updated: kinNow(),
    ...(values.location === undefined ? {} : { location: values.location }),
    ...(values.notes === undefined ? {} : { notes: values.notes }),
  });
  console.log(JSON.stringify({ id: values.id, account: values.account }));
} else {
  const { values } = NodeUtil.parseArgs({
    args: rest,
    options: {
      to: { type: "string" },
      from: { type: "string" },
      subject: { type: "string" },
      body: { type: "string" },
      thread: { type: "string" },
      auth: { type: "string" },
      at: { type: "string" },
      file: { type: "string", multiple: true },
    },
  });
  if (!values.to || !values.from || !values.subject || !values.body) {
    console.error("deliver needs --to, --from, --subject and --body.");
    process.exit(2);
  }
  const atParsed = values.at === undefined ? kinNow() : Number(values.at) || Date.parse(values.at);
  const files: ReadonlyArray<FakeMailFile> | undefined =
    values.file === undefined
      ? undefined
      : values.file.map((filePath) => ({
          name: NodePath.basename(filePath),
          mimeType: mimeFor(filePath),
          data: NodeFS.readFileSync(filePath).toString("base64"),
        }));
  const message = fake.deliver({
    to: values.to,
    from: values.from,
    subject: values.subject,
    body: values.body,
    at: Number.isFinite(atParsed) ? atParsed : kinNow(),
    ...(values.thread === undefined ? {} : { threadId: values.thread }),
    ...(values.auth === undefined ? {} : { authResults: [values.auth] }),
    ...(files === undefined ? {} : { files }),
  });
  console.log(
    JSON.stringify({ id: message.id, threadId: message.threadId, messageId: message.messageId }),
  );
}
