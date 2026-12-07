// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - a dev CLI reading its own capture files.
/**
 * What left the building, in full: pushes per device with where a tap lands on the phone, mail
 * with its body, and the prompts the scripted agent was sent. Everything here only reads files the
 * dev server's fakes write under the instance.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { database } from "./actors.ts";
import { type Instance, ROOT, sleep } from "./instance.ts";
import { mailSent } from "./ops.ts";
import { VerifyError } from "./rpc.ts";

interface PushBody {
  readonly landing?: unknown;
  readonly deepLink?: string;
}

interface CapturedPush {
  readonly at: number;
  readonly token: string;
  readonly platform?: "android";
  readonly payload?: {
    readonly aps: { readonly alert?: { readonly title: string; readonly body: string } };
    readonly body?: PushBody;
  };
  readonly data?: Readonly<Record<string, string>>;
}

function captured(instance: Instance): Array<CapturedPush> {
  const file = NodePath.join(instance.userdata, "kin-push-capture.jsonl");
  if (!NodeFS.existsSync(file)) return [];
  return NodeFS.readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CapturedPush);
}

function deviceOwners(instance: Instance): Map<string, string> {
  const db = database(instance);
  try {
    const rows = db
      .prepare(
        `SELECT d.token, p.handle FROM kin_push_devices d
         JOIN kin_people p ON p.org_id = d.org_id AND p.person_id = d.person_id`,
      )
      .all() as Array<{ token: string; handle: string }>;
    return new Map(rows.map((row) => [row.token, row.handle]));
  } finally {
    db.close();
  }
}

/** Each push as JSON: whose device, the banner, the deep link and the landing the server sent. */
export function pushSentJson(instance: Instance) {
  const owners = deviceOwners(instance);
  return captured(instance).map((push, index) => {
    // An Android push carries the same body as a JSON string in its data.
    const body =
      push.payload?.body ??
      (push.data?.body === undefined ? undefined : (JSON.parse(push.data.body) as PushBody));
    const alert = push.payload?.aps.alert;
    return {
      n: index + 1,
      to: owners.get(push.token) ?? "?",
      device: push.token.slice(0, 6),
      title: alert?.title ?? push.data?.title ?? null,
      body: alert?.body ?? push.data?.message ?? null,
      deepLink: body?.deepLink ?? null,
      landing: body?.landing ?? null,
    };
  });
}

/**
 * A tap on push `which` (1-based, or `last`), optionally the last one to `to`'s device: the phone
 * app's own notification handler decides what it opens.
 */
export function pushTap(instance: Instance, which: string | undefined, to: string | undefined) {
  const owners = deviceOwners(instance);
  const all = captured(instance).map((push, index) => ({ push, index }));
  const mine =
    to === undefined
      ? all
      : all.filter(({ push }) => owners.get(push.token)?.startsWith(to.toLowerCase()) === true);
  const picked = which === undefined || which === "last" ? mine.at(-1) : all[Number(which) - 1];
  if (picked === undefined)
    throw new VerifyError(
      `no push ${which ?? "yet"}${to === undefined ? "" : ` to ${to}`}; register a device (kin.push.registerDevice) and check \`push sent\``,
    );
  const out = NodeChildProcess.spawnSync(
    process.execPath,
    [NodePath.join(import.meta.dirname, "phoneTap.ts"), JSON.stringify(picked.push)],
    { cwd: NodePath.join(ROOT, "apps", "mobile"), encoding: "utf8" },
  );
  if (out.status !== 0)
    throw new VerifyError(`the phone's handler failed: ${out.stderr.trim().split("\n").at(-1)}`);
  const sent = pushSentJson(instance)[picked.index]!;
  return { ...sent, ...(JSON.parse(out.stdout) as { opens: ReadonlyArray<string> | null }) };
}

/** Sent mail in full, with the body the fake mailbox kept. */
export const mailSentJson = (instance: Instance) => mailSent(instance);

const promptsDir = (instance: Instance) => NodePath.join(instance.meta, "prompts");

/** The scripted agent keeps every prompt it is sent while this file exists (`up` makes it). */
export const capturePromptsFlag = (instance: Instance) =>
  NodePath.join(instance.meta, "capture-prompts");

/** The lines of the newest captured prompt that hold `text`, waiting up to `timeoutMs` for one. */
export async function promptWait(instance: Instance, text: string, timeoutMs: number) {
  if (!NodeFS.existsSync(capturePromptsFlag(instance)))
    throw new VerifyError("prompt capture is off for this instance; run `up` again to turn it on");
  const started = Date.now();
  for (;;) {
    const dir = promptsDir(instance);
    const files = NodeFS.existsSync(dir) ? NodeFS.readdirSync(dir).toSorted().toReversed() : [];
    for (const file of files) {
      const { prompt } = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, file), "utf8")) as {
        prompt: string;
      };
      if (!prompt.includes(text)) continue;
      const lines = prompt.split("\n").filter((line) => line.includes(text));
      return { file: NodePath.join(dir, file), lines };
    }
    if (Date.now() - started > timeoutMs)
      throw new VerifyError(
        `no agent prompt held "${text}" after ${timeoutMs / 1000}s; the turn may not have started (\`db "select state, tag from kin_events order by queued_at desc limit 5"\`)`,
      );
    await sleep(250);
  }
}
